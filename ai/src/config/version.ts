import { readFileSync } from 'node:fs';

/**
 * Release version, read once at startup from this service's package.json.
 * package.json is kept in sync with the repository-root VERSION file by
 * `node scripts/version.mjs` (checked in CI), so every service reports the same
 * semver. Resolves to package.json both from src/ (tsx) and dist/ (node).
 */
function readVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    return typeof version === 'string' ? version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const APP_VERSION = readVersion();
