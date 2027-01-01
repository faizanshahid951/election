import { normalizeAuthUser } from './normalizeAuthUser';

export { normalizeAuthUser };

export interface AuthUser {
  id: string;
  email: string;
  username?: string | null;
  fullName: string;
  name?: string | null;
  role: 'SUPER_ADMIN' | 'PARTY_ADMIN' | 'CANDIDATE' | 'POLLING_AGENT';
  status: string;
  mustChangePassword?: boolean;
  organizationId?: string | null;
  organizationName?: string | null;
  organizationCode?: string | null;
  organization?: {
    id?: string;
    name?: string | null;
    code?: string | null;
    status?: string;
  } | null;
  phone?: string | null;
  lastLoginAt?: string | null;
  candidateProfile?: {
    id: string;
    assignedContestId?: string | null;
    electoralSymbol?: string | null;
  } | null;
}

export type SessionDeadlines = {
  idleExpiresAt: string;
  absoluteExpiresAt: string;
};

export const API_BASE = (import.meta as any).env?.VITE_API_URL || '/api';

let inMemoryAccessToken: string | null = null;
let inMemoryUser: AuthUser | null = null;
let sessionDeadlines: SessionDeadlines | null = null;
let refreshTimer: number | undefined;
let refreshedAt = 0;
let refreshing: Promise<boolean> | null = null;
const SESSION_EPOCH_KEY = 'ec_session_epoch';
let sessionEpoch = 1;
let closedThrough = 0;
const sessionChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('ec-session');

function storedEpoch() {
  try {
    const value = Number(localStorage.getItem(SESSION_EPOCH_KEY) || '1');
    return Number.isFinite(value) && value > 0 ? value : 1;
  } catch {
    return sessionEpoch;
  }
}

function publishEpoch(epoch: number) {
  sessionEpoch = epoch;
  try {
    localStorage.setItem(SESSION_EPOCH_KEY, String(epoch));
  } catch {
    // The in-memory epoch still orders messages in this tab.
  }
}

function syncEpoch() {
  const stored = storedEpoch();
  if (stored > sessionEpoch) sessionEpoch = stored;
  return sessionEpoch;
}

sessionEpoch = storedEpoch();

function sessionIsClosed() {
  return closedThrough >= sessionEpoch;
}

window.addEventListener('storage', (event) => {
  if (event.key !== SESSION_EPOCH_KEY) return;
  const epoch = Number(event.newValue || '0');
  if (Number.isFinite(epoch) && epoch > sessionEpoch) sessionEpoch = epoch;
});

type SessionListener = (session: SessionDeadlines | null) => void;
const sessionListeners = new Set<SessionListener>();

function notifySession() {
  sessionListeners.forEach((listener) => listener(sessionDeadlines));
  if (inMemoryAccessToken) {
    window.dispatchEvent(new CustomEvent('ec-access-token', { detail: inMemoryAccessToken }));
  }
}

function readCsrf() {
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== 'ec_csrf') continue;
    return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return '';
}

