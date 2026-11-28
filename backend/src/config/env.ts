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
    const weak = /dev_access_secret|dev_refresh_secret|change_in_prod|ChangeMe|example/i;
    if (access.length < 32 || refresh.length < 32 || weak.test(access) || weak.test(refresh)) {
      throw new Error('Production JWT secrets are missing, too short, or still example values.');
    }
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
    if (!env.CORS_ORIGINS) throw new Error('CORS_ORIGINS is required in production.');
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
