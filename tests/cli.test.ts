import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli/index.js';
import { scaffoldInstance } from '../src/cli/commands/init.js';
import { syncBundledMigrations } from '../src/cli/commands/migrate.js';
import { runDoctorChecks } from '../src/cli/commands/doctor.js';
import {
  parseDotEnv,
  resolveBundledMigrationsDir,
  sanitizeDescriptiveMediaKey,
} from '../src/cli/utils.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SlottD CLI', () => {
  it('handles --version, --help, and unknown commands', async () => {
    expect(await runCli(['--version'])).toBe(0);
    expect(await runCli(['--help'])).toBe(0);
    expect(await runCli(['nonexistent-command'])).toBe(1);
  });

  it('scaffolds a clean Tier 2 instance with zero-secrets wrangler.toml', () => {
    const dir = makeTempDir('slottd-cli-init-');
    const first = scaffoldInstance({ targetDir: dir, name: 'acme-cms', force: false });
    expect(first.created).toContain('package.json');
    expect(first.created).toContain('wrangler.toml');
    expect(first.created).toContain('wrangler.overrides.toml.example');
    expect(first.created).toContain('slottd.config.ts');
    expect(first.created).toContain('src/index.ts');
    expect(first.skipped).toHaveLength(0);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    expect(pkg.dependencies['@brainendeavor/slottd']).toBeDefined();

    // Second run without --force skips existing files
    const second = scaffoldInstance({ targetDir: dir, name: 'acme-cms', force: false });
    expect(second.created).toHaveLength(0);
    expect(second.skipped.length).toBe(first.created.length);
  });

  it('syncs bundled SQL migrations into a target directory without clobbering existing files', () => {
    const bundledDir = resolveBundledMigrationsDir();
    const targetDir = makeTempDir('slottd-cli-migrations-');

    const first = syncBundledMigrations(bundledDir, targetDir);
    expect(first.copied.length).toBeGreaterThanOrEqual(4);
    expect(first.copied).toContain('0001_init.sql');

    const second = syncBundledMigrations(bundledDir, targetDir);
    expect(second.copied).toHaveLength(0);
    expect(second.existing).toEqual(first.copied);
  });

  it('doctor passes on a clean scaffolded project and flags wrangler.toml secret/UUID leaks', async () => {
    const dir = makeTempDir('slottd-cli-doctor-');
    scaffoldInstance({ targetDir: dir, name: 'clean-cms', force: false });
    syncBundledMigrations(resolveBundledMigrationsDir(), path.join(dir, 'migrations'));

    const cleanChecks = await runDoctorChecks(dir, { offline: true });
    const wranglerCheck = cleanChecks.find((c) => c.name === 'wrangler.toml');
    const migrationsCheck = cleanChecks.find((c) => c.name === 'D1 Migrations');
    expect(wranglerCheck?.status).toBe('ok');
    expect(migrationsCheck?.status).toBe('ok');

    // Inject a production UUID and custom route pattern into wrangler.toml
    fs.writeFileSync(
      path.join(dir, 'wrangler.toml'),
      'database_id = "12345678-1234-1234-1234-123456789abc"\npattern = "cms.private.io/*"\n',
      'utf8'
    );
    const dirtyChecks = await runDoctorChecks(dir, { offline: true });
    const dirtyWrangler = dirtyChecks.find((c) => c.name === 'wrangler.toml');
    expect(dirtyWrangler?.status).toBe('error');
    expect(dirtyWrangler?.message).toContain('UUID');
    expect(dirtyWrangler?.message).toContain('custom domain');
  });

  it('sanitizes descriptive media keys and parses .dev.vars', () => {
    expect(sanitizeDescriptiveMediaKey('Hero Banner (Final) 2026.PNG')).toBe('hero-banner-final-2026.png');
    expect(sanitizeDescriptiveMediaKey('brian_avatar.jpg')).toBe('brian_avatar.jpg');

    const dir = makeTempDir('slottd-cli-env-');
    const envPath = path.join(dir, '.dev.vars');
    fs.writeFileSync(envPath, '# comment\nADMIN_API_KEY="secret-123"\nSLOTTD_URL=http://127.0.0.1:8787\n', 'utf8');
    const parsed = parseDotEnv(envPath);
    expect(parsed.ADMIN_API_KEY).toBe('secret-123');
    expect(parsed.SLOTTD_URL).toBe('http://127.0.0.1:8787');
  });
});
