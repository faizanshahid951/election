import * as fs from 'fs';
import * as path from 'path';
import { assertIsolatedDatabase, assertNotWorkingDatabase } from './isolated-env';
import { mockSmtpPort } from './mock-smtp';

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

export function stripRealMailCredentials() {
  for (const key of MAIL_KEYS) delete process.env[key];
  process.env.RESEND_API_KEY = '';
  process.env.RESEND_TEST_TO = '';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(mockSmtpPort());
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_FROM = 'Election Command <no-reply@electioncommand.local>';
  process.env.MAIL_DEV_LOG_RESET_URL = 'false';
}

export function loadIsolatedTestEnv() {
  const envFile = path.join(__dirname, '../../.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq);
      if (key === 'DATABASE_URL' || MAIL_KEYS.has(key)) continue;
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
  stripRealMailCredentials();
  assertIsolatedDatabase();
}
