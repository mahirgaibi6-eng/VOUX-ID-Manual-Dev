# VOUX ID

VOUX ID is a mobile-first identity project under active development. It now has real local registration, Argon2id password hashing, login, and server-managed sessions. Several workspace screens still use sample data; this is not a production-ready identity service.

## Current implementation

Open the [color-coded requirements audit](http://127.0.0.1:5173/requirements-audit.html) while the local dev server is running for the feature-by-feature status.

- Real registration and login through the Express API.
- Argon2id password hashes with 19 MiB memory, two iterations, one lane, and version 19.
- Signed access and refresh JWTs in HttpOnly cookies, backed by revocable SQLite session records. Refresh-token digests are stored for rotation and replay detection.
- HttpOnly, SameSite=Strict cookies, server-side seven-day maximum expiry, a 30-minute inactivity timeout, login token rotation, and logout revocation.
- Database-backed limits of five failed attempts per normalized email and 40 per source address in a rolling 15-minute window.
- Registration/login/logout require an allowed Origin. The API does not trust forwarded proxy headers.
- Devices & sessions shows active sessions with browser-reported device labels, single-session revocation, single-device mode, and account-wide sign-out.
- Verified email changes and two-step verification are available when configured. Password recovery uses Resend when configured.

## Requirements and local setup

- Node.js 24 or newer; Android ARM64 Termux is the current development target.
- Dependencies are pinned in `package-lock.json`.

Run the following in Termux:

1. `npm run db:migrate` creates or migrates `var/voux-id.sqlite`. Migrations are numbered under `server/migrations/`; back up the database before future schema changes.
2. `npm run dev` starts the API at `127.0.0.1:3000` and Vite at `127.0.0.1:5173`. Keep this Termux session running while using the app.
3. Open http://127.0.0.1:5173/ on this device. Open http://127.0.0.1:5173/android-workspace to go directly to the Android app launchers. Use a password of 4–128 characters for registration. Use fictional test details during development.

Android Workspace opens the F-Droid download page for missing Termux and UserLAnd installs. Complete installation in Android and return to the workspace. The card switches to Open when Android reports a launcher. If you have a trusted HTTPS download link for ExaGear Gold with package ID `com.EXAGEAR.Windowsemulator_app`, set `VITE_EXAGEAR_GOLD_DOWNLOAD_URL` in `.env.local` and restart `npm run dev`.

Other useful commands: `npm run typecheck`, `npm run test:server`, and `npm run build`.

The API also exposes `GET /api/health`. `DATABASE_PATH` can select a different local SQLite path. `WEB_ORIGINS` may contain a comma-separated list of exact allowed web origins; invalid values are ignored, and an empty valid list denies state-changing authentication requests.

## Account security

**Settings → Change password** requires the current password and a new one of 15–128 characters. All existing sessions and outstanding reset links are revoked after a successful change.

**Security Center** shows the latest 20 password sign-in attempts within 30 days and a protection score calculated from five account checks. The view refreshes every 30 seconds while visible and saves the latest viewed score for each UTC day. The history starts with the first visit.

Security alerts appear in-app when the server detects a new browser, an unfamiliar network, a successful sign-in after three recent failures, or a sign-in block. Open workspace tabs receive new alerts through server-sent events. The dashboard shows events from the last 30 days.

Sign-in history and session details display a masked IP network prefix from the direct connection. Forwarded IP headers are ignored, so this local setup may show loopback for all sign-ins through Vite. Browser recognition uses a 90-day cookie for recognizing returning sign-ins. Clearing the cookie or changing the password resets recognition.

**Settings → Login hours** can restrict new sign-ins to a daily range in UTC, including an overnight range. Active sessions are unaffected. Sensitive owner actions require password verification within five minutes of sign-in or confirmation.

**Settings → Backup recovery codes** shows eight one-time codes at generation. Save them privately. To recover, choose **Forgot password? → Use a backup code**. Successful redemption replaces the password and revokes existing sessions and reset links. Changing a password in Settings or using an email reset also invalidates previously generated backup codes.

**Settings → Delete account** removes the current account and its linked records from the live database after a recent password check and typed confirmation. An anonymous deletion event is retained. The account owner can review up to 90 days of recorded security, session and guest events in **Activity log**. The audit starts with migration 014.

## Transactional email and two-step verification

Export these server-side settings before starting `npm run dev` or the production API. Restart the API after configuration changes.

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | A Resend sending key |
| `TRANSACTIONAL_EMAIL_FROM` | An allowed sender on the Resend account |
| `TRANSACTIONAL_EMAIL_ORIGIN` | Exact origin for email links, such as `http://127.0.0.1:5173` during local development |
| `MFA_ENCRYPTION_KEY` | Stable unpadded base64url encoding of exactly 32 random bytes for authenticator secrets |

The previous `PASSWORD_RESET_FROM` and `PASSWORD_RESET_ORIGIN` settings are supported as fallbacks. A loopback link opens on the device running VOUX ID. Tests mock the Resend provider. Audit records track provider acceptance or failure, while inbox delivery requires live configuration and verification.

**Forgot password?** sends a single-use link with a 15-minute expiry. Redemption verifies control of the mailbox and revokes old sessions and outstanding reset links. Verified addresses can request a one-time 10-minute magic link when MFA is off.

**Settings → Two-step verification** offers email OTP and TOTP. Setup requires a verification code, TOTP secrets are encrypted at rest, and disabling MFA requires the current second factor. MFA-enabled accounts use password and code for sign-in.

**Settings → Change sign-in email** sends a verification link to the new address. Confirmation revokes old sessions and invalidates outstanding reset links. MFA must be disabled using the current second factor before changing the email. Verified addresses receive rate-limited sign-in, guest-access and lockout emails.

## Additional account and network protections

- **Cloudflare Turnstile** is optional. Export `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAME` together before starting the API and frontend. The server verifies the returned action and hostname and rejects reuse. Tests mock the provider.
- **IP intelligence** uses an offline JSON array supplied by the operator through `NETWORK_INTEL_PATH`. Each entry contains an IPv4 or IPv6 `cidr`, an uppercase two-letter `country`, an optional `city`, and a network `type` of `direct`, `vpn`, `proxy`, `tor` or `hosting`. The longest matching range wins. Source data should come from a licensed, maintained provider. With `BLOCKED_COUNTRIES` set to a comma-separated denylist, new sign-ins and refresh from blocked or unmapped ranges are denied. The API uses the direct connection and ignores forwarded headers. Local Vite traffic normally appears as loopback.
- **Device fingerprinting** hashes the browser cookie with coarse User-Agent information. Set `DEVICE_SESSION_BINDING=1` to require the same fingerprint for owner requests and refresh. Existing unbound sessions need a fresh sign-in after enabling it.
- **Data encryption** uses `DATA_ENCRYPTION_KEY`, a stable unpadded base64url encoding of exactly 32 random bytes. With the key set, startup encrypts existing account emails, display names, pending email changes and guest notes in the live database. Keep the key separate from database backups. Older backups created before encryption can still contain plaintext.
- **Settings → Backup recovery question** adds an optional private answer to recovery with an existing backup code. Use an answer that someone cannot guess from public information.

## Session and transport limits

Local development uses HTTP on loopback. Its cookies carry HttpOnly and SameSite=Strict. HTTPS connections also receive Secure cookies.

New sign-ins use a five-minute access JWT and a rotating refresh JWT. Refresh never extends the idle deadline or absolute session lifetime. Older opaque sessions remain usable until their normal expiry. Set a stable `SESSION_SECRET` to keep JWT sessions across API restarts. For local runs without this setting, the API generates a temporary signing key for each process. Production requires a stable configured key of at least 32 random bytes encoded as unpadded base64url. The following command generates one.

```sh
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
```


To run the HTTPS production build, run `npm run build`, then start `npm start` with `NODE_ENV=production`. Set `TLS_KEY_PATH` and `TLS_CERT_PATH` to the certificate’s PEM key and certificate chain, and set `WEB_ORIGINS` to the exact HTTPS origin, including the port when applicable. Set stable, independently generated `SESSION_SECRET`, `DATA_ENCRYPTION_KEY` and `MFA_ENCRYPTION_KEY` values. Production registration and email password resets require 15–128 characters. Existing passwords can still be used to sign in. The HTTPS listener serves both the built frontend and the API. It sends HSTS and restricts scripts to same-origin files. The listener defaults to loopback. Use a certificate trusted by your clients for an actual deployment.

The API has persistent per-source minute limits. Registration allows eight requests per source per minute. Sign-in, recovery and guest routes have separate limits in addition to the general API ceiling. The server ignores forwarded IP and protocol headers.

**Settings → Freeze account** verifies the current password and disables sign-in for 24 hours. It revokes owner sessions, outstanding reset links and active VOUX guest links. You can sign in again after the freeze expires and create fresh links.

## Data and portability

The SQLite file is local development data and is excluded from source archives. `node_modules`, local `.env` files, SQLite files, build output, and backups should not be included in a portable source archive. To recreate dependencies on a compatible Android ARM64 Termux device, copy the source and lockfile, then run `npm install` and `npm run db:migrate`. Cross-device transfer and testing instructions remain planned work; do not use Wi-Fi exposure to test this loopback-only API.

## Security audit

The current full `npm audit` reports four high-severity dependency entries associated with the existing picomatch advisory GHSA-fc5q-39xc-vjpf in the development toolchain. No audit fix was run. Keep Vite local-only. Production dependencies can be checked separately with `npm audit --omit=dev`.

## Guest sharing foundation

The guest access screen now uses the API rather than mock link data. Signed-in owners can create links with a 1–168 hour expiry, optionally make them one-time-use, list their links, and revoke them. Link secrets are generated with a cryptographic random source; only SHA-256 token hashes are persisted. Profile links let owners choose the display name and/or member-since date. View-only links never permit edits. Workspace editors can edit a note on that share while the owner’s Profile Lock is off. All owner profile fields are read-only for guests. Team member YouTube guest links can point to a public channel URL and open that channel for public, read-only browsing. VOUX does not connect to Google or YouTube accounts, so private Studio data, drafts, analytics, login credentials, editing, and publishing are not shared. Link creation returns the secret once, so copy it when it is created. Guest-link access events are recorded in the local database.

Visitors explicitly open a link to start a browser session. One-time links can be claimed only once. First-browser links allow only the browser profile that claimed them to resume the active session. Clearing its cookies or allowing it to idle for 15 minutes ends access to a claimed link. Reusable links without the browser restriction can be reopened until their absolute expiry. The owner can revoke any link, including a claimed one. Public app destinations open from the share page and remain public outside VOUX ID.

This is a development foundation, not a production-ready identity platform. Existing accounts can link a phone through Twilio Verify or link a Google or Facebook account in Settings once the corresponding provider is configured. Sign-in with a linked method is available while two-step verification is off. Export the provider settings listed in `.env.example` before starting the server. Phone enrollment also requires a stable `DATA_ENCRYPTION_KEY` to protect stored phone numbers. Facebook Login requires a Meta app, an explicitly configured Graph API version and the exact HTTPS callback `/api/auth/social/facebook/callback`. Live provider verification, user profile editing and public deployment are pending. The team, app directory and overview still include sample data. The default backend is local SQLite. MongoDB cutover is available for an isolated deployment. External monitoring and an independent security review are pending. Set `OPERATIONS_TOKEN` to enable the bearer-protected `GET /api/ops/metrics` readiness and response metrics endpoint. Do not expose the loopback-only server to a network.

### SQLite snapshot staging for MongoDB

Run `npm run db:mongo-stage -- --dry-run` to inventory a read-only SQLite snapshot using `DATABASE_PATH`. The dry run prints migration names and table counts without connecting to MongoDB.

To copy the snapshot, export `MONGODB_URI` for a restricted staging deployment and run `npm run db:mongo-stage`. Use a destination approved to hold account data. The command includes credential hashes, encrypted fields, and session records in the copy. It creates a uniquely named staging database and leaves SQLite untouched. The staging manifest reaches `verified` once all destination rows and table counts match the source snapshot. An interrupted copy remains incomplete and a retry creates a fresh staging database.

The staging collections preserve source rows for inspection. Use the separate cutover command below to create an application database.

### MongoDB-backed API rate limits

Set `MONGODB_URI` and `MONGODB_RATE_LIMIT_DATABASE` to use MongoDB for shared API request budgets. The server creates an expiring `api_rate_windows` collection and refuses startup if the configured store is unavailable. Requests receive HTTP 503 if the store fails after startup. Leave `MONGODB_RATE_LIMIT_DATABASE` unset to use the default SQLite counters. The configured MongoDB database must be writable by the app and should be separate from snapshot staging databases.

To test the rate limiter against a live MongoDB instance, set `MONGODB_TEST_URI` and `MONGODB_TEST_DATABASE` for an isolated test database and run `node --test server/tests/mongo-rate-limit.test.ts`. The test uses synthetic counters with automatic expiry and checks the shared request budget across two independent connections.

### MongoDB account, session and guest-link cutover

The app uses SQLite by default. MongoDB mode requires a writable replica set or sharded cluster and a dedicated application database. All application rows are durable in MongoDB in this mode, including refresh tokens, guest sessions, audit events and account controls. The server uses an in-memory SQLite query layer to reuse the existing constraints, triggers and route transaction logic. It reconstructs that state from MongoDB at startup. Each write transaction commits the affected documents and its integrity manifest to MongoDB before the response can proceed. Expiry is checked by the same route predicates as SQLite.

Use one app process per MongoDB application database. The process takes an exclusive writer marker until a graceful shutdown. This mode keeps a full in-memory copy and waits synchronously for durable writes, so size the deployment and measure latency before using it for traffic. After an unclean shutdown, start the application only after a database administrator has confirmed the previous writer has stopped and cleared the `owner` field on the `database` document in `voux_database_control`. Never clear that field while a writer or a commit may still be active. Keep other clients from writing to application collections.

For rehearsal, use a fixture SQLite database. For a planned cutover, stop SQLite writers and take a consistent backup. Supply the backup or fixture path in `DATABASE_PATH` and use the current schema. To upgrade a legacy snapshot, run `npm run db:migrate` against a separate copy first. Keep the original credentials and stable session, account-encryption and MFA keys for the new process. Supply the connection string through your secure environment, then run:

```sh
export DATABASE_PATH=/path/to/verified-copy.sqlite
export MONGODB_DATABASE=voux_id_cutover
npm run db:mongo-cutover -- --dry-run
npm run db:mongo-cutover
npm run db:mongo-cutover -- --verify
DATABASE_BACKEND=mongodb npm run dev
```

The dry run verifies integrity, references and a round trip without connecting to MongoDB. The import keeps SQLite read-only, verifies all copied rows and their counts, and commits all target data atomically. Re-running the same import before app writes verifies the existing data. A different snapshot, a running writer or a changed destination is reported as a conflict. A failed import can leave empty collections and indexes, which the same command reuses. A transaction that cannot fit within MongoDB's transaction limits fails without committing the import. A post-cutover MongoDB write is absent from the original SQLite snapshot, so use a separate recovery plan before changing the backend again.

For local startup, set `DATABASE_BACKEND=mongodb`, `MONGODB_DATABASE` to the initialized test database name, and `MONGODB_URI` to its authenticated driver connection string in the ignored `.env.local` at the repository root. `npm run dev` loads `.env` followed by `.env.local` for the API. Exported shell variables override both files. The API startup line identifies the selected backend. For `npm start` and the migration and verification commands, export the settings in the shell or provide them through the deployment environment.

For Atlas, add the device network's current public egress IP under **Security → Database & Network Access → IP Access List**. Under **Security → Database & Network Access → Database Users**, configure a database user with read/write access to the dedicated database. Use **Connect → Drivers** for the URI template and keep its completed value in your private environment. A cluster connection alone does not initialize the app database. Startup also requires a verified cutover manifest in that database.

For persistent test coverage, set `MONGODB_TEST_URI` to a replica set where the test can create and drop its own randomly named fixture database. Run `node --test server/tests/mongo-cutover.test.ts`. That suite exercises migration retry, a conflicting import, migrated login, refresh and logout, one-time guest claims, expiry, revocation and reopening the database.
