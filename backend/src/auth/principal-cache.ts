import { Injectable } from '@nestjs/common';

type CacheEntry = {
  expires: number;
  value: unknown;
  userId: string;
  organizationId: string | null;
  userGen: number;
  orgGen: number;
};

export type PrincipalStamp = {
  userId: string;
  organizationId: string | null;
  userGen: number;
  orgGen: number;
};

@Injectable()
export class PrincipalCache {
  static readonly TTL_MS = 2000;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly userGenerations = new Map<string, number>();
  private readonly orgGenerations = new Map<string, number>();

  get(userId: string, sid: string, purpose: string) {
    const key = this.key(userId, sid, purpose);
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expires <= Date.now() || !this.matches(entry)) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  stamp(userId: string, organizationId?: string | null): PrincipalStamp {
    const orgId = organizationId || null;
    return {
      userId,
      organizationId: orgId,
      userGen: this.generation(this.userGenerations, userId),
      orgGen: orgId ? this.generation(this.orgGenerations, orgId) : 0,
    };
  }

  set(
    userId: string,
    sid: string,
    purpose: string,
    value: unknown,
    stamp: PrincipalStamp,
    organizationId?: string | null,
  ) {
    const orgId = organizationId || stamp.organizationId;
    if (stamp.userGen !== this.generation(this.userGenerations, userId)) return false;
    if (stamp.organizationId && stamp.orgGen !== this.generation(this.orgGenerations, stamp.organizationId)) return false;
    if (orgId && !stamp.organizationId && this.generation(this.orgGenerations, orgId) !== 0) return false;
    this.cache.set(this.key(userId, sid, purpose), {
      expires: Date.now() + PrincipalCache.TTL_MS,
      value,
      userId,
      organizationId: orgId,
      userGen: stamp.userGen,
      orgGen: orgId ? this.generation(this.orgGenerations, orgId) : 0,
    });
    return true;
  }

  invalidateUser(userId: string) {
    this.userGenerations.set(userId, this.generation(this.userGenerations, userId) + 1);
    for (const [key, entry] of this.cache) {
      if (entry.userId === userId) this.cache.delete(key);
    }
  }

  invalidateOrg(organizationId: string) {
    this.orgGenerations.set(organizationId, this.generation(this.orgGenerations, organizationId) + 1);
    for (const [key, entry] of this.cache) {
      if (entry.organizationId === organizationId) {
        this.userGenerations.set(entry.userId, this.generation(this.userGenerations, entry.userId) + 1);
        this.cache.delete(key);
      }
    }
  }

  private matches(entry: CacheEntry) {
    if (entry.userGen !== this.generation(this.userGenerations, entry.userId)) return false;
    if (entry.organizationId && entry.orgGen !== this.generation(this.orgGenerations, entry.organizationId)) return false;
    return true;
  }

  private generation(store: Map<string, number>, id: string) {
    return store.get(id) || 0;
  }

  private key(userId: string, sid: string, purpose: string) {
    return `${userId}:${sid}:${purpose}`;
  }
}
