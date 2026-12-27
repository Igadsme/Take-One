# M2: Identity, privacy and safety
## API and security decisions
- Account registration validates normalized username/email, nonblank display name, 12–128 character password, and date-only adult-age eligibility. Date of birth is self-reported; this is not external identity/age verification.
- Login checks account state, uses an Argon2id dummy hash for nonexistent/inactive users, and rechecks the password hash/state inside a Serializable session-creation transaction. A DB-backed HMAC identity limit supplements the existing HTTP IP throttle. This reduces obvious response timing differences but does not assert perfectly constant time.
- Verification and reset requests return the same outward accepted response for unknown or ineligible addresses when delivery is configured. The latest request invalidates older tokens. Tokens are one-use, expire in 30 minutes, and are stored as SHA-256 digests. The durable email job contains an AES-256-GCM encrypted token with the token record ID bound as AAD; the ciphertext payload is removed on terminal job outcomes. The email transport receives the plaintext token only over the configured HTTPS connection. Test mode alone allows local HTTP loopback. Receipt of provider 2xx means accepted by provider, not delivery to mailbox.
- Set EMAIL_WEBHOOK_URL, EMAIL_WEBHOOK_TOKEN (at least 16 characters), and EMAIL_OUTBOX_KEY (32 bytes base64). Keep the encryption key stable while jobs are in flight. Rotate by first draining/invalidating old jobs and reissuing requests; do not commit real secrets. Provider must deduplicate by Idempotency-Key. Missing configuration returns 503; the account can request verification after configuring the provider.
- Password change/reset revokes active sessions and other reset tokens. A random incorrect refresh token does not revoke a valid session; proven consumed-token replay does. Account deactivate/delete requires the current password in the request body; deactivation is reversible through POST /api/v1/auth/reactivate (email + password). Reactivation does not revive old duos, matches, invitations, or sessions. A suspended or deleted account cannot self-reactivate.
- Profile privacy: private/incognito accounts are hidden from other users' search and profile reads. Friends-only requires an accepted friendship. New friend requests require a visible target. Blocking removes friendships, disables dependent match/chat/activities and hides profiles. Unblocking does not restore the removed friendship.
- Profile and chat images are decoded with a 16-million-pixel limit, single-frame PNG/JPEG/WebP only, resized within 1600px, and re-encoded as WebP without metadata. Limit incoming and outgoing bytes to 5 MB. No arbitrary SVG or original bytes are stored. This is image sanitation, not a comprehensive malware scanner or content classification system.
- Storage is private. Profile photo access checks live profile visibility; chat attachment access checks live conversation membership and block rules. Photo replacement/removal and moderated removal enqueue object deletion. Signed URLs expire after 60 seconds and cannot be revoked during that TTL. Previously issued URLs and provider caches are a documented residual risk.
- User, message, and media reports have a unique open subject per reporter. Message reports require current or historical conversation membership, including after a block or unmatch; no message contents are returned to the reporter. Media reports require profile visibility or conversation participation. Only active admins can review evidence or resolve cases. Audit events record review and resolution. Admins must be provisioned through authorized operational DB tooling, never user APIs.
- Account deletion requires password proof, revokes/removes sessions and tokens, anonymizes account identity, deletes sensitive profile/media/feedback, removes user votes, and queues object cleanup. Shared historical relational IDs and safety reports/audit events are preserved for integrity and safety. A formal retention/legal review remains before launch.
- Personal export is paginated, returns only authorized user-related data, excludes passwords, refresh and email tokens, object keys, and device secrets, and does not disclose other participants' private votes or report history. Use nextOffset until null. Pagination is not a frozen transactional export snapshot; concurrent updates may change results.

## API additions/changes
| Route | Details |
|---|---|
| POST /api/v1/auth/reactivate | email, password; deactivated accounts only |
| POST /api/v1/auth/verification/request | email; durable encrypted outbox |
| POST /api/v1/auth/password/request | email; durable encrypted outbox |
| DELETE /api/v1/profiles/me/photo | unlink current photo and queue deletion |
| POST /api/v1/reports | targetId, reason, optional subjectKind USER/MESSAGE/MEDIA + subjectId for content |
| GET /api/v1/admin/reports/:id | admin-only report evidence and audit |
| GET /api/v1/admin/reports/:id/media | admin-only, scoped signed media link |
| POST /api/v1/admin/reports/:id/resolve | resolution DISMISS/REMOVE_CONTENT/SUSPEND or legacy suspend boolean, exactly one |
| POST /api/v1/account/deactivate | password required |
| DELETE /api/v1/account | password required |
| GET /api/v1/account/export?offset=0&limit=100 | pages, max 200 per section |

## Verification
Run all migrations against an isolated database ending in _test, then:
```sh
TEST_DATABASE_URL=postgresql://.../takeone_test npm run test:m2
TEST_DATABASE_URL=postgresql://.../takeone_test npm run test:integration
```
The integration test suite runs a local loopback email and S3-compatible HTTP test endpoint. This exercises HTTP delivery/retry, image bytes, SDK signing requests and cleanup, not a real mailbox or real S3 authentication/service behavior. Configure authorized staging providers and perform real delivery/permission tests before production. The new partial unique report index intentionally refuses pre-existing duplicate open reports rather than silently deleting moderation history; resolve duplicates before applying to any existing DB.

## M2 acceptance report — December 25, 2026
- Prisma Client generation: PASS.
- All six migrations applied to real isolated PostgreSQL 16.16 (including the new M2 migration).
- Local combined regression: **32/32 tests passed in five suites** (16 new M2 cases: 12 PostgreSQL/provider integration tests and four security unit tests).
- M2's tested paths include age thresholds, registration validation, durable encrypted email retry, latest-token supersession, token expiry and replay, password reset and session revocation, private/friends-only/incognito profile visibility, friend request cancellation, image validation and metadata stripping, signed scoped profile media reads, replacement/deletion jobs, message/media reports, admin-only evidence and moderation, blocking, password-confirmed deactivation/deletion, reactivation, suspension and paginated secret-free export. HTTP tests reject mass assignment, null profile fields and malformed UUIDs.
- Regression includes earlier matchmaking, concurrency, messaging/Socket.IO and mission workflows.
- A PostgreSQL timezone bug in job claiming was detected by the first run; UTC clock comparisons and explicit UTC scheduling fixed it. The second M2 run passed; the final full run passed and exited normally after explicitly closing S3 clients.
- TypeScript build, ESLint, strict typecheck and git diff integrity: PASS.
- Production npm audit reports 0 known vulnerabilities.
- Combined Jest coverage: statements 75.98%, branches 64.66%, lines 91.14%, functions 57.62%. Auth folder 87.23% statements / 98.9% lines. Account service 85.93% statements / 97.61% lines; auth service 86.36% statements / 98.59% lines; safety service 84.35% statements / 97.11% lines. These are below the Phase 1 statement/branch thresholds. Do not substitute line coverage for statement coverage.

**M2 readiness: GO for continuing M3 development with the locally tested M2 implementation; conditional for formal production-grade milestone acceptance.** Remaining gates: actual configured email delivery/receipt and private object storage permission tests; expanded critical statement/branch coverage and authorization matrix; operational retention/deletion review, distributed IP rate limiting, media malware/content moderation policy, and remote CI. No real provider credentials, real emails, production deployment or main merge were used.
