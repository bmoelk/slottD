import { spawn, type ChildProcess } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function waitForBridgeReady(
  child: ChildProcess,
  healthUrl: string,
  timeoutMs = 8000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      if (child.exitCode !== 0) {
        throw new Error(`Git Bridge exited with code ${child.exitCode}. Aborting dev startup.`);
      }
      // Exit code 0 means Rust Briefcase is already providing the bridge on this port
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (res && res.ok) return;
      throw new Error(`Git Bridge exited cleanly, but ${healthUrl} is not responding.`);
    }

    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(800) });
      if (res.ok) {
        const json = (await res.json()) as { bridge?: string; pid?: number };
        if (json.bridge === 'slottd-briefcase' || (json.bridge === 'slottd-git-bridge' && json.pid)) {
          return;
        }
      }
    } catch {}

    await new Promise((r) => setTimeout(r, 200));
  }

  throw new Error(`Timed out waiting for Git Bridge on ${healthUrl}.`);
}

export async function runDevCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: 'string', default: '8787' },
      'bridge-port': { type: 'string', default: '8788' },
      strict: { type: 'boolean', default: false },
      'no-bridge': { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(`Usage: slottd dev [--port 8787] [--bridge-port 8788] [--strict] [--no-bridge] [--config <path>]

Starts the local SlottD Git Bridge (or detects running Rust Briefcase) and launches wrangler dev.`);
    return 0;
  }

  const workerPort = values.port || '8787';
  const bridgePort = values['bridge-port'] || '8788';
  const bridgeHealthUrl = `http://127.0.0.1:${bridgePort}/health`;

  let bridgeProc: ChildProcess | null = null;
  let wranglerProc: ChildProcess | null = null;
  let shuttingDown = false;

  const cleanup = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const proc of [bridgeProc, wranglerProc]) {
      if (proc && !proc.killed && proc.exitCode === null) {
        try {
          proc.kill('SIGTERM');
        } catch {}
      }
    }
  };

  if (!values['no-bridge']) {
    const cliBin = path.resolve(__dirname, '..', '..', '..', 'bin', 'slottd.js');
    const bridgeArgs = [cliBin, 'bridge', '--port', bridgePort];
    if (values.strict) bridgeArgs.push('--strict');

    bridgeProc = spawn(process.execPath, bridgeArgs, { stdio: 'inherit' });

    try {
      await waitForBridgeReady(bridgeProc, bridgeHealthUrl);
    } catch (err: any) {
      console.error(`❌ [slottd dev] ${err.message}`);
      cleanup();
      return 1;
    }
  }

  const wranglerArgs = ['wrangler', 'dev', '--port', workerPort, '--ip', '127.0.0.1'];
  if (values.config) {
    wranglerArgs.push('-c', values.config);
  }

  return new Promise<number>((resolve) => {
    const onSignal = (code: number) => {
      cleanup();
      resolve(code);
    };
    process.once('SIGINT', () => onSignal(130));
    process.once('SIGTERM', () => onSignal(143));

    wranglerProc = spawn('npx', wranglerArgs, { stdio: 'inherit' });
    wranglerProc.on('exit', (code) => {
      cleanup();
      resolve(code ?? 0);
    });
    wranglerProc.on('error', (err) => {
      console.error(`❌ [slottd dev] Failed to launch wrangler dev: ${err.message}`);
      cleanup();
      resolve(1);
    });
  });
}
