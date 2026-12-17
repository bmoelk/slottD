import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SLOTTD_VERSION } from '../../version.js';
import { loadLocalEnv, resolveBundledMigrationsDir } from '../utils.js';

export interface DoctorCheck {
  name: string;
  status: 'ok' | 'warn' | 'error';
  message: string;
}

export async function runDoctorChecks(
  cwd: string,
  options: { url?: string; bridgePort?: number; offline?: boolean } = {}
): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];

  // 1. Check wrangler.toml exists & has zero secrets / production IDs
  const wranglerPath = path.join(cwd, 'wrangler.toml');
  if (!fs.existsSync(wranglerPath)) {
    checks.push({ name: 'wrangler.toml', status: 'warn', message: 'Not found in current directory.' });
  } else {
    const content = fs.readFileSync(wranglerPath, 'utf8');
    const issues: string[] = [];
    if (/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i.test(content)) {
      issues.push('contains a UUID (move production D1/KV UUIDs to wrangler.overrides.toml)');
    }
    if (/pattern\s*=\s*"[^"]+"/.test(content) || /custom_domain\s*=\s*true/.test(content)) {
      issues.push('contains custom domain route patterns (move to wrangler.overrides.toml)');
    }
    if (/[a-zA-Z0-9._%+-]+@(?!example\.com)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(content)) {
      issues.push('contains an email address (keep wrangler.toml generic)');
    }

    if (issues.length > 0) {
      checks.push({
        name: 'wrangler.toml',
        status: 'error',
        message: `Zero-secrets policy violation: ${issues.join('; ')}`,
      });
    } else {
      checks.push({ name: 'wrangler.toml', status: 'ok', message: 'Generic and clean (zero secrets/UUIDs).' });
    }
  }

  // 2. Check .gitignore protects private files
  const gitignorePath = path.join(cwd, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    const gi = fs.readFileSync(gitignorePath, 'utf8');
    const missing: string[] = [];
    if (!gi.includes('.dev.vars')) missing.push('.dev.vars');
    if (!gi.includes('wrangler.overrides.toml')) missing.push('wrangler.overrides.toml');
    if (missing.length > 0) {
      checks.push({
        name: '.gitignore',
        status: 'warn',
        message: `Missing recommended entries: ${missing.join(', ')}`,
      });
    } else {
      checks.push({ name: '.gitignore', status: 'ok', message: 'Protects .dev.vars and wrangler.overrides.toml.' });
    }
  } else {
    checks.push({ name: '.gitignore', status: 'warn', message: 'No .gitignore found in current directory.' });
  }

  // 3. Check ADMIN_API_KEY availability
  const env = loadLocalEnv(cwd);
  if (env.ADMIN_API_KEY) {
    checks.push({ name: 'ADMIN_API_KEY', status: 'ok', message: 'Configured via environment or .dev.vars.' });
  } else {
    checks.push({ name: 'ADMIN_API_KEY', status: 'warn', message: 'Not set in environment or .dev.vars (required for write APIs).' });
  }

  // 4. Check D1 migrations parity
  try {
    const bundledDir = resolveBundledMigrationsDir();
    const bundled = fs.readdirSync(bundledDir).filter((f) => f.endsWith('.sql')).sort();
    const localDir = path.join(cwd, 'migrations');
    const local = fs.existsSync(localDir)
      ? fs.readdirSync(localDir).filter((f) => f.endsWith('.sql')).sort()
      : [];
    const missing = bundled.filter((f) => !local.includes(f));
    if (missing.length > 0) {
      checks.push({
        name: 'D1 Migrations',
        status: 'warn',
        message: `${missing.length} bundled migration(s) not yet synced to ./migrations (${missing.join(', ')}). Run: slottd migrate --local`,
      });
    } else {
      checks.push({ name: 'D1 Migrations', status: 'ok', message: `All ${bundled.length} bundled migrations present in ./migrations.` });
    }
  } catch (err: any) {
    checks.push({ name: 'D1 Migrations', status: 'error', message: err.message });
  }

  if (!options.offline) {
    // 5. Probe Git Bridge / Briefcase on loopback
    const bridgePort = options.bridgePort ?? 8788;
    try {
      const res = await fetch(`http://127.0.0.1:${bridgePort}/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) {
        const json = (await res.json()) as { bridge?: string; pid?: number };
        checks.push({
          name: 'Git Bridge',
          status: 'ok',
          message: `Active on :${bridgePort} (${json.bridge || 'unknown'}${json.pid ? `, PID ${json.pid}` : ''}).`,
        });
      } else {
        checks.push({ name: 'Git Bridge', status: 'warn', message: `Responded HTTP ${res.status} on :${bridgePort}.` });
      }
    } catch {
      checks.push({ name: 'Git Bridge', status: 'warn', message: `Not running on :${bridgePort} (start with: slottd dev or slottd bridge).` });
    }

    // 6. Probe live SlottD version header if URL provided or default local worker running
    const targetUrl = (options.url || env.SLOTTD_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
    try {
      const res = await fetch(`${targetUrl}/`, { signal: AbortSignal.timeout(1200) });
      const serverVersion = res.headers.get('x-slottd-version');
      if (serverVersion && serverVersion !== SLOTTD_VERSION) {
        checks.push({
          name: 'Version Parity',
          status: 'warn',
          message: `Remote/local server reports v${serverVersion}, but CLI is v${SLOTTD_VERSION}.`,
        });
      } else if (serverVersion) {
        checks.push({
          name: 'Version Parity',
          status: 'ok',
          message: `Server at ${targetUrl} matches CLI v${SLOTTD_VERSION}.`,
        });
      } else {
        checks.push({ name: 'Version Parity', status: 'warn', message: `Server at ${targetUrl} did not return X-SlottD-Version header.` });
      }
    } catch {
      checks.push({ name: 'Version Parity', status: 'warn', message: `No SlottD server reachable at ${targetUrl}.` });
    }
  }

  return checks;
}

export async function runDoctorCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: 'string' },
      'bridge-port': { type: 'string', default: '8788' },
      offline: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`Usage: slottd doctor [--url <cmsUrl>] [--bridge-port 8788] [--offline] [--json]

Verifies wrangler.toml sanitization, .gitignore hygiene, D1 migration parity,
Git Bridge health, and X-SlottD-Version parity.`);
    return 0;
  }

  const checks = await runDoctorChecks(process.cwd(), {
    url: values.url,
    bridgePort: Number(values['bridge-port'] || '8788'),
    offline: Boolean(values.offline),
  });

  if (values.json) {
    console.log(JSON.stringify({ version: SLOTTD_VERSION, checks }, null, 2));
  } else {
    console.log(`\n🩺 SlottD Doctor (v${SLOTTD_VERSION})\n`);
    for (const c of checks) {
      const icon = c.status === 'ok' ? '✔' : c.status === 'warn' ? '⚠' : '✖';
      console.log(`  ${icon} ${c.name}: ${c.message}`);
    }
    console.log('');
  }

  return checks.some((c) => c.status === 'error') ? 1 : 0;
}
