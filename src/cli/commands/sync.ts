import { parseArgs } from 'node:util';
import { loadLocalEnv } from '../utils.js';

export async function runSyncCommand(argv: string[]): Promise<number> {
  const subcommand = argv[0];

  if (!subcommand || subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
    console.log(`Usage: slottd sync <hydrate|export|release> [options]

Subcommands:
  hydrate   Restore content from Git into SlottD D1 (POST /ext/sync/hydrate)
  export    Export SlottD D1 content to Git format  (POST /ext/sync/export)
  release   Commit, tag, and optionally push        (POST /ext/release/publish)

Options:
  --url <cmsUrl>     Target SlottD URL (default: http://127.0.0.1:8787 or SLOTTD_URL)
  --token <key>      Admin API key (default: ADMIN_API_KEY from env or .dev.vars)
  --site <siteId>    Target site ID for multi-site instances
  --tag <tag>        Release tag name (for hydrate/release)
  --message <msg>    Release commit message
  --push             Push release tag to remote (for release)`);
    return 0;
  }

  if (!['hydrate', 'export', 'release'].includes(subcommand)) {
    console.error(`❌ Unknown sync subcommand: "${subcommand}". Expected hydrate, export, or release.`);
    return 1;
  }

  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      url: { type: 'string' },
      token: { type: 'string' },
      site: { type: 'string' },
      tag: { type: 'string' },
      message: { type: 'string' },
      push: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    return runSyncCommand(['--help']);
  }

  const env = loadLocalEnv(process.cwd());
  const baseUrl = (values.url || env.SLOTTD_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const token = values.token || env.ADMIN_API_KEY || '';

  const endpointMap: Record<string, string> = {
    hydrate: '/ext/sync/hydrate',
    export: '/ext/sync/export',
    release: '/ext/release/publish',
  };
  const endpoint = `${baseUrl}${endpointMap[subcommand]}`;

  const payload: Record<string, unknown> = {};
  if (values.site) payload.siteId = values.site;
  if (values.tag) payload.tag = values.tag;
  if (values.message) payload.message = values.message;
  if (subcommand === 'release') payload.push = Boolean(values.push);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  console.log(`🔄 POST ${endpoint}`);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}

    if (!res.ok) {
      console.error(`❌ ${subcommand} failed (HTTP ${res.status}):`, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
      return 1;
    }

    console.log(`✅ ${subcommand} succeeded:`, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
    return 0;
  } catch (err: any) {
    console.error(`❌ Request to ${endpoint} failed: ${err.message}`);
    return 1;
  }
}
