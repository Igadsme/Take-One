# TAKE ONE backend

Backend-only modular monolith for the TAKE ONE social application. The implementation is being developed against the assignment in `IMPLEMENTATION_PLAN.md`; progress and verified limitations are recorded in `PROGRESS.md` and `docs/FEATURE_TRACEABILITY.md`.

## Local start

```bash
cp .env.example .env
docker compose up -d
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Health: `GET /health`; readiness: `GET /ready`.
