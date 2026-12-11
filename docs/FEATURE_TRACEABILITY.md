# Feature traceability

| Area | Status | Evidence / next work |
|---|---|---|
| Foundation, strict TypeScript, health | IMPLEMENTED BUT NOT FULLY VERIFIED | `src/main.ts`, `src/health.controller.ts`; requires dependency install and database validation |
| Registration, age gate, Argon2id login | IMPLEMENTED BUT NOT FULLY VERIFIED | `src/auth`; email verification and provider adapters remain |
| Rotating refresh sessions and logout | IMPLEMENTED BUT NOT FULLY VERIFIED | Hashed token rotation and revocation in `AuthService`; reuse tests remain |
| PostgreSQL persistence baseline | IMPLEMENTED BUT NOT FULLY VERIFIED | `prisma/schema.prisma`; migration generation and PostGIS queries remain |
| Friendships, profiles, duos | NOT IMPLEMENTED | Schema groundwork only |
| Matchmaking, private voting | NOT IMPLEMENTED | Schema groundwork only; transactional service remains |
| Messaging, Socket.IO, workers, media, notifications, safety, moderation | NOT IMPLEMENTED | Planned in `IMPLEMENTATION_PLAN.md` |
| Frontend handoff and OpenAPI | NOT IMPLEMENTED | Documentation milestone remains |
