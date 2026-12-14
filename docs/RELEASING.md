# Releasing ComeUp

## Version source

`VERSION` (repo root) is the only place a release number is decided. Everything else
is a synced copy:

| Consumer | How it gets the version |
|----------|-------------------------|
| UI (Profile page, bottom-left `vX.Y.Z`) | `ui/vite.config.ts` reads `ui/package.json` at build time → `__APP_VERSION__` |
| Backend `/api/health` → `version` | `backend/package.json` read at startup |
| AI `/health` → `version` | `ai/package.json` read at startup |

`node scripts/version.mjs check` fails (and CI fails) if any `package.json` /
`package-lock.json` differs from `VERSION`.

## Choosing the bump (SemVer)

- **patch** (`1.1.0 → 1.1.1`): bug fixes only, no new behaviour.
- **minor** (`1.1.0 → 1.2.0`): new features, backward compatible.
- **major** (`1.1.0 → 2.0.0`): breaking API/data changes.

Every release that reaches production must bump the version, otherwise the Profile
page cannot tell you whether the new build is live.

## Steps

1. `node scripts/version.mjs bump <patch|minor|major>`
2. Add the new section at the top of `CHANGELOG.md`.
3. Run the full test list in the README (**Testing**), including integration tests.
4. Open a PR; CI must be green; merge to `main`.
5. Dokploy redeploys `ai` → `backend` → `ui` from `main`. Optional: pass the commit as
   the `VITE_GIT_SHA` build arg on the `ui` service to show it in the version tooltip.
6. Verify production:
   - `curl https://gym.najahai.com/api/health` → `"version": "<new>"`, `"mongo": "connected"`.
   - Open the app → Profile → bottom-left shows `v<new>`. If it shows the old number,
     the `ui` service has not been rebuilt (or the browser still holds the old shell —
     reload once; `index.html` and `sw.js` are served `no-cache`).
7. Smoke test: log in, open Home / Programs / Workout / History / Nutrition / Profile,
   start and finish a short workout, log a meal.

## Database changes

`autoIndex` is off in production. If a release adds or changes Mongoose indexes, run
`Model.syncIndexes()` once against production (see `HANDOFF.md` §5) and note it in the
changelog. Releases must never delete or rewrite user data without an explicit,
reviewed migration.
