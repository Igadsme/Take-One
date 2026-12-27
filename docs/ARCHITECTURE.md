# Architecture

NestJS modular monolith with PostgreSQL as authoritative data store. Services: auth/account, social, safety, matching, communication, activities, media, operations. HTTP authentication checks JWT and durable active session. Socket.IO revalidates identity and conversation access. Optional Redis adapter broadcasts across instances.

Policy helpers run multi-record state transitions in serializable transactions with bounded conflict retries. Database migrations include unordered friendship/active duo/live proposal unique indexes and deferred duo membership trigger. Durable jobs are claimed using SELECT FOR UPDATE SKIP LOCKED, leased, retried, and marked DEAD after failures. Notifications originate in transaction; configured push jobs deliver provider webhooks.

Storage: S3-compatible private bucket, opaque object keys, authenticated short-lived signed downloads. Production container does not run migrations on startup. Explicit deploy uses CLI from a separate release job.

Assumptions/limitations in PHASE_1_FINAL_REPORT.md.
