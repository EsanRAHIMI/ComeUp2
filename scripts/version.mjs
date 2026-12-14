#!/usr/bin/env node
/**
 * Release version management — the repository-root VERSION file is the single
 * source of truth (Semantic Versioning). Every package.json / package-lock.json
 * carries a synced copy so each service can read its version at build time
 * (Vite for the UI, package.json at runtime for backend/ai) without depending on
 * files outside its Docker build directory.
 *
 *   node scripts/version.mjs check            # fail if anything is out of sync (CI)
 *   node scripts/version.mjs bump patch       # 1.1.0 -> 1.1.1  (fixes)
 *   node scripts/version.mjs bump minor       # 1.1.0 -> 1.2.0  (features)
 *   node scripts/version.mjs bump major       # 1.1.0 -> 2.0.0  (breaking)
 *   node scripts/version.mjs set 1.4.2        # explicit version
 *   node scripts/version.mjs sync             # copy VERSION into every package
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['ui', 'backend', 'ai', 'shared/domain'];
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

const versionFile = join(root, 'VERSION');
const readVersion = () => readFileSync(versionFile, 'utf8').trim();

function assertSemver(version) {
  if (!SEMVER.test(version)) {
    console.error(`"${version}" is not a valid semantic version (MAJOR.MINOR.PATCH).`);
    process.exit(1);
  }
}

function packageFiles() {
  const files = [];
  for (const pkg of PACKAGES) {
    for (const name of ['package.json', 'package-lock.json']) {
      const file = join(root, pkg, name);
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

function versionsIn(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const found = [json.version];
  if (file.endsWith('package-lock.json')) {
    found.push(json.packages?.['']?.version);
    // Linked workspace package (file:../shared/domain) carries its version too.
    if (json.packages?.['../shared/domain']) found.push(json.packages['../shared/domain'].version);
  }
  return found;
}

function writeVersion(file, version) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  json.version = version;
  if (file.endsWith('package-lock.json') && json.packages?.['']) json.packages[''].version = version;
  if (file.endsWith('package-lock.json') && json.packages?.['../shared/domain']) {
    json.packages['../shared/domain'].version = version;
  }
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
}

function sync(version) {
  assertSemver(version);
  writeFileSync(versionFile, `${version}\n`);
  for (const file of packageFiles()) writeVersion(file, version);
  console.log(`Version set to ${version} in VERSION and ${packageFiles().length} package files.`);
}

const [command = 'check', arg] = process.argv.slice(2);
const current = readVersion();

switch (command) {
  case 'check': {
    assertSemver(current);
    const mismatches = packageFiles().filter((file) => versionsIn(file).some((v) => v !== current));
    if (mismatches.length) {
      console.error(`VERSION is ${current}, but these files differ (run: node scripts/version.mjs sync):`);
      for (const file of mismatches) console.error(`  - ${file.slice(root.length + 1)}`);
      process.exit(1);
    }
    console.log(`Version ${current} is consistent across all packages.`);
    break;
  }
  case 'sync':
    sync(current);
    break;
  case 'set':
    sync(arg ?? '');
    break;
  case 'bump': {
    assertSemver(current);
    const [major, minor, patch] = current.split('-')[0].split('.').map(Number);
    const next =
      arg === 'major' ? `${major + 1}.0.0` :
      arg === 'minor' ? `${major}.${minor + 1}.0` :
      arg === 'patch' ? `${major}.${minor}.${patch + 1}` : null;
    if (!next) {
      console.error('Usage: node scripts/version.mjs bump <major|minor|patch>');
      process.exit(1);
    }
    sync(next);
    break;
  }
  default:
    console.error(`Unknown command "${command}". Use check | sync | set <x.y.z> | bump <major|minor|patch>.`);
    process.exit(1);
}
