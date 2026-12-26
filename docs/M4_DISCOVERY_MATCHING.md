# M4 — Discovery and matching

Development-only backend milestone. Extends M3 without changing its approximate-cell and user-consent contract. No frontend, external provider, production deployment, or main merge.

## Discovery

- Caller must be an accepted active duo member. Candidate eligibility is checked in PostgreSQL by the same predicate used for proposal creation and voting: exactly four distinct active accounts, verified email, current selected duo, accepted friendship within each duo, current independently confirmed windows, discovery visibility (not incognito), no block in either direction among the four, and a mutually acceptable M3 location mode.
- In approximate-cell mode every pair of cell centers must lie within both people's radius. Use great-circle distance; antimeridian and polar cases are supported; a conservative latitude prefilter never excludes a valid candidate. Region-only mode requires the same normalized region across all four and is explicitly labeled, not radius verified. Mixed modes are rejected.
- Rank globally before pagination using **Jaccard shared public duo interests**: normalize lowercase, trim and collapse whitespace, remove empty/duplicate tags; score = floor(100 × shared distinct tags / union distinct tags), or zero for empty union. No individual profile interests, physical proximity, gender or private traits are used for ranking. Return shared tags and counts supporting the score; tie-break by UUID ascending.
- Signed discovery cursors carry score and ID, are bound to caller and own duo, expire after 15 minutes and are invalid after signing-key rotation. Results use live eligibility and ranking, not a frozen snapshot: if inputs change, restart from the first page. No total count; no location, exact distances, location/window values, individual preferences, or account secrets are returned. Page limit 1–50 (default 20).
- Existing live proposals, active matches and 24-hour pair cooldown after decline/cancel/unmatch are excluded. Expired or invalidated proposals allow fresh eligible consent. Database-backed per-account limits: 120 discovery requests/minute and 20 proposal attempts/hour; safety actions/cancel are unrestricted by those limits. Multiple accounts can still probe; abuse monitoring and load validation are release gates.

## Four-person consent

- Sending a proposal creates a stable four-person participant snapshot; **the proposer does not auto-vote**. All four receive in-app proposal notifications with proposal ID only. Deadline is a fixed 24 hours from creation, independent of the private availability windows. Expired consent or eligibility changes can close it earlier. No actor attribution, voting order/count, other person's ballot, or private window is disclosed.
- Each participant may vote INTERESTED, NOT_INTERESTED or NOT_NOW. Any negative choice closes as generic DECLINED. A participant can cancel a pending proposal. Retry of the same prior ballot on MATCHED/DECLINED returns the terminal result without generating another ballot/match/notification. Different choice after closure is rejected. Expired action attempts persist EXPIRED and return 409 even before the sweep; no vote is recorded on an expired proposal. If an out-of-band policy change is discovered on voting, persist INVALIDATED.
- New ballots serialize through a common proposal-row write inside serializable transactions with bounded retries. Exactly four interested votes, current eligibility and unexpired proposal are required for MATCHED, with one match, one conversation, and exactly the captured four conversation members in the same transaction. Group notifications are transactionally created once. No chat before unanimous consent.
- A member can end a confirmed match; this records endedAt and immediately prevents new chat through the existing authorization policy, hides the conversation ID in the match history, and starts pair cooldown. It does not reveal who ended it. Blocks, duo dissolution and account disable/delete continue to revoke safety-sensitive access; immutable participant IDs are retained for history and personal data export, while account deletion removes the departing person's own ballot.
- Pending proposal list/detail and historical match access are scoped to captured participants. Return only own vote; live detail exposes current visible duo/member names, never private profile fields. Closed detail omits other profiles. Historical match summary retains opaque ID/time fields only; an ended match exposes no conversation ID.

## Authenticated API changes (/api/v1)

