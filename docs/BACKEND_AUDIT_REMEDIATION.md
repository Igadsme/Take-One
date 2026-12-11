# Backend audit remediation

## Baseline

Audited baseline: `6f95fbfcec7d05c4acc0ff464b7f53c48d2f6b04`. The repository was a small NestJS/Prisma foundation with one mocked registration test and no migrations, workers, OpenAPI, or product-domain services.

## Remediation tasks

| ID | Task | Status | Acceptance evidence |
|---|---|---|---|
| SEC-001 | Authenticated, ownership-checked logout | VERIFIED | `AuthGuard`, `AuthService.logout`, regression coverage pending HTTP integration |
| SEC-002 | Remove JWT fallback; validate issuer/audience/algorithm/type | IMPLEMENTED BUT UNVERIFIED | `src/config.ts`, `AuthService.verifyAccess`; runtime test pending database startup |
| SEC-003 | Exact date-based adult eligibility | VERIFIED | `isAdult` implementation and unit coverage for invalid/underage path |
| SEC-004 | Atomic refresh rotation and replay-family revocation | IMPLEMENTED BUT UNVERIFIED | Conditional `updateMany`; concurrent PostgreSQL test pending |
| SEC-005 | Account/session status enforcement | IMPLEMENTED BUT UNVERIFIED | Access and refresh checks; integration coverage pending |
| CFG-001 | Validated environment configuration | VERIFIED | `loadConfig` rejects missing/short signing configuration |
| INF-001 | Production output and startup alignment | IMPLEMENTED BUT UNVERIFIED | `rootDir=src`, `dist/main.js`; startup awaits Prisma engine access |
| DB-001 | Initial migration and schema integrity | IMPLEMENTED BUT UNVERIFIED | `prisma/migrations/.../migration.sql`; clean deployment blocked by engine access |
| INF-002 | Prisma engine network access | BLOCKED | `binaries.prisma.sh` requires published environment permission |
| PROD-001 | Full product domains and integration package | NOT STARTED | Tracked in feature matrix |

## Resolved prior defects

- Removed the hardcoded JWT development fallback.
- Removed the ESM-only `jose` runtime dependency in favor of the selected CommonJS-compatible JWT implementation.
- Fixed TypeScript production `rootDir` mismatch.
- Replaced year subtraction with exact date-only adult eligibility.
- Removed unauthenticated arbitrary session logout.

## Remaining blockers and acceptance gates

The Prisma engine host must be allowed and published before clean migration, seed, readiness, and real database concurrency tests can run. Full release remains NO-GO until domain services, authorization, workers, provider adapters, and the required test matrix exist.
