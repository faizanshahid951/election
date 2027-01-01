import { api, authStorage } from "../../shared/api/api";
import type { ComparisonRow, PartyRow } from "./partyHalqaData";
import { readDashboardRows } from "./partyDashboardRows";

export type PartyDashboardPayload = {
  comparison: ComparisonRow[];
  party: PartyRow[];
};

export { readDashboardRows };

type DashboardCacheEntry = {
  payload: PartyDashboardPayload;
  fetchedAt: number;
};

export const PARTY_DASHBOARD_FRESH_MS = 20_000;

const dashboardInflight = new Map<string, Promise<PartyDashboardPayload>>();
const dashboardCache = new Map<string, DashboardCacheEntry>();
let sessionGeneration = 0;

export function partyScopeKey() {
  const user = authStorage.getUser();
  if (!user?.id) return "anonymous";
  return `${user.id}:${user.organizationId || ""}`;
}

export function cachedPartyDashboard(scope = partyScopeKey()) {
  return dashboardCache.get(scope)?.payload;
}

export function freshPartyDashboard(scope = partyScopeKey()) {
  const user = authStorage.getUser();
  if (!user?.id || !user.organizationId || scope !== partyScopeKey()) return undefined;
  const entry = dashboardCache.get(scope);
  if (!entry || Date.now() - entry.fetchedAt > PARTY_DASHBOARD_FRESH_MS) return undefined;
  return entry.payload;
}

export function loadPartyDashboard(scope: string, fresh: boolean) {
  if (!fresh) {
    const cached = dashboardCache.get(scope);
    if (cached) return Promise.resolve(cached.payload);
  }
  const existing = dashboardInflight.get(scope);
  if (existing) return existing;
  const generation = sessionGeneration;
  const request = Promise.all([
    api.get("/results/comparison/constituencies"),
    api.get("/results/party-reported/party"),
  ]).then(([comparison, party]: [unknown, unknown]) => {
    const payload = {
      comparison: readDashboardRows<ComparisonRow>(comparison),
      party: readDashboardRows<PartyRow>(party),
    };
    if (generation === sessionGeneration) dashboardCache.set(scope, { payload, fetchedAt: Date.now() });
    return payload;
  }).finally(() => {
    if (dashboardInflight.get(scope) === request) dashboardInflight.delete(scope);
  });
  dashboardInflight.set(scope, request);
  return request;
}

if (typeof window !== "undefined") {
  window.addEventListener("ec-session-ended", () => {
    sessionGeneration += 1;
    dashboardInflight.clear();
    dashboardCache.clear();
  });
}
