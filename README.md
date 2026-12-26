# TAKE ONE backend
Backend-only NestJS modular monolith for an adult-only social application. Current Phase 1 report: [docs/PHASE_1_FINAL_REPORT.md](docs/PHASE_1_FINAL_REPORT.md). This development branch is not a production release.

## Local development
```sh
cp .env.example .env
docker compose up -d
set -a; . ./.env; set +a
npm ci
npm run db:generate
npm run db:deploy
npm run db:seed
npm run dev
```
Create the private object-storage bucket and provide credentials only if testing media; see docs/OPERATIONS.md. Use separate test databases and never pass a production URL to integration tests.
- API: /api/v1; health /health, readiness /ready; dev Swagger /docs
- npm run check: generate, typecheck, lint, tests, build
- TEST_DATABASE_URL=<isolated PostgreSQL URL> npm run test:integration (apply migrations first)
- npm audit --omit=dev --audit-level=high
- Frontend handoff: docs/FRONTEND_HANDOFF.md

- Targeted M3 checks: `TEST_DATABASE_URL=<isolated _test PostgreSQL URL> npm run test:m3` (apply migrations first). See [M3 duo and availability](docs/M3_DUO_AVAILABILITY.md).

- Targeted M4 checks: `TEST_DATABASE_URL=<isolated _test PostgreSQL URL> npm run test:m4` (apply migrations first). See [M4 discovery and matching](docs/M4_DISCOVERY_MATCHING.md).
