# TAKE ONE implementation plan

## Milestones

1. Foundation: strict TypeScript/NestJS runtime, configuration, validation, secure headers, Prisma/PostgreSQL schema, health endpoints, authentication/session rotation, CI.
2. Identity and safety: profiles, age and verification adapters, friendships, invitations, blocks, privacy policy, media contracts.
3. Duo and availability: duo membership state machine, active duo, availability expiration, coarse location contracts.
4. Discovery and matching: explainable scoring, hard privacy/block filters, unanimous private voting, transactional match finalization.
5. Communication: conversations, authenticated Socket.IO, durable messages, idempotency, receipts, reconnection.
6. Social modes: Wingman, Setup, Emergency 2-Man, Plot Twist.
7. Mission Control: missions, scheduling, polls, tasks, reminders, calendar export, debriefs.
8. Progression and operations: memories, rewards, notifications, safety center, moderation, privacy export/deletion, analytics.
9. Hardening: integration/concurrency/security/load tests, OpenAPI and frontend handoff, backup/restore, CI gates.

## Current scope

Milestone 1 is implemented as a working baseline. The repository started empty, so later milestones remain explicitly tracked in `docs/FEATURE_TRACEABILITY.md`.
