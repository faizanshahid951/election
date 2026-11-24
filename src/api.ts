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

const API_BASE = 'http://localhost:3000';

export const authStorage = {
  getToken: () => localStorage.getItem('ec_access_token'),
  setToken: (token: string) => localStorage.setItem('ec_access_token', token),
  getRefreshToken: () => localStorage.getItem('ec_refresh_token'),
  setRefreshToken: (token: string) => localStorage.setItem('ec_refresh_token', token),
  getUser: (): AuthUser | null => {
    const raw = localStorage.getItem('ec_user');
    return raw ? JSON.parse(raw) : null;
  },
  setUser: (user: AuthUser | null) => {
    if (user) {
      localStorage.setItem('ec_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('ec_user');
    }
  },
  clear: () => {
    localStorage.removeItem('ec_access_token');
    localStorage.removeItem('ec_refresh_token');
    localStorage.removeItem('ec_user');
  },
};

export const api = {
  async get(url: string) {
    const token = authStorage.getToken();
    const res = await fetch(`${API_BASE}${url}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || 'API request failed');
    }
    return res.json();
  },

  async post(url: string, data?: any) {
    const token = authStorage.getToken();
    const res = await fetch(`${API_BASE}${url}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || 'API request failed');
    }
    return res.json();
  },

  async patch(url: string, data?: any) {
    const token = authStorage.getToken();
    const res = await fetch(`${API_BASE}${url}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || 'API request failed');
    }
    return res.json();
  },
};
