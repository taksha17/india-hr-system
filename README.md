# india-hr-system

Self-hosted HR and statutory payroll for Indian SMEs (<50 employees). AGPL-3.0.

See `docs/superpowers/specs/2026-11-30-india-hr-system-design.md` and
`docs/superpowers/plans/2026-11-30-india-hr-system.md`.

First adopter rollout: [`docs/acmy-rollout.md`](docs/acmy-rollout.md).

## Status

End-to-end v1: company setup, roles (`owner`, `hr`, `manager`, `employee`), employees,
recruitment, leave, attendance, statutory payroll engine (all-state rules + CA gate),
exports, ESS, and Docker. One company per install. Financial year defaults to 1 April.

## Install (Docker Compose)

Requires Docker with Compose v2.

```bash
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, ENCRYPTION_KEY, SESSION_SECRET (see comments in the file)
#   openssl rand -hex 32   # run twice, once per secret
docker compose up --build
```

Open <http://localhost:3000>. A fresh install redirects to the setup wizard, which creates the
company and its owner account. After that, `/setup` redirects to the login page.

Migrations run automatically when the `web` container starts. Back up `ENCRYPTION_KEY`: it will
protect sensitive vault fields (Aadhaar, PAN, bank) and cannot be recovered if lost.

If you serve the app over HTTPS behind a reverse proxy, set `COOKIE_SECURE=true`.

## Develop

```bash
npm install
cp .env.example .env            # and fill in secrets
docker compose up -d db         # or point DATABASE_URL at any PostgreSQL 14+
npm run db:migrate
npm run dev
```

- `npm test` — Vitest (app lib + `@india-hr/payroll-engine`, including rule golden tests)
- `npm run typecheck`
- `npm run db:generate` — create a migration after editing `src/lib/db/schema.ts`

CI runs `npm test` on every pull request (`.github/workflows/ci.yml`). Golden rule failures fail the build.

## Layout

- `src/` — Next.js App Router app (UI, API, auth)
- `drizzle/` — SQL migrations
- `packages/payroll-engine/` — pure payroll engine (unit + golden tests)
- `rules/` — versioned statutory YAML (PF, ESI, PT, LWF, TDS)

## License

AGPL-3.0-only. See `LICENSE`.
