# Feature traceability

| Area | Status | Evidence / next work |
|---|---|---|
| Foundation, strict TypeScript, health | VERIFIED | `src/main.ts`, `src/health.controller.ts`; build and unit tests pass |
| Registration, exact age gate, Argon2id login | IMPLEMENTED BUT NOT FULLY VERIFIED | `src/auth`; email verification and provider adapters remain |
| Rotating refresh sessions, replay revocation, ownership-checked logout | IMPLEMENTED BUT NOT FULLY VERIFIED | `src/auth`; real PostgreSQL concurrency tests remain |
| PostgreSQL persistence baseline and initial migration | IMPLEMENTED BUT NOT FULLY VERIFIED | `prisma/schema.prisma`, `prisma/migrations`; engine access blocks deployment |
| Friendships, profiles, duos | NOT IMPLEMENTED | Schema groundwork only |
| Matchmaking, private voting | NOT IMPLEMENTED | Schema groundwork only; transactional service remains |
| Profiles, authenticated search, friendships, and duo lifecycle | IMPLEMENTED BUT NOT FULLY VERIFIED | `src/social`; database-backed integration and concurrency tests remain |
| Messaging, Socket.IO, workers, media, notifications, safety, moderation | NOT IMPLEMENTED | Planned in `IMPLEMENTATION_PLAN.md` |
| Frontend handoff and OpenAPI | NOT IMPLEMENTED | Documentation milestone remains |
