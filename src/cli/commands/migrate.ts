import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import {
  detectD1DatabaseName,
  resolveBundledMigrationsDir,
  resolveWranglerConfig,
} from '../utils.js';

export function syncBundledMigrations(
  bundledDir: string,
  targetDir: string
): { copied: string[]; existing: string[] } {
  const copied: string[] = [];
  const existing: string[] = [];

  if (path.resolve(bundledDir) === path.resolve(targetDir)) {
    const files = fs.readdirSync(bundledDir).filter((f) => f.endsWith('.sql')).sort();
    return { copied: [], existing: files };
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const files = fs.readdirSync(bundledDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const src = path.join(bundledDir, file);
    const dest = path.join(targetDir, file);
    if (fs.existsSync(dest)) {
      existing.push(file);
    } else {
      fs.copyFileSync(src, dest);
      copied.push(file);
    }
  }
  return { copied, existing };
}

export async function runMigrateCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      local: { type: 'boolean', default: false },
      remote: { type: 'boolean', default: false },
      config: { type: 'string', short: 'c' },
      db: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`Usage: slottd migrate [status] [--local | --remote] [--db <name>] [--config <path>] [--dry-run]

Syncs bundled @brainendeavor/slottd SQL migrations into ./migrations and applies them via Wrangler D1.`);
    return 0;
  }

  const cwd = process.cwd();
  const bundledDir = resolveBundledMigrationsDir();
  const localMigrationsDir = path.join(cwd, 'migrations');
  const bundledFiles = fs.readdirSync(bundledDir).filter((f) => f.endsWith('.sql')).sort();
  const localFiles = fs.existsSync(localMigrationsDir)
    ? fs.readdirSync(localMigrationsDir).filter((f) => f.endsWith('.sql')).sort()
    : [];

  if (positionals[0] === 'status') {
    console.log(`\nSlottD Migrations Status`);
    console.log(`  Bundled (${bundledDir}): ${bundledFiles.length} file(s)`);
    for (const f of bundledFiles) {
      const present = localFiles.includes(f);
      console.log(`    ${present ? '✔' : '○'} ${f}${present ? '' : ' (not yet synced to ./migrations)'}`);
    }
    const extraLocal = localFiles.filter((f) => !bundledFiles.includes(f));
    if (extraLocal.length) {
      console.log(`  Custom local migrations:`);
      for (const f of extraLocal) console.log(`    + ${f}`);
    }
    console.log('');
    return 0;
  }

  const isRemote = Boolean(values.remote);
  const configPath = resolveWranglerConfig(cwd, { config: values.config, remote: isRemote });
  const dbName = values.db || detectD1DatabaseName(configPath, 'DB');

  if (values['dry-run']) {
    const missing = bundledFiles.filter((f) => !localFiles.includes(f));
    console.log(`[dry-run] Bundled migrations: ${bundledFiles.length} (${missing.length} would be copied to ./migrations)`);
    console.log(
      `[dry-run] Would run: npx wrangler d1 migrations apply ${dbName} ${isRemote ? '--remote' : '--local'}${configPath ? ` -c ${path.relative(cwd, configPath)}` : ''}`
    );
    return 0;
  }

  const { copied } = syncBundledMigrations(bundledDir, localMigrationsDir);
  if (copied.length) {
    console.log(`📦 Synced ${copied.length} bundled migration(s) into ./migrations: ${copied.join(', ')}`);
  }

  const wranglerArgs = ['wrangler', 'd1', 'migrations', 'apply', dbName, isRemote ? '--remote' : '--local'];
  if (configPath) {
    wranglerArgs.push('-c', configPath);
  }

  console.log(`🚀 Running: npx ${wranglerArgs.join(' ')}`);
  try {
    execFileSync('npx', wranglerArgs, { cwd, stdio: 'inherit' });
    return 0;
  } catch (err: any) {
    console.error(`❌ D1 migration failed: ${err.message}`);
    return 1;
  }
}
