# Hrify

**Self-hosted HR + India statutory payroll for SMEs** — AGPL-3.0, one company per install, rules you can verify and adapt.

Hrify covers hire → attendance → payroll draft → CA verify → lock → filings, with employee self-service for leave, payslips, and tax. Built for India SME owners/HR (~5–50 people) and the CA who gates statutory rules before lock.

> Repo folder / npm package may still say `india-hr-system`; the product name in the UI and docs is **Hrify**.

## Quickstart (Docker Compose)

Requires Docker with Compose v2.

```bash
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, ENCRYPTION_KEY, SESSION_SECRET
#   openssl rand -hex 32   # run twice — once per secret
docker compose up --build
```

Open <http://localhost:3000>. A fresh install redirects to the setup wizard (company + owner account). Migrations run when the `web` container starts.

**Back up `ENCRYPTION_KEY`.** It encrypts vault fields (Aadhaar, PAN, bank). Losing it makes that ciphertext unrecoverable — see [Adapting Hrify](docs/adapting.md#encryption_key).

If you serve over HTTPS behind a reverse proxy, set `COOKIE_SECURE=true`.

## Docs

| Doc | Purpose |
|---|---|
| [Adapting Hrify](docs/adapting.md) | Branding, settings, rules YAML, module map, invites |
| [Sample adopter checklist](docs/acmy-rollout.md) | Dry-run → CA verify → first live lock (Acmy-shaped example) |
| [Productize design](docs/superpowers/specs/2026-12-01-hrify-productize-design.md) | UI/IA, adaptability, module layout |
| [v1 statutory design](docs/superpowers/specs/2026-11-30-india-hr-system-design.md) | Authoritative payroll / vault / lock behavior |

## Develop

```bash
npm install
cp .env.example .env            # and fill in secrets
docker compose up -d db         # or point DATABASE_URL at any PostgreSQL 14+
npm run db:migrate
npm run dev
```

- `npm test` — Vitest (app + `@india-hr/payroll-engine`, including rule goldens)
- `npm run typecheck`
- `npm run db:generate` — migration after editing `src/lib/db/schema.ts`

CI runs `npm test` on every pull request. Golden rule failures fail the build.

## Layout

- `src/` — Next.js App Router (UI, API, auth); domain libs under `src/lib/{people,hire,time,pay,ess,…}`
- `drizzle/` — SQL migrations
- `packages/payroll-engine/` — pure statutory math + rule loader (no DB/network)
- `rules/` — versioned statutory YAML (`pf`, `esi`, `pt`, `lwf`, `tds`)

## License

AGPL-3.0-only. See [`LICENSE`](LICENSE).
