# Password reset email (Resend)

Password reset is sent **only from the NestJS backend**. React calls `POST /auth/forgot-password` and never talks to Resend directly.

## Environment variables

Copy [`backend/.env.example`](../.env.example) and set:

| Variable | Required | Purpose |
|----------|----------|---------|
| `APP_URL` | Recommended | Frontend base for reset links (e.g. `http://localhost:8443`) |
| `APP_PUBLIC_URL` | Fallback | Used when `APP_URL` is unset |
| `RESEND_API_KEY` | For real email | Resend API key (server only, never commit) |
| `RESEND_FROM` | With Resend | Verified sender (preferred env name) |
| `MAIL_FROM` | Alias | Same as `RESEND_FROM` if you already use this name |
| `MAIL_DEV_LOG_RESET_URL` | Dev only | Set `true` to log reset URLs when no provider is configured |
| `RESEND_TEST_TO` | Optional test | Inbox for `test/password-reset-resend.test.ts` |

Optional **SMTP fallback** when `RESEND_API_KEY` is empty: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.

If Resend and SMTP are both unset, the API still returns a **generic** message, but the server logs **Password reset email NOT sent** and does not claim delivery.

## Resend setup

1. Create an API key at [resend.com](https://resend.com).
2. Verify your domain **or** use Resend’s onboarding sender for initial tests (per Resend docs).
3. Set `RESEND_FROM` to an address Resend allows for your account.
4. Add `RESEND_API_KEY` and `RESEND_FROM` to `backend/.env`.
5. Restart the Nest API on port 3000.

## Local test workflow

1. Ensure an **ACTIVE** user exists (e.g. seeded Super Admin).
2. Set `APP_URL=http://localhost:8443`, Resend vars, restart API.
3. Open `http://localhost:8443/forgot-password`, submit that user’s email.
4. Check inbox for branded email; link format: `{APP_URL}/reset-password?token=...`
5. Complete reset → `/password-reset/success` → sign in with new password (role redirects unchanged).
6. Unknown email → same UI message, no email.
7. Pending/suspended users → generic message, no email, no token side effects for ineligible accounts.

## Automated tests

```bash
# Token + reset logic (no email)
npx ts-node --transpile-only test/password-reset.test.ts

# Live Resend send (requires RESEND_API_KEY, RESEND_FROM, RESEND_TEST_TO)
npx ts-node --transpile-only test/password-reset-resend.test.ts
```

## API summary

- `POST /auth/forgot-password` — rate limited; generic response always
- `POST /auth/validate-reset-token`
- `POST /auth/reset-password` — revokes sessions, marks token used

Tokens: 20 minutes, SHA-256 hash in `PasswordResetToken`, single-use.