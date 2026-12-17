import http from 'node:http';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

export interface BridgeOptions {
  port?: number;
  host?: string;
  repoPath?: string;
  cwd?: string;
  strict?: boolean;
}

function parseJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

async function probeExistingBridge(host: string, port: number): Promise<{ bridge?: string; pid?: number } | null> {
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    return (await res.json()) as { bridge?: string; pid?: number };
  } catch {
    return null;
  }
}

function findPidOnPort(port: number): number | null {
  try {
    const out = execSync(`lsof -ti :${port} -sTCP:LISTEN`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const first = out.split(/\s+/)[0];
    const parsed = Number(first);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function replaceStaleBridge(host: string, port: number, existing: { pid?: number }): Promise<boolean> {
  try {
    const res = await fetch(`http://${host}:${port}/shutdown`, {
      method: 'POST',
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      await new Promise((r) => setTimeout(r, 300));
      return true;
    }
  } catch {}

  const targetPid = existing.pid || findPidOnPort(port);
  if (targetPid && targetPid !== process.pid) {
    try {
      process.kill(targetPid, 'SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
      return true;
    } catch {}
  }
  return false;
}

export function createBridgeServer(options: BridgeOptions = {}): http.Server {
  const port = options.port ?? 8788;
  const cwd = options.cwd || process.cwd();
  const defaultNeutralRepo = options.repoPath || process.env.REPO_PATH || path.resolve(cwd, 'content');

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = req.url || '/';

    if (url === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          bridge: 'slottd-git-bridge',
          port,
          pid: process.pid,
          endpoints: ['/exec/release', '/exec/fetch', '/exec/diff', '/exec/load'],
        })
      );
      return;
    }

    if (url === '/shutdown' && req.method === 'POST') {
      const remote = req.socket.remoteAddress || '';
      if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'shutting_down', pid: process.pid }));
      setTimeout(() => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 500).unref();
      }, 25);
      return;
    }

    if (url === '/exec/release' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const tag = body.tag || `release-${Date.now()}`;
      const message = body.message || `chore(content): release snapshot ${tag}`;
      const push = body.push !== false;
      const repoPath = body.repoPath && fs.existsSync(body.repoPath) ? body.repoPath : defaultNeutralRepo;

      let outputLog = '';
      try {
        const syncScriptPath = path.join(cwd, 'scripts', 'sync-git.ts');
        if (fs.existsSync(syncScriptPath)) {
          outputLog += `[Bridge] Exporting active D1 database to ${repoPath}...\n`;
          try {
            const exportOutput = execSync(`npx tsx scripts/sync-git.ts --export`, {
              cwd,
              encoding: 'utf8',
            });
            outputLog += exportOutput.trim() + '\n';
          } catch (exportErr: any) {
            outputLog += `[Notice] Export warning: ${exportErr.message}\n`;
          }
        }

        outputLog += `[Bridge] Staging changes in ${repoPath}...\n`;
        execSync(`git -C "${repoPath}" add -A`, { encoding: 'utf8' });

        outputLog += `[Bridge] Creating commit...\n`;
        const commitRes = execSync(
          `git -C "${repoPath}" commit -m "${message.replace(/"/g, '\\"')}" || true`,
          { encoding: 'utf8' }
        );
        if (commitRes.trim()) outputLog += commitRes.trim() + '\n';

        outputLog += `[Bridge] Creating annotated tag '${tag}'...\n`;
        const tagRes = execSync(
          `git -C "${repoPath}" tag -a "${tag.replace(/"/g, '\\"')}" -m "${message.replace(/"/g, '\\"')}" || true`,
          { encoding: 'utf8' }
        );
        if (tagRes.trim()) outputLog += tagRes.trim() + '\n';

        if (push) {
          outputLog += `[Bridge] Pushing commit and tag to Git remote (SSH)...\n`;
          const pushRes = execSync(
            `git -C "${repoPath}" push origin HEAD && git -C "${repoPath}" push origin "${tag.replace(/"/g, '\\"')}"`,
            { encoding: 'utf8' }
          );
          if (pushRes.trim()) outputLog += pushRes.trim() + '\n';
          outputLog += `✅ Release '${tag}' successfully pushed to remote!\n`;
        } else {
          outputLog += `✓ Tagged locally (push skipped per options).\n`;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            message: `Successfully created and pushed release '${tag}' via host Git!`,
            output: outputLog.trim(),
          })
        );
      } catch (err: any) {
        const errDetail = err.stdout || err.stderr || err.message;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: `Git operation failed: ${err.message}`,
            output: outputLog + '\n' + errDetail,
          })
        );
      }
      return;
    }

    if (url === '/exec/fetch' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const repoPath = body.repoPath && fs.existsSync(body.repoPath) ? body.repoPath : defaultNeutralRepo;
      try {
        const fetchOutput = execSync(`git -C "${repoPath}" fetch --tags origin`, { encoding: 'utf8' });
        const tagsRaw = execSync(`git -C "${repoPath}" tag -l --sort=-creatordate`, { encoding: 'utf8' });
        const tags = tagsRaw.split('\n').map((t) => t.trim()).filter(Boolean);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, tags, output: fetchOutput || 'Tags fetched successfully.' }));
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message, output: err.stdout || err.stderr || err.message }));
      }
      return;
    }

    if (url === '/exec/diff' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const repoPath = body.repoPath && fs.existsSync(body.repoPath) ? body.repoPath : defaultNeutralRepo;
      const tag = body.tag || '';
      try {
        const diffOutput = execSync(`git -C "${repoPath}" diff --stat "${tag}"`, { encoding: 'utf8' });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, output: diffOutput || 'Working directory matches tag (0 changes).' }));
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message, output: err.stdout || err.stderr || err.message }));
      }
      return;
    }

    if (url === '/exec/load' && req.method === 'POST') {
      const body = await parseJsonBody(req);
      const tag = (body.tag || '').trim();
      const repoPath = body.repoPath && fs.existsSync(body.repoPath) ? body.repoPath : defaultNeutralRepo;
      const remoteUrl = (body.url || '').trim();
      const contentSubpath = (body.contentPath || '').trim().replace(/^\/+|\/+$/g, '');

      if (!tag) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'tag is required', items: [] }));
        return;
      }

      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slottd-load-tag-'));
      try {
        let extracted = false;
        const safeTag = tag.replace(/"/g, '\\"');

        if (repoPath && fs.existsSync(path.join(repoPath, '.git'))) {
          let hasLocalTag = false;
          try {
            execSync(`git -C "${repoPath}" rev-parse --verify "refs/tags/${safeTag}"`, { stdio: 'ignore' });
            hasLocalTag = true;
          } catch {
            try {
              execSync(`git -C "${repoPath}" fetch --tags origin`, { stdio: 'ignore' });
              execSync(`git -C "${repoPath}" rev-parse --verify "refs/tags/${safeTag}"`, { stdio: 'ignore' });
              hasLocalTag = true;
            } catch {}
          }

          if (hasLocalTag) {
            execSync(`git -C "${repoPath}" archive "${safeTag}" | tar -x -C "${tempDir}"`, {
              shell: '/bin/sh',
              encoding: 'utf8',
            });
            extracted = true;
          }
        }

        if (!extracted && remoteUrl) {
          execSync(`git clone --depth 1 --branch "${safeTag}" "${remoteUrl.replace(/"/g, '\\"')}" "${tempDir}"`, {
            encoding: 'utf8',
          });
          extracted = true;
        }

        if (!extracted) {
          throw new Error(`Tag '${tag}' not found in local repository '${repoPath}' and could not be cloned from remote.`);
        }

        let baseDir = tempDir;
        if (
          contentSubpath &&
          fs.existsSync(path.join(tempDir, contentSubpath)) &&
          fs.statSync(path.join(tempDir, contentSubpath)).isDirectory()
        ) {
          baseDir = path.join(tempDir, contentSubpath);
        } else if (fs.existsSync(path.join(tempDir, 'content')) && fs.statSync(path.join(tempDir, 'content')).isDirectory()) {
          baseDir = path.join(tempDir, 'content');
        }

        const ignoredDirs = new Set([
          '.git',
          'node_modules',
          'dist',
          'src',
          'public',
          'scripts',
          'tests',
          'docs',
          'packages',
          'coverage',
          '.github',
        ]);
        const collections = fs.readdirSync(baseDir).filter((entry) => {
          if (entry.startsWith('.') || ignoredDirs.has(entry)) return false;
          try {
            return fs.statSync(path.join(baseDir, entry)).isDirectory();
          } catch {
            return false;
          }
        });

        const items: any[] = [];
        for (const col of collections) {
          const colDir = path.join(baseDir, col);
          const jsonFiles = fs.readdirSync(colDir).filter((f) => f.endsWith('.json'));
          for (const jsonFile of jsonFiles) {
            let doc: any = null;
            try {
              doc = JSON.parse(fs.readFileSync(path.join(colDir, jsonFile), 'utf8'));
            } catch {
              continue;
            }
            if (!doc || typeof doc !== 'object') continue;

            const slug = doc.slug || jsonFile.replace(/\.json$/, '');
            const customData = doc.data && typeof doc.data === 'object' ? { ...doc.data } : {};
            const companionMdPath = path.join(colDir, `${slug}.md`);
            if (fs.existsSync(companionMdPath)) {
              customData.content = fs.readFileSync(companionMdPath, 'utf8');
            }

            items.push({
              id: doc.id || `doc-${col}-${slug}`,
              collection: col,
              slug,
              title: doc.title || slug,
              status: doc.status || 'published',
              schemaVersion: doc.schema_version || doc.schemaVersion || 1,
              publishAt: doc.publish_at || doc.publishAt || null,
              data: customData,
              createdAt: doc.created_at || doc.createdAt || Date.now(),
              updatedAt: doc.updated_at || doc.updatedAt || Date.now(),
            });
          }
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, items }));
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: `Failed to load tag content: ${err.message}`,
            items: [],
          })
        );
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint not found on Git bridge' }));
  });

  return server;
}

