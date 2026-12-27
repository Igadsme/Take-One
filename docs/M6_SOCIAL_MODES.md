# M6 — Consent-driven social modes

All four modes use authenticated activity membership, independent acceptance by each invited person, generic invites, serializable writes, expiration, decline/cancel and an organizer-only completion transition. All members must accept before any mode becomes active. Any accepted member may cancel, and any pending participant may decline. Account status/block checks apply throughout. MISSION remains on the existing coordination path for M7.

## Chosen product rules

| Mode | Roles and flow |
| --- | --- |
| WINGMAN | Organizer/requester + required accepted-friend wingman (first invitee), optional guest (second invitee). Organizer must be connected to each. Two or three participants. |
| SETUP | Exactly one organizer and two guests, independently invited. Organizer must be connected to both. Pending or cancelled guest projections hide the other guest, custom title, venue, and coordination data until all accept. The organizer knows whom they invited. |
| EMERGENCY_TWO_MAN | Organizer + their selected available duo partner + two members of another independently selected available duo. Fixed one-hour social request, not an emergency response service. Four distinct participants, three explicit invitation acceptances after organizer creation. No automatic matching, exact location disclosure or private availability disclosure. |
| PLOT_TWIST | Organizer and one to three invitees consent to a server-selected suggestion from a bounded public-activity pool; the suggestion is not revealed until all accept. Client title/location is ignored; no unsafe or punitive consequence for declining. |

For nonemergency invitations, the organizer's relationship to invitees must be an accepted friendship or currently active match. The server rechecks relationships on acceptance, and the required wingman must remain a friend. Pending specialized modes cannot create polls/tasks. Scheduled Wingman and Setup can be rescheduled only by the organizer, resetting every invitee's consent. Plot Twist and Emergency cannot be rescheduled.

## Endpoints

- POST /api/v1/activities: {mode,title,invitees,scheduledAt?,place?}. For Wingman invitees are ordered [wingman, optional guest]; Setup uses exactly two; Plot Twist uses one to three. Duplicate and self invitations are rejected. MISSION retains its generic flow.
- GET /api/v1/duos/:id/emergency-discovery?after=<UUID> returns eligible duo IDs/names in stable UUID order, 20 per page, no precise location, radius, personal profile or window. Eligibility is the same shared M4 SQL check: active accounts, verified email, mutually accepted friendship/duo, individually selected duo, active availability, compatible coarse location, discovery privacy, no blocks, four distinct users.
- POST /api/v1/activities/emergency: {sourceDuoId,targetDuoId}. The server derives all four participants; arbitrary client-supplied participant lists are rejected. Canonical unordered pair, live-pair uniqueness, one-hour pair cooldown and account-level request limits prevent duplicate/flooded requests. Selection, location, availability and privacy changes invalidate pending invitations; duo dissolution and block/deactivation cancel live affected activities. Natural window expiration is rechecked on response and by operations sweeps.
- GET /api/v1/activities and /activities/:id return ownRole, ownResponse, mode, status, member role projections and authorized details. Pending/emergency roles are not ballots. GET detail and coordination remain member-only.
- POST /activities/:id/respond {accept:boolean}; PATCH /activities/:id/status {status:"CANCELLED"|"COMPLETED"}. Refresh detail after responses; never infer consent from notification delivery. The organizer may not complete a pending or expired activity.

Migration 20261225080000_social_modes adds durable role and pair fields, indexes, and live-pair uniqueness. It cancels open pre-M6 specialized-mode activities because their original consent did not capture the new roles; existing MISSION records and terminal history are retained. This policy is intentionally conservative; communicate the need to reinvite users in a staged rollout.

Remaining gates: frontend review of role choices and invitation UX, privacy and abuse red-team across modes, real-world load, provider operations and M7 mission-specific semantics. No production deployment.
