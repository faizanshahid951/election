# Production configuration checklist (do not deploy from this document)

- Terminate TLS at a reverse proxy; set `NODE_ENV=production`.
- Set `CORS_ORIGINS` to the exact frontend origin(s). Do not use `origin: true`.
- Serve the built frontend with the Content Security Policy from `csp-policy.ts`. `vite preview` sends that header.
- Replace JWT access/refresh secrets; they must be long, unique, and not example values.
- Run `npx prisma migrate deploy` against the production database. Do not use `db push`.
- Point `DATABASE_URL` at PostgreSQL 16 with a connection pool limit.
- Keep Form-45 files on a private disk path (`STORAGE_LOCAL_DIR`); do not serve that directory publicly.
- New evidence directories are created as `0700` and new files as `0600`. Existing files are not rewritten automatically. After confirming the service account owns the directory, migrate older files with `chmod 700 "$STORAGE_LOCAL_DIR"` and `chmod 600 "$STORAGE_LOCAL_DIR"/*`.
- Leave `TRUST_PROXY` unset unless a known reverse proxy is in front of the API. Prefer the proxy hop count or the proxy IP/CIDR list. Direct clients must not be able to spoof `X-Forwarded-For`.
- Disable Swagger (`/docs` is off when `NODE_ENV=production`).
- Confirm `/health/live` and `/health/ready` with the proxy.
- Rotate secrets by minting new JWT keys and requiring re-login (single session hash per user).
- Retain application logs without Authorization headers, passwords, or Form-45 bytes.
- Schedule `pg_dump` backups; restore only to an isolated database.

This application is not publicly deployed as part of Phase 8.
