import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AccountStatus, UserRole } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { ResultsAggregationService } from './results-aggregation.service';
import { ResultsPublisher } from './results.publisher';
import { SessionSockets } from '../common/session-sockets';
import { corsOrigin } from '../config/env';
import { endSessionIfLimited } from '../auth/session-policy';

@WebSocketGateway({ cors: { origin: corsOrigin(), credentials: true } })
export class ResultsGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit {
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
      next();
    });
  }

  async handleConnection(client: Socket) {
    const user = await this.userFrom(client);
    if (!user) {
      client.emit("subscription.denied", { reason: "unauthenticated" });
      client.disconnect(true);
      return;
    }
    client.data.user = user;
    this.sockets.add(user.id, user.organizationId, client);
  }

  handleDisconnect(client: Socket) {
    const user = client.data.user;
    if (user) this.sockets.remove(user.id, user.organizationId, client);
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { contestId?: string; organizationId?: string }) {
    const user = await this.userFrom(client);
    if (!user || !body?.contestId) {
      client.emit('subscription.denied');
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
