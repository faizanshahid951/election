import { Injectable } from '@nestjs/common';
import { Socket } from 'socket.io';
import { PrincipalCache } from '../auth/principal-cache';

@Injectable()
export class SessionSockets {
  private byUser = new Map<string, Set<Socket>>();
  private byOrg = new Map<string, Set<Socket>>();
  private timers = new Map<Socket, NodeJS.Timeout>();
  private sweep: NodeJS.Timeout | null = null;

  constructor(private principals: PrincipalCache) {}

  add(userId: string, organizationId: string | null | undefined, socket: Socket) {
    this.attach(this.byUser, userId, socket);
    if (organizationId) this.attach(this.byOrg, organizationId, socket);
  }

  remove(userId: string, organizationId: string | null | undefined, socket: Socket) {
    this.clearWatch(socket);
    this.detach(this.byUser, userId, socket);
    if (organizationId) this.detach(this.byOrg, organizationId, socket);
  }

  watch(socket: Socket, delayMs: number, onDue: () => void) {
    this.clearWatch(socket);
    const timer = setTimeout(onDue, Math.max(0, delayMs));
    this.timers.set(socket, timer);
  }

  clearWatch(socket: Socket) {
    const timer = this.timers.get(socket);
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(socket);
  }

  userIds() {
    return [...this.byUser.keys()];
  }

  socketsFor(userId: string) {
    return [...(this.byUser.get(userId) || [])];
  }

  startSweep(intervalMs: number, onSweep: () => void) {
    this.stopSweep();
    this.sweep = setInterval(onSweep, intervalMs);
  }

  stopSweep() {
    if (!this.sweep) return;
    clearInterval(this.sweep);
    this.sweep = null;
  }

  disconnectUser(userId: string) {
    this.principals.invalidateUser(userId);
    for (const socket of this.byUser.get(userId) || []) {
      this.clearWatch(socket);
      socket.disconnect(true);
    }
    this.byUser.delete(userId);
  }

  disconnectOrg(organizationId: string) {
    this.principals.invalidateOrg(organizationId);
    for (const socket of this.byOrg.get(organizationId) || []) {
      this.clearWatch(socket);
      socket.disconnect(true);
    }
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
