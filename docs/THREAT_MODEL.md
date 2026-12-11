# Threat model

Assets include credentials, sessions, private consent decisions, social graph data, coarse location, media, safety reports, and moderation evidence. Trust boundaries are the mobile client, API, database, job workers, Redis, and external providers.

Initial mitigations include Argon2id, hashed refresh tokens, session revocation, DTO whitelisting, age enforcement, Helmet, generic authentication failures, and a PostgreSQL model with foreign keys. Residual risks include unfinished authorization policy enforcement, missing rate limits, missing provider adapters, and unimplemented WebSocket/media controls; these block a production security claim.
