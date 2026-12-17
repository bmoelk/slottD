import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SLOTTD_VERSION } from '../../version.js';

export interface InitOptions {
  targetDir: string;
  name: string;
  force: boolean;
}

function renderPackageJson(name: string): string {
  return JSON.stringify(
    {
      name,
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts: {
        dev: 'slottd dev',
        bridge: 'slottd bridge',
        deploy: 'wrangler deploy',
        'deploy:prod': 'wrangler deploy -c wrangler.overrides.toml',
        'db:migrate:local': 'slottd migrate --local',
        'db:migrate:remote': 'slottd migrate --remote',
        doctor: 'slottd doctor',
        'type-check': 'tsc --noEmit',
      },
      dependencies: {
        '@brainendeavor/slottd': `^${SLOTTD_VERSION}`,
        hono: '^4.6.0',
      },
      devDependencies: {
        '@cloudflare/workers-types': '^4.20241022.0',
        typescript: '^5.6.3',
        wrangler: '^3.114.0',
      },
    },
    null,
    2
  ) + '\n';
}

function renderWranglerToml(name: string): string {
  return `name = "${name}"
main = "src/index.ts"
compatibility_date = "2024-11-01"
compatibility_flags = ["nodejs_compat"]

[vars]
ALLOWED_ORIGINS = "*"

[[d1_databases]]
binding = "DB"
database_name = "${name}-db"
database_id = "local-d1-placeholder"

[[r2_buckets]]
binding = "MEDIA"
bucket_name = "${name}-media"
`;
}

function renderWranglerOverridesExample(name: string): string {
  return `# Copy to wrangler.overrides.toml (git-ignored) and fill in your Cloudflare production IDs.
name = "${name}"
main = "src/index.ts"
compatibility_date = "2024-11-01"
compatibility_flags = ["nodejs_compat"]

[vars]
ALLOWED_ORIGINS = "https://example.com"

[[d1_databases]]
binding = "DB"
database_name = "${name}-db"
database_id = "REPLACE_WITH_PRODUCTION_D1_UUID"

[[r2_buckets]]
binding = "MEDIA"
bucket_name = "${name}-media"
`;
}

function renderDevVarsExample(): string {
  return `# Local development secrets (copy to .dev.vars — git-ignored)
ADMIN_API_KEY="dev-local-secret-change-me"
# GIT_TOKEN="ghp_..."
`;
}

function renderSlottdConfig(): string {
  return `import { slotwirePack, blogPack, type SlottdConfig } from '@brainendeavor/slottd';

export const config: SlottdConfig = {
  packs: [slotwirePack, blogPack],
  collections: {},
};
`;
}

function renderSrcIndex(): string {
  return `import slottdApp, {
  registerModelPack,
  syncCollectionMetadata,
  syncCollectionView,
  createDb,
  setSlottdConfig,
  type Env,
} from '@brainendeavor/slottd';
import { config } from '../slottd.config.js';

setSlottdConfig(config);

let bootstrapped = false;

async function bootstrap(env: Env) {
  if (bootstrapped) return;
  const db = createDb(env.DB);

  if (config.packs) {
    for (const pack of config.packs) {
      await registerModelPack(db, pack);
    }
  }

  if (config.collections) {
    for (const [colName, colDef] of Object.entries(config.collections)) {
      await syncCollectionMetadata(db, colDef, 'site-custom', '@local', '1.0.0');
      const fieldNames = colDef.fields.map((f) => f.name);
      await syncCollectionView(db, colName, fieldNames);
    }
  }

  bootstrapped = true;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    await bootstrap(env);
    return slottdApp.fetch(request, env, ctx);
  },
};
`;
}

function renderTsConfig(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        lib: ['ES2022'],
        types: ['@cloudflare/workers-types'],
        strict: true,
        skipLibCheck: true,
        noEmit: true,
      },
      include: ['src/**/*', 'slottd.config.ts'],
    },
    null,
    2
  ) + '\n';
}

function renderGitignore(): string {
  return `node_modules/
dist/
.wrangler/
.dev.vars
wrangler.overrides.toml
*.overrides.toml
wrangler.local.toml
.DS_Store
`;
}

export function scaffoldInstance(options: InitOptions): { created: string[]; skipped: string[] } {
  const { targetDir, name, force } = options;
  fs.mkdirSync(path.join(targetDir, 'src'), { recursive: true });

  const files: Array<[string, string]> = [
    ['package.json', renderPackageJson(name)],
    ['tsconfig.json', renderTsConfig()],
    ['wrangler.toml', renderWranglerToml(name)],
    ['wrangler.overrides.toml.example', renderWranglerOverridesExample(name)],
    ['.dev.vars.example', renderDevVarsExample()],
    ['.gitignore', renderGitignore()],
    ['slottd.config.ts', renderSlottdConfig()],
    ['src/index.ts', renderSrcIndex()],
  ];

  const created: string[] = [];
  const skipped: string[] = [];

  for (const [relPath, content] of files) {
    const absPath = path.join(targetDir, relPath);
    if (fs.existsSync(absPath) && !force) {
      skipped.push(relPath);
      continue;
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
    created.push(relPath);
  }

  return { created, skipped };
}

export async function runInitCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      name: { type: 'string' },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`Usage: slottd init [dir] [--name <pkg-name>] [--force]

Scaffolds a new Tier 2 SlottD instance with zero-secrets wrangler.toml,
wrangler.overrides.toml.example, slottd.config.ts, and src/index.ts.`);
    return 0;
  }

  const targetDir = path.resolve(process.cwd(), positionals[0] || '.');
  const inferredName = values.name || path.basename(targetDir).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'my-slottd-cms';

  const { created, skipped } = scaffoldInstance({
    targetDir,
    name: inferredName,
    force: Boolean(values.force),
  });

  console.log(`\n⚡ SlottD instance scaffolded in ${targetDir}`);
  if (created.length) {
    console.log('  Created:');
    for (const f of created) console.log(`    + ${f}`);
  }
  if (skipped.length) {
    console.log('  Skipped (already exists; pass --force to overwrite):');
    for (const f of skipped) console.log(`    • ${f}`);
  }
  console.log('\nNext steps:');
  if (positionals[0] && positionals[0] !== '.') {
    console.log(`  cd ${positionals[0]}`);
  }
  console.log('  npm install');
  console.log('  cp .dev.vars.example .dev.vars');
  console.log('  npx slottd migrate --local');
  console.log('  npx slottd dev\n');
  return 0;
}
