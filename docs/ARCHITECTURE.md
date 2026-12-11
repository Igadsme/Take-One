# Architecture

TAKE ONE is planned as a modular monolith: NestJS modules own domain rules, Prisma owns relational persistence, PostgreSQL/PostGIS provides durable and geospatial data, Redis/BullMQ provide ephemeral coordination and jobs, and object storage holds private media. Domain transitions must be performed by services inside transactions; clients never set lifecycle states directly.

The current repository implements the foundation slice only. It intentionally does not claim the product is release-ready.
