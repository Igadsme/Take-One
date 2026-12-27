# Phase 1 engineering handoff

Status: working implementation branch, **NO-GO for production/frontend freeze until the open acceptance gates below are addressed**.

## Scope and product decisions
- NestJS modular services, PostgreSQL/Prisma retained; no frontend or production deployment.
- Existing API paths retained where feasible. Discovery uses caller-selected coarse region codes and requires both users to opt into active duo/availability, verified email, and discovery visibility. Region codes are not exact coordinates; distance/radius matching is not complete.
- Standard match requires four distinct, active participants; private votes are only returned to their owner. A decline closes the proposal without identifying the voter.
- Social modes share an activity lifecycle with mode-specific minimum participant counts and time limits, and invitations restricted to friends or active matches. These are initial product rules, not a complete independently specified mode engine.
- Email/push use HTTPS provider webhook contracts; provider credentials and deployment are not configured. In-app notifications are authoritative. No live messages were sent to real users.
- S3 private objects and short-lived signed links; image magic-byte and size checks. No malware scanning or image decoding/re-encoding yet.
- PostgreSQL job claiming provides retries and dead-letter state; Redis is optional for Socket.IO cross-instance broadcasts. Expiration sweep is idempotent.
- Account deletion anonymizes account identity, invalidates sessions/duos/matches and schedules private media removal; historical records retain opaque identifiers, and full retention/legal policy remains to be reviewed.

## Milestones
| Milestone | Evidence | Remaining acceptance work |
|---|---|---|
| M2 Identity/privacy | Account token workflows, profile changes, block/report, account removal/export, session management, rate-limit and media paths | Live email/S3, provider verification, comprehensive privacy-export/deletion and policy audit, moderation of content other than users |
| M3 Duos | Role-specific invitation lifecycle, canonical pair and deferred selection constraints, member consent, expiry, private approximate radius and region-only modes; see M3 follow-up below | Staging abuse, load and client consent/region-mode UX review; overall production gates remain |
| M4 Matching | Global explainable interest ranking, signed pagination, shared four-person eligibility checks, participant snapshots, private ballots, transactional finalization and unmatch; see M4 follow-up | Production-scale performance and abuse testing, frontend flow validation and overall release gates |
| M5 Communication | Durable ordered chat, sync/tombstones, idempotent sends and notifications, receipts, typing, private media cleanup, authenticated socket fanout | Live configured S3/push, Redis multi-host/load/failure validation, moderation realtime refinement, frontend sync integration |
| M6 Social modes | Four distinct role/consent policies, private Setup/Plot Twist reveal, dedicated available-duo discovery and exact four-member Emergency invitations | Frontend product/consent validation, cross-mode abuse/load review, broader operational verification |
| M7 Missions | Scheduling, reschedule and reconsent, polling, tasks, private feedback, calendar export | Reliable reminder scheduling and queue integration, complete collaboration/permission semantics |
| M8 Operations | In-app notification, device prefs, push job, cleanup job, admin report queue, audit record, progression counters | Live push and storage, automated orphan cleanup, full export/retention, achievements/memories breadth, metrics, admin operations breadth |
| M9 Hardening | PostgreSQL migrations, local compose, Dockerfile, CI workflow, TypeScript, lint, tests, development Swagger | Final coverage thresholds, security/audit signoff, production image/Redis/S3 verification, load/restore tests, complete OpenAPI contract and live CI evidence |

## Verification
See final test evidence recorded below. No release is authorized. Never infer an external provider works from an adapter compiling.

### Local verification, December 25 2026
- Dependency installation: PASS; Prisma Client 6.19.3 generation PASS (no checksum bypass).
- Real isolated embedded PostgreSQL 19.0 test instance (TCP loopback only): all five migrations, including four new Phase 1 migrations, applied successfully. CI is configured for PostgreSQL 16; that version has not been executed here.
- Build, strict type check, and ESLint: PASS. Lint configuration is a minimal correctness ruleset, not a full security review.
- Jest: 3 suites, 16 tests, 16 passed; 12 database-backed workflows, including true HTTP and live Socket.IO delivery. Tests include two original auth and two original social unit tests.
- Reported statement coverage 62.69%; branch coverage 47.07%; lines 75.8%; functions 45.54%. These are below the requested thresholds (85% statements, 80% branches, 95% critical module statements); additional unexercised paths remain.
- npm audit --omit=dev: 0 known vulnerabilities in the returned audit (0 critical/high/moderate/low). Upgraded Zod to 4.6.7+ and applied targeted overrides of deepmerge-ts 8.0.3 and effect 3.22.6 within Prisma configuration; Prisma 6 generation and migration passed afterward.
- Actual verified flows: baseline registration rejection, login/session ownership/logout, token rotation and confirmed replay, single-use reset/revocation, profile update/privacy, reverse friend-request concurrency, duo acceptance and per-member availability, private vote authorization and four-person concurrent finalization, message idempotency/membership, activities/polls/tasks, blocking/invalidation, database constraint rejection, authenticated HTTP and Socket.IO.
- Not verified: external email/push hooks, live S3/MinIO, Redis cross-instance, Android/iOS frontend, Docker production build, remote CI, load/performance, backup/restore, full account deletion/retention, exhaustive authorization matrix. No production system was deployed or real notifications sent.

