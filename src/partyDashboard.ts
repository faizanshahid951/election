import { api, authStorage } from "./api";
import type { ComparisonRow, PartyRow } from "./PartyHalqaMap";

export type PartyDashboardPayload = {
  comparison: ComparisonRow[];
  party: PartyRow[];
};

type DashboardApiPayload = {
  rows?: unknown;
};

const dashboardInflight = new Map<string, Promise<PartyDashboardPayload>>();
const dashboardCache = new Map<string, PartyDashboardPayload>();

export function partyScopeKey() {
  return authStorage.getUser()?.id || "anonymous";
}

export function cachedPartyDashboard(scope = partyScopeKey()) {
  return dashboardCache.get(scope);
}

function dashboardRows<T>(payload: DashboardApiPayload | null | undefined): T[] {
  return Array.isArray(payload?.rows) ? payload.rows as T[] : [];
}

export function loadPartyDashboard(scope: string, fresh: boolean) {
  if (!fresh) {
    const cached = dashboardCache.get(scope);
    if (cached) return Promise.resolve(cached);
  }
  const existing = dashboardInflight.get(scope);
  if (existing) return existing;
  const request = Promise.all([
    api.get("/results/comparison/constituencies"),
    api.get("/results/party-reported/party"),
  ]).then(([comparison, party]: [DashboardApiPayload, DashboardApiPayload]) => {
    const payload = {
      comparison: dashboardRows<ComparisonRow>(comparison),
      party: dashboardRows<PartyRow>(party),
    };
    dashboardCache.set(scope, payload);
    return payload;
  }).finally(() => {
    if (dashboardInflight.get(scope) === request) dashboardInflight.delete(scope);
  });
  dashboardInflight.set(scope, request);
  return request;
}

if (typeof window !== "undefined") {
  window.addEventListener("ec-session-ended", () => {
    dashboardInflight.clear();
    dashboardCache.clear();
  });
}
