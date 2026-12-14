# Changelog

All notable changes to ComeUp are recorded here. The project follows
[Semantic Versioning](https://semver.org); the current version lives in the root
`VERSION` file (see `docs/RELEASING.md`).

## [1.2.0] — 2026-12-14

Follow-up release to 1.1.0: session security, App Store subscription lifecycle,
dependency majors and a clean lint. No destructive migrations: two optional user
fields are added (`passwordChangedAt`, `subscriptionLastEventAt`); existing users,
programs, sessions and tokens keep working.

### Added
- **App Store Server Notifications V2 webhook** at
  `POST /api/v1/billing/apple/notifications` (was a stub). Renewals, expiry, grace
  period, billing retry, refunds and revocations now update the user's Premium status
  without the app being opened. Notifications are matched by
  `originalTransactionId`, and out-of-order (older) notifications are ignored.
  If a billing grace period is running, Premium is kept until it ends, even when other
  notifications arrive or the app re-verifies the purchase. A subscription linked to
  more than one ComeUp account (e.g. restored on a second account) updates all of them.
  To activate it, set this URL as the Production and Sandbox server notification URL
  (Version 2) in App Store Connect:
  `https://gym.najahai.com/api/v1/billing/apple/notifications`.
- `/billing/status` reports the webhook path.
- Integration tests for password-reset session revocation, the notifications webhook
  (incl. grace period, shared subscriptions, verify/notification ordering) and partial
  program updates (12 integration tests in total).

### Security
- **Signed Apple payloads are now really verified.** The previous JWS check accepted
  any self-signed certificate chain, so a forged "purchase" could have been accepted
  where the App Store Server API was not configured. It also failed on every genuine
  Apple token (`createPublicKey` was called on a key object). The chain is now
  verified up to a pinned Apple Root CA G3 (SHA-256 fingerprint), including Apple's
  certificate marker OIDs, validity at the time Apple signed the payload, and ES256.
- **Password reset signs out every existing session.** Tokens issued before the
  password change are rejected (401). Deleted accounts' tokens are rejected too
  (was 404 on some routes).
- `zod` 3 → 4 (fixes the high-severity memory advisory noted in 1.1.0).
- `vite` 5 → 7 and `@vitejs/plugin-react` 5 (fixes the dev-server `esbuild`
  advisories noted in 1.1.0).

### Fixed
- With zod 4, defaults inside partial schemas would have reset fields that a client
  did not send (e.g. editing a program's name could have wiped its schedule). Partial
  updates now only write the fields present in the request; covered by an integration
  test.
- Nutrition photo archive / weigh-in log: a slow reload for a previously selected day
  can no longer leave the panel stuck on its loader.

### Changed
- ESLint is clean: the 22 `react-hooks/set-state-in-effect` warnings were fixed in
  the components (derived state instead of effect-driven state) and the rule is an
  error again.
- Context/hook modules split from their provider components
  (`hooks/RouterProvider.tsx`, `hooks/ThemeProvider.tsx`, `i18n/useLocale.ts`,
  `store/appContext.ts`) so React Fast Refresh works reliably in development. No
  behaviour change.

### Known issues (not fixed in this release)
- Two program activations landing at the same instant can still leave two active
  programs; a hard guarantee needs a transaction or a partial unique index (migration).
- `glob` / `minimatch` moderate advisories remain in UI **dev-only** tooling
  (`@capacitor/cli`, ESLint); they do not ship in the app bundle.
- The App Store notifications webhook only takes effect after the URL is set in
  App Store Connect (see above).

## [1.1.0] — 2026-12-14

First audited release. Focus: correctness, security and a verifiable release
version. No data migrations; all changes are backward compatible with existing
users, programs, sessions and tokens.

### Added
- **App version in the UI.** `vX.Y.Z` is shown small at the bottom-left of the
  Profile page (all locales). It is injected at build time from the central
  `VERSION` file (via `ui/package.json`), not hard-coded; the tooltip shows build
  time and commit when the `VITE_GIT_SHA` build arg is set.
- `VERSION` file + `scripts/version.mjs` (`check`, `sync`, `set`, `bump`) to keep
  every package on the same semver.
- `version` field in backend `/api/health` and ai `/health`, so a deploy can be
  verified without logging in.
- Backend API integration test suite (`npm run test:integration`) running the real
  app against MongoDB: auth, validation, program ownership/share/import, sessions,
  AI failure handling, quota concurrency, account deletion, login rate limit.
- GitHub Actions CI (`.github/workflows/ci.yml`): version check, typecheck, lint,
  unit tests, integration tests (MongoDB service) and production builds.
- `TRUST_PROXY` backend setting (see README → Security).

### Fixed
- **Backend & AI error handling never applied to any route.** The error handler was
  registered after the route plugins, so Fastify's default handler was used:
  validation errors (e.g. missing `date` query) returned **500** instead of 400, and
  raw internal error messages were sent to clients. Now 400 with issues for
  validation, generic 500 for unexpected errors.
- **Rate limiting was shared by all users** behind the reverse proxy (every request
  came from the proxy IP), so 120 req/min and the forgot-password limit applied to
  everyone together. Client IP is now taken from trusted proxies.
- **GPT weekly quota could be exceeded** by concurrent requests (read-modify-write).
  Consumption is now a set of atomic conditional updates; verified with 12 parallel
  requests.
- **Importing a shared program dropped its day schedule** (and execution rules,
  nutrition notes, supplements, long-term goal), turning it into a flat list.
- Admin activating a program now deactivates the owner's other programs (one active
  program per user, same as the user endpoint).
- Admin panel broke the Rules of Hooks (`useCallback` after an early return), which
  can crash the view when admin status changes.
- Stale translated toast/error messages after a language switch in workout session,
  history and admin views (missing hook dependencies).
- AI service test suite failed without `AI_SERVICE_TOKEN` in the environment.

### Security
- Login (10/min), register (10/hour) and reset-password (10/15 min) per-IP limits.
- Share codes use `crypto.randomBytes` instead of `Math.random`.
- AI service bearer token compared in constant time.
- Dependency updates: `fastify` 5.12.9 and `fast-jwt` 6.3.8 under `@fastify/jwt` (critical JWT
  advisories), `mongoose` 8 → 9.13.4 with MongoDB driver 7.9.1 (critical driver
  advisories; requires MongoDB server 4.2+, Atlas is fine), `nodemailer` 9 → 10.6.7, plus non-breaking transitive fixes in all
  packages.
- Warning logged when `CORS_ORIGIN=*` in production.
- Nginx: `index.html` and `sw.js` are served `no-cache` (so a new release is picked
  up), hashed assets are cached immutably for a year.

### Changed
- Live third-party GIF search tests are opt-in (`npm run test:network`) so the default
  suite is deterministic and runs offline/in CI.
- `react-hooks/set-state-in-effect` (React Compiler advisory from
  eslint-plugin-react-hooks v7) is a warning instead of an error; 22 warnings remain to
  be cleaned up incrementally. All correctness rules remain errors.

### Known issues (not fixed in this release)
- `zod` 3 has a high-severity advisory (memory use on oversized constrained arrays);
  the fix requires the zod 4 migration. Fastify's 1 MB body limit reduces exposure.
- UI dev tooling (`vite` 5 / `esbuild`) has moderate advisories affecting the local dev
  server only; fix requires a Vite major upgrade.
- Existing JWTs stay valid after a password reset until they expire (`JWT_EXPIRES_IN`).
- Apple App Store Server Notifications endpoint is still a stub.
- Two program activations landing at the same instant can still leave two active
  programs; a hard guarantee needs a transaction or a partial unique index (migration).

## [1.0.0]

Initial version before versioned releases (workout programs, live sessions, GPT
program builder, nutrition, reports, admin panel, i18n en/fa/ar, StoreKit Premium).
