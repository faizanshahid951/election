import type { AuthUser } from "./api";

export function normalizeAuthUser(raw: Partial<AuthUser> & { id: string; email: string; role: AuthUser["role"] }): AuthUser {
  const fullName = String(raw.fullName || raw.name || "").trim();
  return {
    ...raw,
    id: raw.id,
    email: raw.email,
    username: raw.username ?? null,
    fullName,
    role: raw.role,
    status: raw.status || "ACTIVE",
    mustChangePassword: Boolean(raw.mustChangePassword),
    organizationId: raw.organizationId ?? raw.organization?.id ?? null,
    organizationName: raw.organization?.name ?? raw.organizationName ?? null,
    organizationCode: raw.organization?.code ?? raw.organizationCode ?? null,
    phone: raw.phone ?? null,
    lastLoginAt: raw.lastLoginAt ?? null,
    candidateProfile: raw.candidateProfile ?? null,
  };
}
