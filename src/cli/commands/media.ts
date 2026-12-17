import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { guessMimeType, loadLocalEnv, sanitizeDescriptiveMediaKey } from '../utils.js';

const SUPPORTED_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico', '.pdf', '.mp4', '.webm']);

export async function runMediaCommand(argv: string[]): Promise<number> {
  const subcommand = argv[0];

  if (!subcommand || subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
    console.log(`Usage: slottd media sync --dir <path> [options]

Uploads local media files to SlottD (POST /files), preserving descriptive R2 keys.

Options:
  --dir <path>       Source directory containing media assets (default: ./media)
  --url <cmsUrl>     Target SlottD URL (default: http://127.0.0.1:8787 or SLOTTD_URL)
  --token <key>      Admin API key (default: ADMIN_API_KEY from env or .dev.vars)
  --site <siteId>    Optional site ID header/query
  --dry-run          List files and descriptive keys without uploading`);
    return 0;
  }

  if (subcommand !== 'sync') {
    console.error(`❌ Unknown media subcommand: "${subcommand}". Expected "sync".`);
    return 1;
  }

  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      dir: { type: 'string', default: './media' },
      url: { type: 'string' },
      token: { type: 'string' },
      site: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    return runMediaCommand(['--help']);
  }

  const sourceDir = path.resolve(process.cwd(), values.dir || './media');
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    console.error(`❌ Media source directory not found: ${sourceDir}`);
    return 1;
  }

  const files = fs
    .readdirSync(sourceDir)
    .filter((f) => SUPPORTED_EXTS.has(path.extname(f).toLowerCase()))
    .sort();

  if (files.length === 0) {
    console.log(`ℹ️ No supported media files found in ${sourceDir}`);
    return 0;
  }

  const env = loadLocalEnv(process.cwd());
  const baseUrl = (values.url || env.SLOTTD_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  const token = values.token || env.ADMIN_API_KEY || '';
  const uploadUrl = values.site
    ? `${baseUrl}/files?site=${encodeURIComponent(values.site)}`
    : `${baseUrl}/files`;

  console.log(`\n📦 SlottD Media Sync (${files.length} file(s) from ${sourceDir} -> ${uploadUrl})`);

  let failures = 0;
  for (const file of files) {
    const filePath = path.join(sourceDir, file);
    const descriptiveKey = sanitizeDescriptiveMediaKey(file);
    const mimeType = guessMimeType(file);
    const sizeKb = (fs.statSync(filePath).size / 1024).toFixed(1);

    if (values['dry-run']) {
      console.log(`  [dry-run] ${file} -> key="${descriptiveKey}" (${mimeType}, ${sizeKb} KB)`);
      continue;
    }

    try {
      const bytes = fs.readFileSync(filePath);
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: mimeType }), descriptiveKey);

      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers,
        body: form,
      });

      if (!res.ok) {
        const errText = await res.text();
        console.error(`  ❌ ${file} (HTTP ${res.status}): ${errText}`);
        failures += 1;
      } else {
        console.log(`  ✔ ${file} -> ${descriptiveKey} (${sizeKb} KB)`);
      }
    } catch (err: any) {
      console.error(`  ❌ ${file}: ${err.message}`);
      failures += 1;
    }
  }

  return failures > 0 ? 1 : 0;
}
