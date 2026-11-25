import { Injectable } from '@nestjs/common';
import { Socket } from 'socket.io';

@Injectable()
export class SessionSockets {
  private byUser = new Map<string, Set<Socket>>();
  private byOrg = new Map<string, Set<Socket>>();

  add(userId: string, organizationId: string | null | undefined, socket: Socket) {
    this.attach(this.byUser, userId, socket);
    if (organizationId) this.attach(this.byOrg, organizationId, socket);
  }

  remove(userId: string, organizationId: string | null | undefined, socket: Socket) {
    this.detach(this.byUser, userId, socket);
    if (organizationId) this.detach(this.byOrg, organizationId, socket);
  }

  disconnectUser(userId: string) {
    for (const socket of this.byUser.get(userId) || []) socket.disconnect(true);
    this.byUser.delete(userId);
  }

  disconnectOrg(organizationId: string) {
    for (const socket of this.byOrg.get(organizationId) || []) socket.disconnect(true);
    this.byOrg.delete(organizationId);
  }

  private attach(map: Map<string, Set<Socket>>, key: string, socket: Socket) {
    const set = map.get(key) || new Set();
    set.add(socket);
    map.set(key, set);
  }

  private detach(map: Map<string, Set<Socket>>, key: string, socket: Socket) {
    const set = map.get(key);
    if (!set) return;
    set.delete(socket);
    if (!set.size) map.delete(key);
  }
}
