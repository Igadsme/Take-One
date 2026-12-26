# Phase 1 feature traceability
See [Phase 1 report](PHASE_1_FINAL_REPORT.md) for milestone-level scope, tested core flows, and open acceptance gates. The earlier claim that profile and duo workflows were schema-only is superseded by the actual source and integration tests.

| Area | Implementation |
|---|---|
| Auth, sessions, password reset, verification | src/auth |
| Profiles, friendship, duo availability | src/social |
| Authorization/transaction policy | src/common/policy.ts |
| User safety/admin | src/safety |
| Consent-based matching | src/matching |
| HTTP and realtime conversations | src/communication |
| Modes, missions, polls, tasks, calendar | src/activities |
| Private media | src/media |
| Notifications, expiration, durable jobs | src/operations |
| Data constraints | prisma/migrations |
| Verification | test/phase1.integration.spec.ts, CI |

Use VERIFIED only for workflows directly covered by successful checks; do not relabel all M2–M9 as complete simply because endpoints exist.

## M2 follow-up evidence
[Dedicated identity/safety report](M2_IDENTITY_SAFETY.md): M2 implementation strengthened and the local regression passes on PostgreSQL 16.16, including provider test endpoints. Live email/object storage and formal coverage/security acceptance remain pending. Do not mark M2 production-verified.

## M3 follow-up evidence
See [M3 Duo and availability](M3_DUO_AVAILABILITY.md) for invitation authorization and concurrency, terminal state, deferred selection constraints, independent availability, approximate-radius/region-only location policy and the explicit remaining production gates. New tests: `test/m3.integration.spec.ts`, `test/m3.location.spec.ts`.
