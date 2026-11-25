export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'PARTY_ADMIN' | 'CANDIDATE' | 'POLLING_AGENT';
  status: string;
  organizationId?: string | null;
  organizationName?: string | null;
  candidateProfile?: {
    id: string;
    assignedContestId?: string | null;
    electoralSymbol?: string | null;
  } | null;
}

export const API_BASE = (import.meta as any).env?.VITE_API_URL || 'http://localhost:3000';

let inMemoryAccessToken: string | null = null;
let inMemoryRefreshToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

export const authStorage = {
  getToken: () => inMemoryAccessToken || sessionStorage.getItem('ec_access_token'),
  getRefresh: () => inMemoryRefreshToken,
  setToken: (token: string) => {
    inMemoryAccessToken = token;
    sessionStorage.setItem('ec_access_token', token);
  },
  setRefresh: (token: string | null) => {
    inMemoryRefreshToken = token;
  },
  getUser: (): AuthUser | null => {
    const raw = sessionStorage.getItem('ec_user');
    return raw ? JSON.parse(raw) : null;
  },
  setUser: (user: AuthUser | null) => {
    if (user) sessionStorage.setItem('ec_user', JSON.stringify(user));
    else sessionStorage.removeItem('ec_user');
  },
  clear: () => {
    inMemoryAccessToken = null;
    inMemoryRefreshToken = null;
    sessionStorage.removeItem('ec_access_token');
    sessionStorage.removeItem('ec_user');
    localStorage.removeItem('ec_access_token');
    localStorage.removeItem('ec_refresh_token');
    localStorage.removeItem('ec_user');
  },
};

async function tryRefresh() {
  if (!inMemoryRefreshToken) return false;
  if (!refreshing) {
    refreshing = (async () => {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: inMemoryRefreshToken }),
      });
      if (!res.ok) {
        authStorage.clear();
        return false;
      }
      const data = await res.json();
      authStorage.setToken(data.accessToken);
      authStorage.setRefresh(data.refreshToken);
      return true;
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function send(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = authStorage.getToken();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${API_BASE}${url}`, { ...init, headers });
  if (res.status === 401 && retry && !url.startsWith('/auth/refresh')) {
    if (inMemoryRefreshToken) {
      const ok = await tryRefresh();
      if (ok) return send(url, init, false);
    }
    authStorage.clear();
    window.dispatchEvent(new Event("ec-session-ended"));
  }
  return res;
}

async function parseError(res: Response) {
  const err = await res.json().catch(() => ({ message: res.statusText }));
  throw new Error(err.message || 'Request failed');
}

export const api = {
  async file(url: string, init: RequestInit = {}) {
    const res = await send(url, init);
    if (!res.ok) await parseError(res);
    return res;
  },
  async get(url: string) {
    const res = await send(url);
    if (!res.ok) await parseError(res);
    return res.json();
  },
  async post(url: string, data?: any) {
    const res = await send(url, {
      method: 'POST',
      body: data instanceof FormData ? data : data ? JSON.stringify(data) : JSON.stringify({}),
    });
    if (!res.ok) await parseError(res);
    return res.json();
  },
  async patch(url: string, data?: any) {
    const res = await send(url, { method: 'PATCH', body: data ? JSON.stringify(data) : undefined });
    if (!res.ok) await parseError(res);
    return res.json();
  },
};
