import http from 'http';
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 8788;
const HOST = '127.0.0.1';
const cmsRootDir = path.resolve(__dirname, '..');
const defaultNeutralRepo = process.env.REPO_PATH || path.resolve(cmsRootDir, 'content');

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

const server = http.createServer(async (req, res) => {
  // Set CORS headers so Studio UI and Worker can call the bridge
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url || '/';

  // 1. Health check
  if (url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        bridge: 'slottd-git-bridge',
        port: PORT,
        pid: process.pid,
        endpoints: ['/exec/release', '/exec/fetch', '/exec/diff', '/exec/load'],
      })
    );
    return;
  }

  // 1b. Graceful shutdown (loopback-only, used when replacing a stale bridge)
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

  // 2. Execute release (Export from D1, commit, tag, push via host SSH)
  if (url === '/exec/release' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const tag = body.tag || `release-${Date.now()}`;
    const message = body.message || `chore(content): release snapshot ${tag}`;
    const push = body.push !== false;
    const repoPath = (body.repoPath && fs.existsSync(body.repoPath)) ? body.repoPath : defaultNeutralRepo;

    let outputLog = '';

    try {
      // Step A: Trigger fresh export from D1 to content files if sync script exists
      const syncScriptPath = path.join(cmsRootDir, 'scripts', 'sync-git.ts');
      if (fs.existsSync(syncScriptPath)) {
        outputLog += `[Bridge] Exporting active D1 database to ${repoPath}...\n`;
        try {
          const exportOutput = execSync(`npx tsx scripts/sync-git.ts --export`, {
            cwd: cmsRootDir,
            encoding: 'utf8',
          });
          outputLog += exportOutput.trim() + '\n';
        } catch (exportErr: any) {
          outputLog += `[Notice] Export warning: ${exportErr.message}\n`;
        }
      }

      // Step B: Git add, commit, tag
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

      // Step C: Push via host SSH key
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

  // 3. Fetch remote tags
  if (url === '/exec/fetch' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const repoPath = (body.repoPath && fs.existsSync(body.repoPath)) ? body.repoPath : defaultNeutralRepo;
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

  // 4. Git diff preview
  if (url === '/exec/diff' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const repoPath = (body.repoPath && fs.existsSync(body.repoPath)) ? body.repoPath : defaultNeutralRepo;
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

  // 5. Load Tag Content (/exec/load) — Zero working tree contamination via git archive -> temp dir
  if (url === '/exec/load' && req.method === 'POST') {
    const body = await parseJsonBody(req);
    const tag = (body.tag || '').trim();
    const repoPath = (body.repoPath && fs.existsSync(body.repoPath)) ? body.repoPath : defaultNeutralRepo;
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
      if (contentSubpath && fs.existsSync(path.join(tempDir, contentSubpath)) && fs.statSync(path.join(tempDir, contentSubpath)).isDirectory()) {
        baseDir = path.join(tempDir, contentSubpath);
      } else if (fs.existsSync(path.join(tempDir, 'content')) && fs.statSync(path.join(tempDir, 'content')).isDirectory()) {
        baseDir = path.join(tempDir, 'content');
      }

      const ignoredDirs = new Set(['.git', 'node_modules', 'dist', 'src', 'public', 'scripts', 'tests', 'docs', 'packages', 'coverage', '.github']);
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
      res.end(JSON.stringify({
        success: false,
        error: `Failed to load tag content: ${err.message}`,
        items: [],
      }));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found on Git bridge' }));
});

const STRICT_MODE = process.argv.includes('--strict') || process.env.SLOTTD_BRIDGE_STRICT === '1';

async function probeExistingBridge(): Promise<{ bridge?: string; pid?: number } | null> {
  try {
    const res = await fetch(`http://${HOST}:${PORT}/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    return (await res.json()) as { bridge?: string; pid?: number };
  } catch {
    return null;
  }
}

function findPidOnPort(port: number): number | null {
  try {
    const out = execSync(`lsof -ti :${port} -sTCP:LISTEN`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const first = out.split(/\s+/)[0];
    const parsed = Number(first);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

async function replaceStaleBridge(existing: { pid?: number }): Promise<boolean> {
  try {
    const res = await fetch(`http://${HOST}:${PORT}/shutdown`, {
      method: 'POST',
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      await new Promise((r) => setTimeout(r, 300));
      return true;
    }
  } catch {}

  const targetPid = existing.pid || findPidOnPort(PORT);
  if (targetPid && targetPid !== process.pid) {
    try {
      process.kill(targetPid, 'SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
      return true;
    } catch {}
  }
  return false;
}

let retriedAfterReplace = false;

server.on('error', async (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EADDRINUSE') {
    console.error(`❌ [Git Bridge] Failed to start on http://${HOST}:${PORT}: ${err.message}`);
    process.exit(1);
  }

  const existing = await probeExistingBridge();
  if (existing?.bridge === 'slottd-briefcase') {
    console.log(`ℹ️ [Git Bridge] SlottD Briefcase is already providing the bridge on http://${HOST}:${PORT} — reusing it.`);
    process.exit(0);
  }

  if (existing?.bridge === 'slottd-git-bridge') {
    const stalePid = existing.pid || findPidOnPort(PORT);
    if (STRICT_MODE || retriedAfterReplace) {
      console.error(
        `❌ [Git Bridge] A stale slottd-git-bridge process${stalePid ? ` (PID ${stalePid})` : ''} is already listening on http://${HOST}:${PORT}.` +
        (stalePid ? ` Stop it with: kill ${stalePid}` : '')
      );
      process.exit(1);
    }

    console.log(`♻️ [Git Bridge] Replacing stale slottd-git-bridge${stalePid ? ` (PID ${stalePid})` : ''} on http://${HOST}:${PORT}...`);
    retriedAfterReplace = true;
    const replaced = await replaceStaleBridge(existing);
    if (replaced) {
      server.listen(PORT, HOST);
      return;
    }

    console.error(
      `❌ [Git Bridge] Could not stop stale slottd-git-bridge${stalePid ? ` (PID ${stalePid})` : ''} on port ${PORT}.` +
      (stalePid ? ` Please run: kill ${stalePid}` : '')
    );
    process.exit(1);
  }

  const unknownPid = findPidOnPort(PORT);
  console.error(
    `❌ [Git Bridge] Port ${PORT} is already in use by another process${unknownPid ? ` (PID ${unknownPid})` : ''}. Refusing to start.`
  );
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`🔌 SlottD Universal Git Bridge active on http://${HOST}:${PORT} (PID ${process.pid})`);
  console.log(`   Target Content Repository: ${defaultNeutralRepo}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