function tokenExpiry(token: string) {
  try {
    const payload = token.split('.')[1];
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp === 'number' ? json.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function scheduleRefresh(token: string | null) {
  if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
  refreshTimer = undefined;
  if (!token || !sessionDeadlines) return;
  const delay = Math.max(0, tokenExpiry(token) - Date.now() - 60_000);
  refreshTimer = window.setTimeout(() => {
    void tryRefresh();
  }, delay);
}

function rememberAccess(token: string, session: SessionDeadlines | null | undefined, broadcast: boolean) {
  if (sessionIsClosed()) return;
  inMemoryAccessToken = token;
  if (session !== undefined) sessionDeadlines = session;
  refreshedAt = Date.now();
  scheduleRefresh(token);
  notifySession();
  if (broadcast) {
    sessionChannel?.postMessage({
      type: 'access',
      accessToken: token,
      session: sessionDeadlines,
      epoch: sessionEpoch,
    });
  }
}

sessionChannel?.addEventListener('message', (event) => {
  const data = event.data;
  const epoch = typeof data?.epoch === 'number' ? data.epoch : sessionEpoch;
  if (data?.type === 'access' && typeof data.accessToken === 'string') {
    if (epoch <= closedThrough) return;
    if (epoch > sessionEpoch) sessionEpoch = epoch;
    closedThrough = 0;
    rememberAccess(data.accessToken, data.session || null, false);
    return;
  }
  if (data?.type === 'account') {
    if (epoch <= closedThrough) return;
    if (epoch > sessionEpoch) sessionEpoch = epoch;
    closedThrough = 0;
    void publishSharedAccount();
    return;
  }
  if (data?.type === 'ended') {
    if (epoch < sessionEpoch) return;
    if (epoch > sessionEpoch) sessionEpoch = epoch;
    closedThrough = sessionEpoch;
    authStorage.clear();
    window.dispatchEvent(new Event('ec-session-ended'));
    void settleRemoteLogout();
  }
});

async function publishSharedAccount() {
  const token = inMemoryAccessToken;
  if (!token) return;
  const res = await fetch(`${API_BASE}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include',
  });
  if (!res.ok) return;
  const me = await res.json();
  const next = normalizeAuthUser(me);
  authStorage.setUser(next);
  if (me.session) {
    sessionDeadlines = me.session;
    sessionListeners.forEach((listener) => listener(sessionDeadlines));
  }
  window.dispatchEvent(new CustomEvent('ec-account-changed', { detail: next }));
}

export const authStorage = {
  getToken: () => inMemoryAccessToken,
  getUser: (): AuthUser | null => inMemoryUser,
  getSession: () => sessionDeadlines,
  subscribe(listener: SessionListener) {
    sessionListeners.add(listener);
    return () => {
      sessionListeners.delete(listener);
    };
  },
  setToken: (token: string, session?: SessionDeadlines | null) => {
    publishEpoch(syncEpoch() + 1);
    closedThrough = 0;
    rememberAccess(token, session || null, true);
    sessionChannel?.postMessage({ type: 'account', epoch: sessionEpoch });
  },
  setUser: (user: AuthUser | null) => {
    inMemoryUser = user ? normalizeAuthUser(user) : null;
  },
  clear: () => {
    inMemoryAccessToken = null;
    inMemoryUser = null;
    sessionDeadlines = null;
    refreshedAt = 0;
    scheduleRefresh(null);
    notifySession();
  },
};

async function refreshRequest() {
  const epoch = sessionEpoch;
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': readCsrf(),
    },
  });
  if (sessionIsClosed() || epoch <= closedThrough) return false;
  if (res.status === 409) return 'pending' as const;
  if (!res.ok) return false;
  const data = await res.json();
  if (!data.accessToken || sessionIsClosed() || epoch <= closedThrough) return false;
  rememberAccess(data.accessToken, data.session || null, true);
  return !sessionIsClosed();
}

async function withRefreshLock<T>(work: () => Promise<T>) {
  if (navigator.locks?.request) {
    return navigator.locks.request('ec-refresh', work);
  }
  return work();
}

export async function tryRefresh() {
  if (sessionIsClosed()) return false;
  if (refreshing) return refreshing;
  const epoch = sessionEpoch;
  refreshing = withRefreshLock(async () => {
    if (sessionIsClosed() || epoch <= closedThrough) return false;
    if (inMemoryAccessToken && Date.now() - refreshedAt < 5000) return true;
    const first = await refreshRequest();
    if (first === true) return true;
    if (first === 'pending') {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      if (sessionIsClosed() || epoch <= closedThrough) return false;
      if (inMemoryAccessToken && Date.now() - refreshedAt < 5000) return true;
      return (await refreshRequest()) === true;
    }
    return false;
  }).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export function endSharedSession() {
  closedThrough = sessionEpoch;
  sessionChannel?.postMessage({ type: 'ended', epoch: sessionEpoch });
  authStorage.clear();
}

async function postLogout() {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-CSRF-Token': readCsrf(),
  });
  const token = inMemoryAccessToken;
  if (token) headers.set('Authorization', 'Bearer ' + token);
  const res = await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: '{}',
  });
  if (!res.ok) throw new Error('Logout could not be completed.');
}

export async function signOutSession() {
  if (refreshing) await refreshing.catch(() => undefined);
  const epoch = syncEpoch();
  closedThrough = epoch;
  try {
    await postLogout();
  } catch (error) {
    if (closedThrough === epoch && sessionEpoch === epoch) closedThrough = 0;
    throw error instanceof Error ? error : new Error('Logout could not be completed.');
  }
  if (sessionEpoch !== epoch) return;
  endSharedSession();
  window.dispatchEvent(new Event('ec-session-ended'));
}

async function settleRemoteLogout() {
  if (refreshing) await refreshing.catch(() => undefined);
  if (!sessionIsClosed()) return;
  try {
    await postLogout();
  } catch {
    // The tab that started logout already revoked the session.
  }
}

async function send(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = authStorage.getToken();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${API_BASE}${url}`, { ...init, headers, credentials: 'include' });
  if (res.status === 401 && retry && !url.startsWith('/auth/refresh') && !url.startsWith('/auth/login') && !url.startsWith('/auth/logout')) {
    const ok = await tryRefresh();
    if (ok) return send(url, init, false);
    endSharedSession();
    window.dispatchEvent(new Event('ec-session-ended'));
  }
  return res;
}

async function parseError(res: Response) {
  const err = await res.json().catch(() => ({ message: res.statusText }));
  const message = Array.isArray(err.message) ? err.message.join(' ') : err.message;
  throw new Error(message || 'Request failed');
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
  async post(url: string, data?: any, headers?: Record<string, string>) {
    const res = await send(url, {
      method: 'POST',
      headers,
      body: data instanceof FormData ? data : data ? JSON.stringify(data) : JSON.stringify({}),
    });
    if (!res.ok) await parseError(res);
    return res.json();
  },
  async put(url: string, data?: any) {
    const res = await send(url, {
      method: 'PUT',
      body: data ? JSON.stringify(data) : JSON.stringify({}),
    });
    if (!res.ok) await parseError(res);
    return res.json();
  },
  async delete(url: string) {
    const res = await send(url, { method: 'DELETE' });
    if (!res.ok) await parseError(res);
    return res.json();
  },
  async upload(url: string, form: FormData, onProgress?: (percent: number) => void, retry = true): Promise<any> {
    const token = authStorage.getToken();
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}${url}`);
      xhr.withCredentials = true;
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = async () => {
        const raw = xhr.responseText || '';
        let data: any = {};
        try {
          data = raw ? JSON.parse(raw) : {};
        } catch {
          data = { message: raw || xhr.statusText };
        }
        if (xhr.status === 401 && retry) {
          const ok = await tryRefresh();
          if (ok) {
            try {
              resolve(await api.upload(url, form, onProgress, false));
            } catch (err) {
              reject(err);
            }
            return;
          }
          endSharedSession();
          window.dispatchEvent(new Event('ec-session-ended'));
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
          return;
        }
        const message = Array.isArray(data.message) ? data.message.join(' ') : data.message;
        reject(new Error(message || xhr.statusText || 'Upload failed'));
      };
      xhr.onerror = () => reject(new Error('Upload failed.'));
      xhr.send(form);
    });
  },
  async patch(url: string, data?: any) {
    const res = await send(url, { method: 'PATCH', body: data ? JSON.stringify(data) : undefined });
    if (!res.ok) await parseError(res);
    return res.json();
  },
};
