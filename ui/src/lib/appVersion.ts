/**
 * Build-time release info. Values come from vite.config.ts (`define`), which reads
 * the version from package.json — kept in sync with the repo-root VERSION file.
 * Fallbacks keep non-Vite contexts (node --test) working.
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
export const APP_BUILD_TIME: string = typeof __APP_BUILD_TIME__ === 'string' ? __APP_BUILD_TIME__ : '';
export const APP_COMMIT: string = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : '';

/** "v1.2.3" — the label shown in the app. */
export function formatVersionLabel(version: string = APP_VERSION): string {
  return `v${version}`;
}

/** Tooltip with build details, e.g. "v1.2.3 · abc1234 · built 2026-01-01 10:00 UTC". */
export function formatBuildDetails(
  version: string = APP_VERSION,
  buildTime: string = APP_BUILD_TIME,
  commit: string = APP_COMMIT,
): string {
  const parts = [formatVersionLabel(version)];
  if (commit) parts.push(commit);
  if (buildTime) {
    const date = new Date(buildTime);
    if (!Number.isNaN(date.getTime())) {
      parts.push(`built ${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    }
  }
  return parts.join(' · ');
}
