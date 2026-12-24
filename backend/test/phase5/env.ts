import * as fs from 'fs';
import * as path from 'path';

export const PHASE5_DATABASE = 'election_command_perf_phase5';
export const WORKING_DATABASE = 'election_command_dev';
export const PHASE5_API_PORT = process.env.PHASE5_API_PORT || '3200';
export const PHASE5_PASSWORD = process.env.PHASE5_PASSWORD || 'Phase5Perf!2026';

const MAIL_KEYS = new Set([
  'RESEND_API_KEY',
  'RESEND_FROM',
  'RESEND_TEST_TO',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_SECURE',
  'MAIL_FROM',
  'MAIL_DEV_LOG_RESET_URL',
]);

export function databaseName(connection = process.env.DATABASE_URL || '') {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    return '';
  }
}

export function isolatedDatabaseUrl(source = process.env.DATABASE_URL || '') {
  const url = new URL(source);
  url.pathname = `/${PHASE5_DATABASE}`;
  return url.toString();
}

export function loadPhase5Env() {
  const envFile = path.join(__dirname, '../../.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq);
      if (MAIL_KEYS.has(key)) continue;
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to derive the isolated Phase 5 database.');
  process.env.DATABASE_URL = isolatedDatabaseUrl(process.env.DATABASE_URL);
  process.env.RESEND_API_KEY = '';
  process.env.RESEND_TEST_TO = '';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = process.env.MOCK_SMTP_PORT || '2526';
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_FROM = 'Election Command <no-reply@electioncommand.local>';
  process.env.MAIL_DEV_LOG_RESET_URL = 'false';
  const name = databaseName();
  if (name !== PHASE5_DATABASE || name === WORKING_DATABASE) {
    throw new Error(`Refusing to run Phase 5 against database "${name || 'unset'}".`);
  }
  const api = process.env.API_BASE || `http://127.0.0.1:${PHASE5_API_PORT}`;
  const port = new URL(api).port;
  if (!port || port === '3000') throw new Error('Phase 5 API_BASE cannot use port 3000.');
  process.env.API_BASE = api.replace(/\/$/, '');
  return { database: name, apiBase: process.env.API_BASE };
}
