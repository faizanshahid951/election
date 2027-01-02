import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AccountStatus, UserRole } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { ResultsAggregationService } from './results-aggregation.service';
import { ResultsPublisher } from './results.publisher';
import { SessionSockets } from '../common/session-sockets';
import { corsOrigin } from '../config/env';
import { endSessionIfLimited, sessionLimit, sessionWaitMs, socketCheckMs } from '../auth/session-policy';

@WebSocketGateway({ cors: { origin: corsOrigin(), credentials: true } })
export class ResultsGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, OnModuleDestroy {
  @WebSocketServer() server: Server;

  constructor(
    private jwt: JwtService,
    private config: ConfigService,
    private prisma: PrismaService,
    private aggregation: ResultsAggregationService,
    private publisher: ResultsPublisher,
    private sockets: SessionSockets,
  ) {}

  afterInit() {
    this.publisher.server = this.server;
    this.server.use(async (socket, next) => {
      const user = await this.userFrom(socket);
      if (!user) {
        next(new Error("unauthenticated"));
        return;
      }
      socket.data.user = user;
      socket.data.sid = this.sessionId(socket);
      next();
    });
    this.sockets.startSweep(socketCheckMs(), () => {
      void this.sweepSessions();
    });
  }

  onModuleDestroy() {
    this.sockets.stopSweep();
  }

  async handleConnection(client: Socket) {
    const user = await this.userFrom(client);
    if (!user) {
      client.emit("subscription.denied", { reason: "unauthenticated" });
      client.disconnect(true);
      return;
    }
    client.data.user = user;
    client.data.sid = this.sessionId(client);
    this.sockets.add(user.id, user.organizationId, client);
    this.arm(client, user);
  }

  handleDisconnect(client: Socket) {
    this.sockets.clearWatch(client);
    const user = client.data.user;
    if (user) this.sockets.remove(user.id, user.organizationId, client);
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { contestId?: string; organizationId?: string }) {
    const live = await this.liveUser(client);
    if (!live || !body?.contestId) {
      client.emit('subscription.denied');
      return;
    }
    const user = await this.userFrom(client);
    if (!user) {
      client.emit('subscription.denied');
      client.disconnect(true);
      return;
    }
    client.data.user = user;
    if (user.role === UserRole.SUPER_ADMIN) {
      const allowed = await this.aggregation.canAccess(user, body.contestId);
      if (!allowed) {
        client.emit('subscription.denied', { contestId: body.contestId });
        return;
      }
      await client.join(`contest:${body.contestId}:platform`);
      client.emit('subscription.ready', { contestId: body.contestId });
      return;
    }
    const allowed = await this.aggregation.canAccess(user, body.contestId);
    if (!allowed || !user.organizationId) {
      client.emit('subscription.denied', { contestId: body.contestId });
      return;
    }
    await client.join(`org:${user.organizationId}:contest:${body.contestId}`);
    client.emit('subscription.ready', { contestId: body.contestId });
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { contestId?: string }) {
    const user = client.data.user || await this.userFrom(client);
    if (!user || !body?.contestId) return;
    if (user.role === UserRole.SUPER_ADMIN) {
      await client.leave(`contest:${body.contestId}:platform`);
      return;
    }
    if (!user.organizationId) return;
    await client.leave(`org:${user.organizationId}:contest:${body.contestId}`);
  }

  private arm(client: Socket, user: { sessionStartedAt?: Date | null; lastUserActivityAt?: Date | null }) {
    this.sockets.watch(client, sessionWaitMs(user), () => {
      void this.enforceSocket(client);
    });
  }

  private async sweepSessions() {
    for (const userId of this.sockets.userIds()) {
      await this.enforceUser(userId);
    }
  }

  private async enforceUser(userId: string) {
    for (const socket of this.sockets.socketsFor(userId)) {
      await this.enforceSocket(socket);
    }
  }

  private async enforceSocket(client: Socket) {
    const live = await this.liveUser(client);
    if (!live) {
      const userId = (client.data.user as { id?: string } | undefined)?.id;
      if (userId) this.sockets.disconnectUser(userId);
      else client.disconnect(true);
      return;
    }
    client.data.user = { ...(client.data.user || {}), ...live };
    this.arm(client, live);
  }

  private async liveUser(client: Socket) {
    const current = client.data.user as { id?: string } | undefined;
    const sid = String(client.data.sid || '');
    if (!current?.id || !sid) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: current.id },
      include: { organization: true, candidateProfile: true },
    });
    if (!user || user.status !== AccountStatus.ACTIVE) return null;
    if (!user.refreshTokenHash?.startsWith(sid + ':')) return null;
    if (sessionLimit(user) !== 'ok') {
      await endSessionIfLimited(this.prisma, user);
      return null;
    }
    if (user.role !== UserRole.SUPER_ADMIN && !user.organization) return null;
    if (user.organization && user.organization.status !== AccountStatus.ACTIVE) return null;
    return user;
  }

  private sessionId(client: Socket) {
    try {
      const token = client.handshake.auth?.token || String(client.handshake.headers.authorization || '').replace('Bearer ', '');
      const payload = this.jwt.verify(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      }) as { sid?: string };
      return payload.sid || '';
    } catch {
      return '';
    }
  }

  private async userFrom(client: Socket) {
    try {
      const token = client.handshake.auth?.token || String(client.handshake.headers.authorization || '').replace('Bearer ', '');
      const payload = this.jwt.verify(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      }) as { sub: string; sid: string };
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        include: { organization: true, candidateProfile: true },
      });
      if (!user || user.status !== AccountStatus.ACTIVE) return null;
      if (!payload.sid || !user.refreshTokenHash?.startsWith(payload.sid + ':')) return null;
      if (await endSessionIfLimited(this.prisma, user)) return null;
      if (user.role !== UserRole.SUPER_ADMIN && !user.organization) return null;
      if (user.organization && user.organization.status !== AccountStatus.ACTIVE) return null;
      return user;
    } catch {
      return null;
    }
  }
}
