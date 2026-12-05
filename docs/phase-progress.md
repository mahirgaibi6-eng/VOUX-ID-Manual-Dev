# VOUX ID phase progress

## Phase 1 — Project structure and essential dependencies

**Status: Complete.**

- Created a new project at `~/VOUX-ID-Manual-Dev/`; the destination did not exist beforehand. The existing `VOUX-ID-Development-2026-11-16` folder was not modified.
- Added client, server, shared, migration, documentation, and script directories, plus package manifests and lockfile.
- No Argon2 or password-hashing package was installed.
- Verified Node 24 provides `node:sqlite`.
- The original Advanced Manual HTML was left untouched.

## Phase 2 — Frontend implementation

**Status: Complete as a frontend preview.**

- Added a responsive, mobile-first black and gold interface with reusable buttons, badges, panels, metrics, avatars, status, loading, empty, and error components.
- Added overview, demo sign-in/registration/recovery, Security Center, employee management, guest-link management, apps directory, devices and sessions, activity log, and account settings screens.
- All interactions and data are mock-only. No authentication or security action works. No server was exposed over Wi-Fi.

## Phase 2.1 — Controlled compatibility test

**Status: Build and TypeScript compatibility verified on the current Termux device.**

- Before changing dependencies, backed up project config, package files, README, index, and prior progress report to `backups/phase-2.1-compat-20261118T143231Z/`.
- Installed only the approved Vite `8.3.8` and TypeScript `5.9.3` versions as exact dev dependencies, with required transitive dependencies. React, React DOM, and frontend source files were preserved.
- Actual resolved native versions: Rolldown `1.2.19`, `@rolldown/binding-android-arm64` `1.2.19`, Lightning CSS `1.33.0`, and `lightningcss-android-arm64` `1.33.0`.
- Rolldown Android ARM64 passed an in-memory virtual-module bundle smoke check. Lightning CSS Android ARM64 passed a CSS transform smoke check.
- `npx tsc --noEmit` passed with TypeScript `5.9.3`.
- `npm run build` passed with Vite `8.3.8`: 20 modules transformed; generated `dist/index.html`, a 42.98 kB CSS asset, and a 275.15 kB JS asset.
- Vite remains hard-pinned to `127.0.0.1`; no server was started.

### Security and preservation

- `npm audit` still reports four high severity package findings (one advisory across four package entries): `picomatch@4.0.7`, `fdir@6.5.0`, `tinyglobby@0.2.17`, and `vite@8.3.8`. The issue is GHSA-fc5q-39xc-vjpf, ReDoS in single-branch repeated extglobs. No audit fix command was run; no patched picomatch version is currently available from the configured registry.
- `npm audit --omit=dev` reports zero vulnerabilities.
- Final free storage was about 2.2 GB, above the 1.5 GB minimum.
- The Advanced Manual HTML checksum remains `1461552fd108f3535d7231b0ae3af29f32b5a6bc846532ed94fbe61251f01dd7`.
- The old project folder and Blink project were not modified.
- Backend authentication, authorization, and sessions have not been implemented.


## Phase 3 — Backend foundation

**Status: Complete for the approved foundation scope. Authentication and account features remain unimplemented.**

- Created an Express app with `GET /api/health`, JSON request parsing limited to 16 KB, safe response headers, JSON 404 handling, and centralized generic error responses. The runnable API entry point explicitly binds to `127.0.0.1`.
- Added persistent built-in `node:sqlite` storage at `var/voux-id.sqlite` by default, configurable with `DATABASE_PATH`. Initialization enables and verifies foreign keys, applies sorted numbered migrations transactionally, tracks applied migration names, and sets database/directory permissions to `0600`/`0700` where supported.
- Added only an application metadata table; no user accounts or credentials are created. SQL statements for values are parameterized.
- Added the initial database migration, migration CLI, TypeScript config, and built-in Node test suite. No packages were installed.
- `npm run db:migrate` initialized the persistent database successfully. Tests passed for database create/migrate/reopen/idempotence, health response and headers, malformed JSON, invalid JSON shape, oversized body, and unknown route (3 tests, 0 failures).
- `npm run typecheck` passed for frontend and backend. `npm run build` passed with Vite 8.3.8 (20 modules transformed).
- `npm audit` still reports four high severity dependency entries caused by the existing picomatch advisory GHSA-fc5q-39xc-vjpf, affecting picomatch, fdir, tinyglobby, and Vite. No remediation was attempted. Treat Vite as local development tooling only; do not expose it to Wi-Fi.
- `npm audit --omit=dev` reported zero vulnerabilities at Phase 3. The timestamped Phase 3 backup is `backups/phase-3-foundation-20261118T144735Z/`. No dependencies were installed, and existing frontend sources were not edited.
- Phase 3 does not implement authentication, password hashing, session management, MFA, email, roles, authorization, guest links, or a complete audit log.


## Phase 4 — Secure authentication

**Status: Complete for real registration, Argon2id password hashing, login, server-managed sessions, and logout. Email verification, recovery, MFA, roles, and other account security features remain unimplemented.**

- Added additive migration `002_authentication.sql` for users, sessions, and authentication attempts. Existing app metadata and the migration ledger were preserved; the database began with zero users and no metadata rows. The migration was applied successfully and can be rerun idempotently.
- Registration normalizes and uniquely constrains email addresses, validates display names and 15–128-character passwords, and stores only Argon2id hashes. Hash parameters are Argon2id version 19, m=19456 KiB, t=2, p=1, matching the OWASP Password Storage Cheat Sheet minimum recommendation.
- Login verifies the stored Argon2id hash and uses a process-generated dummy hash for unknown emails. Login failure responses are generic. Five failures per normalized email or 40 per source address within 15 minutes trigger a database-backed temporary block. Attempt identifiers are SHA-256 hashes and old attempt rows are pruned after 30 days.
- Sessions use 32-byte cryptographically random tokens. Only SHA-256 token hashes are persisted. Successful login revokes a presented prior session and issues a new token. Sessions expire after seven days; logout revokes the current session. The cookie is HttpOnly, SameSite=Strict, path-root, and Secure only on actual HTTPS requests. Forwarded proxy headers are not trusted.
- State-changing auth routes require an exact allowed Origin. Defaults cover the local Vite origins; `WEB_ORIGINS` can configure exact origins. Vite remains bound to `127.0.0.1` and proxies `/api` to the loopback API.
- Connected the existing sign-in and registration UI to the API; it displays real API errors, registration success, and the user returned by `/api/auth/me`. Logout calls the API. No password or session token is stored in localStorage. Recovery is explicitly unavailable, and no email or MFA action is claimed. Other dashboard/security/workspace data is still sample content.
- Authentication end-to-end test passed: registration, normalized email, duplicate rejection, invalid input, generic bad/unknown login failures, successful login, cookie protections, token hash storage and rotation, session expiry, logout and post-logout denial, brute-force lockout, migration, and database reopening. All server tests passed (4 tests, 0 failures).
- `npm run typecheck` passed for frontend and backend. `npm run build` passed with Vite 8.3.8 (21 modules transformed). `npm run db:migrate` passed on the project database.
- Full audit still reports four high severity entries from picomatch advisory GHSA-fc5q-39xc-vjpf. No audit fix or dependency changes beyond the previously approved Argon2id install were made in this phase.
- Timestamped Phase 4 backup: `backups/phase-4-auth-20261118T151551Z/`; it includes all pre-change files, the database, and the prior production build.
- Authentication tests use temporary isolated SQLite files and loopback ephemeral ports. No long-running server was started or exposed.