| Endpoint | Contract |
|---|---|
| GET /duos/:id/discovery | Optional limit (1–50, default 20), opaque after cursor. Returns items, nextCursor; score 0–100 and scoreBreakdown (sharedInterestCount, distinctInterestCount). |
| POST /proposals | {duoId,targetId}; returns proposal summary (no auto-vote). 409 for existing or cooldown pair. |
| GET /proposals | Array; optional limit (1–100, default 100) and before=last proposal UUID; order createdAt DESC/id DESC. |
| GET /proposals/:id | Member-only summary and visible live duo/member projections; no other's vote. |
| POST /proposals/:id/vote | {choice}; returns id, status, matchId on MATCHED. |
| POST /proposals/:id/cancel | Member-only cancel or end; idempotent for already cancelled/ended. |
| GET /matches | Same proposal summary/pagination for MATCHED history (including ended). |
| POST /matches/:id/end | Member-only unmatch; returns {ended:true}. |

Use the existing chat API only after MATCHED and a present active conversationId. Refresh state after a conflict/expiration/withdrawal. A 429 limits probing/solicitation, not the ability to revoke consent. No frontend API freeze yet. Older raw UUID discovery cursors intentionally no longer work; start fresh after upgrade.

## Migration and integrity

`20261225060000_matching` adds MatchParticipant snapshot table, composite ballot FK, canonical proposal pair check, closed timestamps, pair/ranking filter indexes, unique active match pair, match pair key, deferred proposal/participant/finalized match/chat checks, immutable pair/participant/terminal state, and open-ballot guard. It backfills historical participant snapshots from accepted duo memberships, canonicalizes reversed pair order, sets missing terminal timestamps from stored creation/expiry (historical estimates), and preserves existing match/chat IDs and available ballots. It refuses malformed legacy proposals, outsider ballots, duplicate active matched pairs or malformed match chats instead of inventing participants or removing data. Historical ended matches may have fewer ballots because account deletion can remove them; new finalization requires four. Review a backup/restore and migrated dataset before releasing.

## Verification
- PostgreSQL 16.16: all eight migrations applied on a fresh isolated test database; a separate populated M3-to-M4 upgrade smoke test passed with canonicalized proposal order, terminal timestamp backfill, eight captured participant rows for two proposals, retained historical ballots and unchanged match/conversation IDs. Historical ended match had an erased ballot; migration preserved it without fabricating consent.
- Final combined regression: **72/72 tests passed in nine suites** (17 new M4 PostgreSQL/HTTP/concurrency cases, four new cursor unit cases; all 51 previous tests passed).
- Verified across 63 synthetic candidates: globally ordered pages, deterministic tie handling, normalized interests, bounded/signed cursors, no duplicate rows in a static ranking, no private ranking inputs. Confirmed hard filters, privacy, antimeridian radius, mixed-mode exclusion, reverse proposal race, simultaneous ballots, idempotent retries, expiry/invalidations, cooldown, cancellation/block races, group notification and conversation integrity, account deletion and member-only history/export.
- Initial regression found a non-UTC database timestamp cast; corrected to ISO timestamptz converted to UTC and explicitly set UTC creation timestamps. Integration test timeout is bounded at 30 seconds for slower database/password hashing environments; production timeouts unchanged. Final exact-version run passed.
- Prisma Client 6.19.3 generation, build, typecheck, lint, git diff integrity and production dependency audit: PASS (0 known vulnerabilities).
- Full coverage: **82.23% statements, 76.16% branches, 94.05% lines, 70.12% functions**. Matching folder: 94.94% statements, 90.97% branches, 98.81% lines; matching service 95% statements and 98.44% lines; cursor 100% statements/branches. Global Phase 1 statement/branch and all critical module targets remain open.
- M3 remote GitHub workflow previously passed; M4 remote CI must be confirmed on its commit. No live providers, production-scale load validation or deployment.

**M4 decision: GO to continue M5 development; conditional production-grade milestone acceptance.** The 63-candidate test is not a production load benchmark. Production-scale ranking/paging, repeated/multi-account abuse and anti-inference review, coverage, frontend consent/cursor migration, provider and operational gates remain. Phase 1 remains NO-GO for production.
