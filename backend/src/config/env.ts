const PLACEHOLDER_SECRET =
  /dev[_-]?access[_-]?secret|dev[_-]?refresh[_-]?secret|change[_-]?in[_-]?prod|change[_-]?me|changeme|example|placeholder|development[_-]?only|replace[_-]?me|your[_-]?secret/i;

export function isWeakJwtSecret(value: string) {
  return value.length < 32 || PLACEHOLDER_SECRET.test(value);
}

const PROXY_ADDRESS =
  /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[12][0-9]|3[0-2]))?|(?:[0-9a-f:]+)(?:\/(?:[0-9]|[1-9][0-9]|1[01][0-9]|12[0-8]))?|loopback|linklocal|uniquelocal)$/i;

export function trustProxyHops(raw = process.env.TRUST_PROXY) {
  const value = String(raw || '')
    .trim()
    .toLowerCase();
  if (!value || value === 'false' || value === '0' || value === 'off' || value === 'no') return false;
  if (value === 'true' || value === 'on' || value === 'yes') return 1;
  const hops = Number(value);
  if (Number.isInteger(hops) && hops >= 1 && hops <= 5) return hops;
  return false;
}

export function trustProxySetting(raw = process.env.TRUST_PROXY): false | number | string[] {
  const hops = trustProxyHops(raw);
  if (hops) return hops;
  const value = String(raw || '').trim();
  if (!value) return false;
  const addresses = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!addresses.length || addresses.some((part) => !PROXY_ADDRESS.test(part))) return false;
  return addresses;
}

export function validateEnv(env: Record<string, unknown>) {
  const node = String(env.NODE_ENV || 'development');
  if (node === 'production' && !env.RESEND_API_KEY && !env.SMTP_HOST) {
    console.warn(
      '[env] Production has no RESEND_API_KEY or SMTP_HOST. Password reset emails will not be delivered.',
    );
  }
  if (node === 'production') {
    const access = String(env.JWT_ACCESS_SECRET || '');
    const refresh = String(env.JWT_REFRESH_SECRET || '');
    if (isWeakJwtSecret(access) || isWeakJwtSecret(refresh)) {
      throw new Error('Production JWT secrets are missing, too short, or still example values.');
    }
    if (access === refresh) {
      throw new Error('Production JWT access and refresh secrets must be different.');
    }
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
    if (!String(env.CORS_ORIGINS || '').trim()) throw new Error('CORS_ORIGINS is required in production.');
  }
  return env;
}

export function corsOrigin() {
  if ((process.env.NODE_ENV || 'development') !== 'production') return true;
  return (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}