**Decision: NO-GO for declaring Phase 1 complete or production-ready.** A substantial working backend is suitable for controlled continued development and contract review. Complete remaining acceptance gates before merging/releasing or freezing the frontend API.

## M2 targeted follow-up (supersedes earlier verification figures)
See [M2 identity and safety](M2_IDENTITY_SAFETY.md). The M2 code now includes durable encrypted verification/reset jobs, database-backed per-identity throttles, sanitized private image handling, report evidence and moderation of messages/photos, current-password-protected account lifecycle, reactivation and paginated exports. All six migrations passed against PostgreSQL 16.16; **32 tests passed across five suites**. Reported statement/branch/line coverage 75.98% / 64.66% / 91.14%; production dependency audit returned zero known vulnerabilities. Live configured providers and coverage targets are still outstanding; the Phase 1 NO-GO remains.

## M3 targeted follow-up (current verification)
See [M3 duo and availability](M3_DUO_AVAILABILITY.md). Added role-specific invitations, terminal reasons, atomic selection/consent withdrawal, expiry pruning, private approximate-cell radius checks (legacy region-only separately labeled), location-change throttling, proposal invalidation and database constraints. Seven migrations passed against PostgreSQL 16.16 plus a populated legacy upgrade smoke test. **51/51 tests in seven suites**; statement/branch/line/function coverage 80.09/73.69/93.24/66.49%. Build, typecheck, lint, Prisma generate and production audit (zero known vulnerabilities) passed. Prior M2 push CI passed. M3 supports M4 development; exact location verification is not provided, and coverage, provider, security/anti-inference, frontend, scale and operations gates remain. Phase 1 production NO-GO unchanged.

## M4 targeted follow-up (current verification)
See [M4 discovery and matching](M4_DISCOVERY_MATCHING.md). Added shared SQL eligibility, 0–100 explainable global interest ranking, signed keyset pagination, four-participant snapshots, immutable private ballots/terminal state, transactional match and chat integrity, expiry, unmatch, pair cooldown and account-level request quotas. Eight PostgreSQL 16.16 migrations plus populated M3 upgrade smoke passed. **72/72 tests in nine suites**, including 21 new M4 tests; 82.23% statement / 76.16% branch / 94.05% line / 70.12% function coverage. Matching folder 94.94% statements and 98.81% lines. Build/typecheck/lint/Prisma generation and production audit (zero known vulnerabilities) passed. Previous M3 remote CI passed. GO for M5 development only; actual production-scale load, broader anti-inference/abuse review, coverage, frontend, live provider and operational verification remain. Production NO-GO unchanged.


## M5 and M6 targeted follow-up (December 26, 2026)
See [M5 communication](M5_COMMUNICATION.md) and [M6 social modes](M6_SOCIAL_MODES.md). Ordered messages and database-triggered deletion tombstones, bounded cursor sync, monotonic read/delivery receipts, authenticated typing and fanout, account quotas, idempotent notifications, author media cleanup, and archival restoration are implemented. Distinct social roles, privacy projections, independent acceptance, server-selected Plot Twist, and dedicated eligible Emergency duo discovery/invitations are implemented. Existing open legacy specialized invitations are cancelled rather than grandfathered; MISSION is preserved.

All ten migrations applied to PostgreSQL 16.16. A populated M4 upgrade smoke passed (historical order/read markers, old deleted attachment cleanup, tombstone allocation, existing specialized-invite cancellation and unchanged MISSION). Full local test run: **82 passed, 1 skipped, 11 suites passed**. The only skip is the Redis two-instance test because no local Redis executable was available; CI now provisions Redis 7 and sets TEST_REDIS_URL. Coverage: 84.55% statements, 79.61% branches, 95.73% lines, 74.33% functions; chat service 93.84% statements/100% lines; activity service 85.48% statements/93.61% lines. Previous M4 push CI completed successfully. The overall 85/80/95 critical acceptance thresholds are not yet fully reached. Actual provider endpoints, production-scale load, frontend and remaining M7–M9 still need verification. **GO for continued M7 development; NO-GO for production.**
