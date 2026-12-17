import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Parse a `.dev.vars` or `.env` file into key-value pairs without mutating process.env.
 */
export function parseDotEnv(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const content = fs.readFileSync(filePath, 'utf8');
  const result: Record<string, string> = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      result[key] = val;
    }
  }
  return result;
}

/**
 * Load `.dev.vars` from cwd (if present) merged under `process.env`.
 */
export function loadLocalEnv(cwd: string = process.cwd()): Record<string, string> {
  const devVars = parseDotEnv(path.join(cwd, '.dev.vars'));
  const merged: Record<string, string> = { ...devVars };
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) merged[k] = v;
  }
  return merged;
}

/**
 * Resolve the bundled `migrations/` directory shipped inside `@brainendeavor/slottd`.
 * Works both when running from `dist/cli/` (published package) and `src/cli/` (local dev/tests).
 */
export function resolveBundledMigrationsDir(): string {
  const pkgRoot = path.resolve(__dirname, '..', '..');
  const candidate = path.join(pkgRoot, 'migrations');
  if (fs.existsSync(candidate)) {
    return candidate;
  }
  throw new Error(`Could not locate bundled SlottD migrations directory at ${candidate}`);
}

/**
 * Resolve wrangler config path (prefers explicit `--config`, or `wrangler.overrides.toml` for `--remote`).
 */
export function resolveWranglerConfig(
  cwd: string,
  options: { config?: string; remote?: boolean }
): string | null {
  if (options.config) {
    return path.resolve(cwd, options.config);
  }
  if (options.remote) {
    const overrides = path.join(cwd, 'wrangler.overrides.toml');
    if (fs.existsSync(overrides)) return overrides;
  }
  const defaultToml = path.join(cwd, 'wrangler.toml');
  if (fs.existsSync(defaultToml)) return defaultToml;
  const defaultJsonc = path.join(cwd, 'wrangler.jsonc');
  if (fs.existsSync(defaultJsonc)) return defaultJsonc;
  return null;
}

/**
 * Parse the D1 database_name (or binding fallback) from a wrangler.toml file.
 */
export function detectD1DatabaseName(configPath: string | null, fallback = 'DB'): string {
  if (!configPath || !fs.existsSync(configPath)) return fallback;
  try {
    const content = fs.readFileSync(configPath, 'utf8');
    const match = /database_name\s*=\s*["']([^"']+)["']/.exec(content);
    if (match?.[1]) return match[1];
  } catch {}
  return fallback;
}

/**
 * Sanitize a filename to a human-readable, URL-safe descriptive R2 key (per SlottD Media Directive).
 */
export function sanitizeDescriptiveMediaKey(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const base = path.basename(filename, path.extname(filename))
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'asset'}${ext}`;
}

/**
 * Simple MIME type lookup for common media assets.
 */
export function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.webp': return 'image/webp';
    case '.avif': return 'image/avif';
    case '.gif': return 'image/gif';
    case '.svg': return 'image/svg+xml';
    case '.ico': return 'image/x-icon';
    case '.pdf': return 'application/pdf';
    case '.mp4': return 'video/mp4';
    case '.webm': return 'video/webm';
    default: return 'application/octet-stream';
  }
}
