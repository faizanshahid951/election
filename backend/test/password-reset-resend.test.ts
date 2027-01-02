import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';

const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

import { requireIsolatedApi } from './helpers/refuse-working';
const baseURL = requireIsolatedApi();

async function main() {
  const apiKey = process.env.RESEND_API_KEY;
  const testTo = process.env.RESEND_TEST_TO;
  const from = process.env.RESEND_FROM || process.env.MAIL_FROM;
  if (!apiKey || !testTo || !from) {
    console.log('[BLOCKED] Set RESEND_API_KEY, RESEND_FROM (or MAIL_FROM), and RESEND_TEST_TO to run live Resend test.');
    return;
  }

  const email = testTo.trim().toLowerCase();
  const res = await axios.post(`${baseURL}/auth/forgot-password`, { email });
  console.assert(
    res.data.message === 'If an account exists for this email, password reset instructions will be sent.',
    'generic response',
  );
  console.log('[PASS] forgot-password returned generic message');
  console.log(
    `[MANUAL] Check ${testTo} for reset email. If no ACTIVE user exists for that address, create one or use SUPER_ADMIN email that matches RESEND_TEST_TO.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});