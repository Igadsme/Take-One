# M7 — Mission Control

## Scheduling and consent

- Activities have a positive revision; scheduled MISSION acceptance must include the exact revision from the latest detail. For any rescheduled mode, accept requires the latest revision. Unscheduled initial invitations retain the prior API contract. A decline never requires a revision. MISSION invitees can see the schedule and venue before choosing to accept. Setup/Plot Twist continue using M6 privacy rules.
- All accepted participants and an active status are required for coordination. Only the organizer can reschedule, create/close polls, assign work to others or complete the activity. An accepted member can create a self-assigned task and complete only their own tasks. Any accepted member can cancel; a pending participant can decline. Relationships and blocking are checked on acceptance. A future schedule is limited to one year.
- Rescheduling increments revision, resets all other members' acceptance, resets task completion, closes existing polls and clears prior votes, cancels old reminder jobs, and queues generic reschedule notifications. No prior consent carries forward.
- Calendar export is accepted-member only for active, nonexpired scheduled activities. UTC DTSTART, stable UID, revision SEQUENCE, escaped text and UTF-8 line folding. An exported calendar file is static; a calendar client must refresh/reimport changes.
- Polls accept 2–8 distinct nonempty choices; one vote per participant, update allowed until organizer closes. Details show aggregate counts and caller's own choice, not individual vote mappings. Small groups can still infer aggregate votes. Up to 50 polls and 100 tasks per activity. Assignee completion timestamp is idempotent.
- Completed activities record completedAt. Old terminal activities keep unknown completion time rather than invented dates. Each accepted participant can save/edit a private debrief of up to 1,000 characters. Others never receive feedback text. Completion is organizer-attested, not verified real-world attendance.

## Reliable reminders

Once all participants accept a future MISSION, enqueue reminders for 24 hours and 1 hour before the scheduled time if those times are still in the future. Stable job key uses activity ID, revision and offset. PostgreSQL workers claim due jobs with leased SKIP LOCKED; notification creation has its own stable dedupe key per member. Each worker execution rechecks revision, active status, expiry, scheduled time, unanimous response, accounts and blocks. Stale or past reminders are suppressed (including after cancellation, block or reconsent). Push checks the current revision again before sending. In-app reminders are authoritative; actual device delivery depends on provider and device preferences.

API:
- POST /api/v1/activities/:id/respond {accept, revision?}
- PATCH /api/v1/activities/:id/schedule {scheduledAt, place?}
- POST /api/v1/activities/:id/polls/:pollId/close
- Existing poll, task, feedback, calendar paths remain.
- Detail returns revision, completedAt, ownFeedback, aggregate poll counts and ownChoice.
- GET /api/v1/progression/me returns completed counts and mode-specific achievements (see M8).

Migration 20261225090000_mission_control adds revision, completion timestamp and poll closure. Eligible already-active scheduled missions receive future reminder jobs on upgrade. Existing poll/task collaboration is retained, but new mutations require active consent. No production deployment or actual invitation/push was sent.