export async function startBridge(options: BridgeOptions = {}): Promise<number> {
  const port = options.port ?? 8788;
  const host = options.host || '127.0.0.1';
  const cwd = options.cwd || process.cwd();
  const repoPath = options.repoPath || process.env.REPO_PATH || path.resolve(cwd, 'content');
  const strict = Boolean(options.strict || process.env.SLOTTD_BRIDGE_STRICT === '1');

  const server = createBridgeServer({ port, host, repoPath, cwd, strict });
  let retriedAfterReplace = false;

  return new Promise<number>((resolve) => {
    const shutdown = () => {
      server.close(() => resolve(0));
      setTimeout(() => resolve(0), 500).unref();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);

    server.on('error', async (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE') {
        console.error(`❌ [Git Bridge] Failed to start on http://${host}:${port}: ${err.message}`);
        resolve(1);
        return;
      }

      const existing = await probeExistingBridge(host, port);
      if (existing?.bridge === 'slottd-briefcase') {
        console.log(`ℹ️ [Git Bridge] SlottD Briefcase is already providing the bridge on http://${host}:${port} — reusing it.`);
        resolve(0);
        return;
      }

      if (existing?.bridge === 'slottd-git-bridge') {
        const stalePid = existing.pid || findPidOnPort(port);
        if (strict || retriedAfterReplace) {
          console.error(
            `❌ [Git Bridge] A stale slottd-git-bridge process${stalePid ? ` (PID ${stalePid})` : ''} is already listening on http://${host}:${port}.` +
              (stalePid ? ` Stop it with: kill ${stalePid}` : '')
          );
          resolve(1);
          return;
        }

        console.log(`♻️ [Git Bridge] Replacing stale slottd-git-bridge${stalePid ? ` (PID ${stalePid})` : ''} on http://${host}:${port}...`);
        retriedAfterReplace = true;
        const replaced = await replaceStaleBridge(host, port, existing);
        if (replaced) {
          server.listen(port, host);
          return;
        }

        console.error(
          `❌ [Git Bridge] Could not stop stale slottd-git-bridge${stalePid ? ` (PID ${stalePid})` : ''} on port ${port}.` +
            (stalePid ? ` Please run: kill ${stalePid}` : '')
        );
        resolve(1);
        return;
      }

      const unknownPid = findPidOnPort(port);
      console.error(
        `❌ [Git Bridge] Port ${port} is already in use by another process${unknownPid ? ` (PID ${unknownPid})` : ''}. Refusing to start.`
      );
      resolve(1);
    });

    server.listen(port, host, () => {
      console.log(`🔌 SlottD Universal Git Bridge active on http://${host}:${port} (PID ${process.pid})`);
      console.log(`   Target Content Repository: ${repoPath}`);
    });
  });
}

export async function runBridgeCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: 'string', default: '8788' },
      host: { type: 'string', default: '127.0.0.1' },
      repo: { type: 'string' },
      strict: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`Usage: slottd bridge [--port 8788] [--host 127.0.0.1] [--repo <path>] [--strict]

Starts the SlottD Universal Node Git Bridge for local workstation SSH Git operations.`);
    return 0;
  }

  const port = Number(values.port || '8788');
  if (!Number.isInteger(port) || port <= 0) {
    console.error(`❌ Invalid --port value: ${values.port}`);
    return 1;
  }

  return startBridge({
    port,
    host: values.host || '127.0.0.1',
    repoPath: values.repo ? path.resolve(process.cwd(), values.repo) : undefined,
    strict: Boolean(values.strict),
  });
}
