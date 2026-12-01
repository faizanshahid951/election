import type { AxiosResponse } from 'axios';

export type SessionCookies = {
  ec_refresh?: { value: string; flags: string };
  ec_csrf?: { value: string; flags: string };
};

export function readSetCookies(res: AxiosResponse) {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const cookies: SessionCookies = {};
  for (const line of list) {
    const [pair, ...flags] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    const name = pair.slice(0, eq).trim();
    if (name !== 'ec_refresh' && name !== 'ec_csrf') continue;
    cookies[name] = {
      value: decodeURIComponent(pair.slice(eq + 1)),
      flags: flags.join(';'),
    };
  }
  return cookies;
}

export function sessionHeaders(cookies: SessionCookies) {
  if (!cookies.ec_refresh || !cookies.ec_csrf) {
    throw new Error('Login did not set the session cookies');
  }
  return {
    Cookie: `ec_refresh=${cookies.ec_refresh.value}; ec_csrf=${cookies.ec_csrf.value}`,
    'X-CSRF-Token': cookies.ec_csrf.value,
  };
}
