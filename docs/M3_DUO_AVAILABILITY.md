# M3 — Duo and availability

Development backend follow-up on the existing Phase 1 branch. M3 covers invitations, membership, individual selection and consent, expiry, location compatibility and the safety boundary to M4 matching. No frontend, location provider, production deployment or main merge.

## State and permissions

- A duo starts PENDING with one accepted inviter and one unaccepted invitee, both accepted friends. The canonical unordered pair may have exactly one pending/active duo. Only the invitee may accept/decline; only the inviter may cancel. Both accepted members may edit shared duo details or dissolve an active duo. The existing dissolve route also maps pending users to their appropriate decline/cancel action.
- Invitation deadline: seven days. Expired invitations are projected as closed even before background cleanup. The worker and replacement invitation transaction persist the expiration. The terminal state remains DISSOLVED for API compatibility, with `endedAt` and `endReason` (DECLINED, CANCELLED, EXPIRED, DISSOLVED, UNAVAILABLE). Safety/friendship invalidation does not overwrite a previously recorded terminal reason.
- In-app invitation, acceptance and explicit closure notifications contain identifiers/status only. Push still requires the existing configured provider.
- Users may belong to multiple duos, but can select at most one. Selecting another duo or deselecting clears their prior location and availability; it never selects or clears the partner's availability. Each member must independently select the same duo and confirm a valid window. Discovery additionally requires both verified emails, enabled discovery visibility, active accounts, accepted friendship, no blocking and a window currently in effect.
- Withdrawal, selection change, window expiry, radius or privacy change invalidates pending match proposals to prevent reuse of stale consent. Dissolution clears both selections and windows, invalidates pending proposals and ends existing matches; normal availability withdrawal does not end an already-confirmed match.
- Shared reads show the member's own region, approximate cell and window only. Partner sees a confirmation indicator, not the other person's location or exact window. Expired windows are hidden immediately and cleared by the periodic worker. A historical closed duo remains visible to its members, with consent/location wiped. Account data export remains self-only.

## API (authenticated)

All routes below are under `/api/v1`.

| Route | Request/response |
|---|---|
| POST /duos | {inviteeId, name}; returns pending duo view |
| GET /duos | Own duo views; up to 100 in ID order, optional UUID `?after=` from last entry |
| GET /duos/:id | Own member-scoped duo view |
| POST /duos/:id/accept | Accept as invitee |
| POST /duos/:id/decline | Decline as invitee |
| POST /duos/:id/cancel | Cancel as inviter |
| POST /duos/:id/dissolve | End active membership (legacy pending close also supported) |
| PATCH /duos/:id | Any of name, description, interests; active accepted member only |
| POST /duos/:id/select | Select only for authenticated caller |
| DELETE /duos/selection | Deselect and clear caller's window |
| PATCH /duos/:id/availability | Set/clear caller's own time/location consent |

Availability example (illustrative synthetic location, use a currently valid window):
```json
{"from":"2026-12-25T22:00:00Z","until":"2026-12-26T02:00:00Z","regionCode":"ATL","cellLat":338,"cellLng":-844}
```
Both timezone-qualified ISO timestamps required when setting; start must precede end, end must be future and no more than seven days out, duration <= seven days. Region codes are trimmed, case-normalized and restricted to 1–32 ASCII letters/digits/dash/underscore. Send an empty body `{}` to clear; no location fields may accompany clearing. Null values, fractional coordinates, one-sided pairs and unknown fields rejected. `availabilityReady` signals that the duo has compatible overlapping confirmed windows and both members satisfy non-time discovery policy; discovery itself additionally requires the windows to be in effect now. A member's `availabilityConfirmed` refers to a non-expired stored window for the selected duo (may be future).

### Location design (product decision)

No GPS acquisition, geocoding, exact coordinate storage or mapping service. Approximate optional cell center uses integer tenths of a degree (about 11 km north/south; longitude width varies by latitude); `cellLat` [-900,900], `cellLng` [-1800,1799]. Frontend should ask for an explicit manually selected approximate area and never send raw GPS. Matching uses great-circle **cell-center** distance, not actual physical distance; all pairwise distances within and across two duos must be within the smaller of each pair's radius preferences (profile radius 1–250 km). Different region labels may match in approximate mode. Candidate results never contain location cells, region, radius, distance or timestamps. They carry locationMode APPROXIMATE_RADIUS or REGION_ONLY.

For backward compatibility, all-region-only users may match within the same region. That mode is not distance/radius verified and must be labeled as such in frontend. Mixed region-only and approximate-cell mode fails closed. The frontend should disclose the two modes and the cell's coarse accuracy. Region labels and cells are user-supplied; they are not verified presence. The database-backed per-account limiter allows up to 20 location confirmations or discovery radius update attempts per fixed hour across instances (clearing availability and hiding a profile are not limited by it). Approximate yes/no eligibility can still reveal information through repeated queries, especially with multiple accounts; do not promise anonymity. Abuse monitoring, load and anti-inference review remain production gates.

## Data migration

`20261225050000_duo_availability`: terminal metadata, coarse cells, expiry indexes, validation of location/time pairing and deferred checks for valid active selection and availability belonging to the selected active duo. Legacy closed duos are backfilled as UNAVAILABLE; valid live selected legacy region windows normalized, stale/invalid/unselected/private/unverified ones cleared and obsolete aggregate location fields wiped so users reconfirm. No changes to the number of Prisma models. Existing membership and unordered-pair constraints retained.

## Verification
- PostgreSQL **16.16**: all seven migrations applied in isolated fresh test database. A separate populated six-migration upgrade smoke test used synthetic legacy active/closed duos, valid and private region windows, obsolete aggregate region, and invalid selection. It initially exposed deferred trigger events blocking ALTER TABLE; migration was corrected to flush the validated old constraints inside an explicit transaction. The repeated populated upgrade passed with expected normalization, cleanup, terminal backfill and invalid-selection repair.
- Final combined suite: **51/51 tests passed across seven suites** (15 new PostgreSQL/HTTP/concurrency tests plus four location unit tests; all 32 pre-M3 tests passed). No real users or provider messages were used.
- Tested reversed create, simultaneous accept, accept-versus-decline, select-versus-dissolve, role-restricted invitation actions, expiry before/after sweep, replacement invite, mutual availability, private projections, date/cell/DTO validation, radius across region labels and antimeridian, mixed-mode rejection, stale proposal invalidation, block/friend removal, match termination, direct database rejection, durable location rate limit and unthrottled withdrawal.
- Prisma generation, typecheck, ESLint, production build and git diff check: PASS. Production dependency audit: zero known vulnerabilities.
- Full Jest coverage: **80.09% statements, 73.69% branches, 93.24% lines, 66.49% functions** (M2: 75.98/64.66/91.14/57.62). Social folder 87.57% statements/86.63% branches/97.54% lines; location helper 100% statements/98.03% branches/100% lines. Phase 1 overall 85% statements/80% branches and 95% critical module statement coverage gates are not met.
- The prior M2 GitHub push workflow finished successfully. M3 remote workflow must be checked on the new commit; local passing checks do not imply deployment success.

**M3 decision:** GO for M4 development, conditional production-grade acceptance. Remaining gates include frontend consent/error/region-mode UX, provider checks carried from M2, scale/anti-inference and abuse testing, data retention/security review, wider coverage and operational verification. No deploy or main merge; Phase 1 remains NO-GO for production.
