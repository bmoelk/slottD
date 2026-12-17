#!/usr/bin/env node
/**
 * SlottD Versioning & Release Script
 *
 * Usage:
 *   npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--push] [--skip-checks]
 *   npm run release:patch
 *   npm run release:minor
 *   npm run release:major
 *
 * Keeps package.json, src/version.ts, briefcase/Cargo.toml, and CHANGELOG.md in sync,
 * runs type-checking, creates a release commit, and creates an annotated Git tag (vX.Y.Z).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function run(cmd, args, opts = {}) {
  const out = execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: opts.stdio || ['ignore', 'pipe', 'pipe'],
  });
  return (out || '').trim();
}

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function computeNextVersion(current, arg) {
  const parsed = parseSemver(current);
  if (!parsed) {
    throw new Error(`Current package.json version "${current}" is not valid SemVer (X.Y.Z).`);
  }
  const [major, minor, patch] = parsed;
  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (arg === 'minor') return `${major}.${minor + 1}.0`;
  if (arg === 'major') return `${major + 1}.0.0`;
  if (parseSemver(arg)) return arg;
  throw new Error(`Invalid version target "${arg}". Expected patch, minor, major, or X.Y.Z.`);
}

function getLatestTag() {
  try {
    return run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']);
  } catch {
    return null;
  }
}

function buildChangelogSection(nextVersion, lastTag) {
  const date = new Date().toISOString().slice(0, 10);
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD';
  let rawLog = '';
  try {
    rawLog = run('git', ['log', range, '--pretty=format:%h|%s']);
  } catch {
    rawLog = '';
  }

  const groups = {
    feat: [],
    fix: [],
    perf: [],
    refactor: [],
    other: [],
  };

  for (const line of rawLog.split('\n').filter(Boolean)) {
    const [sha, ...rest] = line.split('|');
    const subject = rest.join('|').trim();
    if (!subject || subject.startsWith('chore(release):')) continue;

    if (/^feat(\(.+\))?:/.test(subject)) groups.feat.push(`- ${subject} (${sha})`);
    else if (/^fix(\(.+\))?:/.test(subject)) groups.fix.push(`- ${subject} (${sha})`);
    else if (/^perf(\(.+\))?:/.test(subject)) groups.perf.push(`- ${subject} (${sha})`);
    else if (/^refactor(\(.+\))?:/.test(subject)) groups.refactor.push(`- ${subject} (${sha})`);
    else groups.other.push(`- ${subject} (${sha})`);
  }

  const lines = [`## [v${nextVersion}] - ${date}`, ''];
  if (groups.feat.length) lines.push('### Features', ...groups.feat, '');
  if (groups.fix.length) lines.push('### Fixes', ...groups.fix, '');
  if (groups.perf.length) lines.push('### Performance', ...groups.perf, '');
  if (groups.refactor.length) lines.push('### Refactors', ...groups.refactor, '');
  if (groups.other.length) lines.push('### Other Changes', ...groups.other, '');
  if (lines.length === 2) lines.push('- Maintenance release.', '');

  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const targetArg = args.find((a) => !a.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  const shouldPush = args.includes('--push');
  const skipChecks = args.includes('--skip-checks');

  if (!targetArg || args.includes('--help') || args.includes('-h')) {
    console.log('Usage: npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--push] [--skip-checks]');
    process.exit(targetArg ? 0 : 1);
  }

  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const currentVersion = pkg.version;
  const nextVersion = computeNextVersion(currentVersion, targetArg);
  const tagName = `v${nextVersion}`;

  // Ensure tag does not already exist
  const existingTags = run('git', ['tag', '-l', tagName]);
  if (existingTags === tagName) {
    console.error(`Error: Git tag ${tagName} already exists.`);
    process.exit(1);
  }

  // Ensure clean working tree
  if (!dryRun) {
    const status = run('git', ['status', '--porcelain']);
    if (status) {
      console.error('Error: Working tree is not clean. Commit or stash changes before releasing.\n' + status);
      process.exit(1);
    }
  }

  const lastTag = getLatestTag();
  const changelogSection = buildChangelogSection(nextVersion, lastTag);

  console.log(`\nSlottD Release: ${currentVersion} -> ${nextVersion} (tag: ${tagName})`);
  if (lastTag) console.log(`Changes since: ${lastTag}`);
  console.log('\n' + changelogSection);

  if (dryRun) {
    console.log('[dry-run] No files modified, no commit or tag created.');
    return;
  }

  // 1. Update package.json
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  // 2. Update src/version.ts
  const versionTsPath = path.join(ROOT, 'src', 'version.ts');
  fs.writeFileSync(
    versionTsPath,
    `// Auto-managed by scripts/release.mjs — do not edit manually.\nexport const SLOTTD_VERSION = '${nextVersion}';\n`,
    'utf8'
  );

  // 3. Update briefcase/Cargo.toml (if present)
  const cargoTomlPath = path.join(ROOT, 'briefcase', 'Cargo.toml');
  const updatedFiles = ['package.json', 'src/version.ts', 'CHANGELOG.md'];
  if (fs.existsSync(cargoTomlPath)) {
    const cargoContent = fs.readFileSync(cargoTomlPath, 'utf8');
    const updatedCargo = cargoContent.replace(
      /^(version\s*=\s*")[^"]+(")/m,
      `$1${nextVersion}$2`
    );
    fs.writeFileSync(cargoTomlPath, updatedCargo, 'utf8');
    updatedFiles.push('briefcase/Cargo.toml');
  }

  // 4. Prepend to CHANGELOG.md
  const changelogPath = path.join(ROOT, 'CHANGELOG.md');
  const header = '# Changelog\n\nAll notable changes to **SlottD** are documented in this file.\n\n';
  if (fs.existsSync(changelogPath)) {
    const existing = fs.readFileSync(changelogPath, 'utf8');
    const body = existing.replace(/^# Changelog[\s\S]*?(?=\n## \[|$)/, '').trimStart();
    fs.writeFileSync(changelogPath, `${header}${changelogSection}\n${body}`, 'utf8');
  } else {
    fs.writeFileSync(changelogPath, `${header}${changelogSection}`, 'utf8');
  }

  // 4b. Refresh package-lock.json so GitHub Actions `npm ci` matches bumped version
  if (fs.existsSync(path.join(ROOT, 'package-lock.json'))) {
    try {
      run('npm', ['install', '--package-lock-only', '--ignore-scripts']);
      updatedFiles.push('package-lock.json');
    } catch (err) {
      console.warn('Warning: Could not refresh package-lock.json automatically:', err.message);
    }
  }

  // 5. Type-check and build dist/ before committing
  if (!skipChecks) {
    console.log('Running TypeScript check (tsc --noEmit) and build (tsconfig.build.json)...');
    run('npx', ['tsc', '--noEmit'], { stdio: 'inherit' });
    run('npm', ['run', 'build'], { stdio: 'inherit' });
  }

  // 6. Commit and create annotated tag
  run('git', ['add', ...updatedFiles]);
  run('git', ['commit', '-m', `chore(release): ${tagName}`]);
  run('git', ['tag', '-a', tagName, '-m', `Release ${tagName}\n\n${changelogSection}`]);

  console.log(`\nCreated release commit and annotated tag ${tagName}.`);

  if (shouldPush) {
    const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
    console.log(`Pushing ${branch} and ${tagName} to origin...`);
    run('git', ['push', 'origin', branch, '--follow-tags'], { stdio: 'inherit' });
  } else {
    console.log('Push when ready with: git push origin main --follow-tags');
  }
}

main();
