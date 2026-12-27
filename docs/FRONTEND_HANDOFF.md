# Frontend integration (development only)
Base URL /api/v1. Authenticate with Authorization: Bearer <access token>. Refresh uses sessionId and refreshToken. On refresh replay, the session is revoked. Never expose individual votes to other users. User identity comes from the authenticated session, not the request body.

Development API browser: /docs and /docs-json; generated Swagger is preliminary, not a frozen contract.

- /auth/register, /auth/login, /auth/refresh, /auth/logout, /auth/logout-all
- /auth/verification/request, /auth/verification/confirm, /auth/password/request, /auth/password/reset, /auth/password/change, /auth/sessions
- /users/me, /profiles/me, /profiles/:username, /users/search/:query
- /friends, /friends/requests, /friends/:userId, /friends/requests/:id/accept, /friends/requests/:id/decline
- /duos, /duos/:id, /duos/:id/accept, /duos/:id/dissolve, /duos/:id/select, /duos/:id/availability, /duos/:id/discovery
- /proposals, /proposals/:id/vote, /proposals/:id/cancel
- /conversations, /conversations/:id/messages, /conversations/:id/read, /conversations/:id/archive
- /activities, /activities/:id, /activities/:id/respond, /activities/:id/status, /activities/:id/schedule, /activities/:id/calendar, /activities/:id/polls, /activities/:id/polls/:pollId/vote, /activities/:id/tasks, /activities/:id/tasks/:taskId/done, /activities/:id/feedback
- /progression/me, /notifications, /notifications/unread, /notifications/:id/read, /notifications/preferences, /notifications/devices
- /media, /media/:id, /profiles/me/photo, /profiles/:username/photo (multipart field file)
- /blocks, /blocks/:id, /reports, /account/deactivate, /account/export, /account
- /admin/reports, /admin/reports/:id/resolve (server-admin role only)

Socket.IO namespace /chat. Supply auth.token with current access token. Emit subscribe {conversationId}, send {conversationId,clientId,text,mediaId?}. Server emits message for authorized subscribed recipients. Reconnect with a fresh token and fetch HTTP history to recover missed events. Idempotent clientId must be reused when retrying the exact same message.

Availability uses from/until ISO timestamps and a coarse regionCode. Each member sets their own window. Both select the same active duo and verify email before discovery. Omission of both availability timestamps clears availability.

External webhooks and object storage require credentials; media endpoint returns service unavailable if not configured. Do not assume production functionality until provider tests pass.

M2 API update: see [M2 identity and safety](M2_IDENTITY_SAFETY.md). Account deactivate/delete now require password JSON body. Export has offset/limit and nextOffset. Add explicit reactivation, profile photo removal, content reports and admin review UI only for authorized roles. Verify/reset email requests queue work rather than sending synchronously.

M3 API update: see [M3 duo and availability](M3_DUO_AVAILABILITY.md) for the member-specific response, explicit decline/cancel, single-duo selection/deselection, seven-day expiration and privacy-preserving location modes. Region-only discovery is not radius verified; opt into approximate integer cells for radius-aware discovery. Do not send exact GPS. No partner location/window is returned. Refresh state after 409 or on invitations expiring; send `{}` to revoke personal availability.

M4 API update: see [M4 discovery and matching](M4_DISCOVERY_MATCHING.md). Discovery uses opaque signed rank cursors (restart older UUID cursor sessions), ordered scores 0–100 and explanations from shared public duo interests. Proposal details and match history are member-only; never expose others’ ballots, response order/count, or private availability. All four must vote positively; the initiator does not auto-vote. The API returns an active conversation ID only while the match is open. Add cancel/unmatch, generic close/expiry and temporary 429 flows.

M5 API update: see [communication](M5_COMMUNICATION.md) for sequence-based sync, explicit receipts, archive/unarchive, typing and deletion events. Subscribe then synchronize on reconnect, persist contiguous sync cursor, deduplicate by ID/sequence, apply tombstones and replace receipt state from sync. Live events are best-effort, not authoritative.

M6 API update: see [social modes](M6_SOCIAL_MODES.md) for explicit mode roles, independent consent, Setup/Plot Twist reveal rules and dedicated Emergency duo discovery/create endpoints. Do not send arbitrary Emergency participant lists or show a private venue before all participants consent. Live pre-M6 specialized invitations are cancelled by the migration; present reinvitation rather than automatically restoring consent.

M7: see [Mission Control](M7_MISSION_CONTROL.md). Send the current revision when accepting scheduled missions or any rescheduled invitation. Present schedule/venue to the mission invitee before consent. Use aggregate poll counts/ownChoice rather than individual vote rows. Refresh after reconsent, close, expiry or 409; display ownFeedback only. Mission reminders are server-scheduled.

M8: see [progression and operations](M8_PROGRESSION_OPERATIONS.md). Private memories are own-account only, use PUT by completed activity and DELETE by memory ID. Progression counts by mode and deterministic badges; no global leaderboard. Admin metrics/job recovery/audit routes require an active admin. Notification page cursor belongs to caller; read-all updates only own rows.

M9: see [release hardening](M9_RELEASE_HARDENING.md). Generate the complete HTTP route inventory and request metadata with `npm run openapi:generate`; validated JSON is available as CI artifact. Response extraction is best-effort for dynamic data, Socket.IO is described separately. Do not rely on developer docs routes in production.
