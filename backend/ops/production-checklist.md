# Production configuration checklist (do not deploy from this document)

- Terminate TLS at a reverse proxy; set `NODE_ENV=production`.
- Set `CORS_ORIGINS` to the exact frontend origin(s). Do not use `origin: true`.
- Replace JWT access/refresh secrets; they must be long, unique, and not example values.
- Run `npx prisma migrate deploy` against the production database. Do not use `db push`.
- Point `DATABASE_URL` at PostgreSQL 16 with a connection pool limit.
- Keep Form-45 files on a private disk path (`STORAGE_LOCAL_DIR`); do not serve that directory publicly.
- Disable Swagger (`/docs` is off when `NODE_ENV=production`).
- Confirm `/health/live` and `/health/ready` with the proxy.
- Rotate secrets by minting new JWT keys and requiring re-login (single session hash per user).
- Retain application logs without Authorization headers, passwords, or Form-45 bytes.
- Schedule `pg_dump` backups; restore only to an isolated database.

This application is not publicly deployed as part of Phase 8.
