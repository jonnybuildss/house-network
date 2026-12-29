// Starts the Go monitoring service and the Next.js dev server together.
// Both stop when either one exits or when you press Ctrl+C.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, MONITOR_DIR, IS_WIN, npmCmd, goCmd, hasCommand } from './_helpers.mjs';

if (!hasCommand(goCmd, ['version'])) {
  console.error('Go 1.22+ is required for the local monitoring service. Install it from https://go.dev/dl/ and run `npm run setup`.');
  process.exit(1);
}

const apiPort = process.env.HN_PORT || '8787';
const webPort = process.env.HN_WEB_PORT || '3000';
const token = process.env.HN_TOKEN || randomBytes(24).toString('hex');
const dataDir = process.env.HN_DATA_DIR || path.join(ROOT, '.house-network', 'dev-data');
const apiUrl = `http://127.0.0.1:${apiPort}`;
mkdirSync(dataDir, { recursive: true });

const children = [];
let stopping = false;

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
  }
  // Give children a moment to exit cleanly, then quit.
  setTimeout(() => process.exit(code), 400);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`[dev] starting local monitoring service on ${apiUrl} (data: ${dataDir})`);
const backend = spawn(goCmd, ['run', './cmd/monitor'], {
  cwd: MONITOR_DIR,
  stdio: 'inherit',
  env: {
    ...process.env,
    HN_ADDR: `127.0.0.1:${apiPort}`,
    HN_DATA_DIR: dataDir,
    HN_TOKEN: token,
    HN_WEB_DIR: '',
  },
});
children.push(backend);
backend.on('error', (err) => {
  console.error(`[dev] could not start the monitoring service: ${err.message}`);
  shutdown(1);
});
backend.on('exit', (code) => {
  if (!stopping) {
    console.error(`[dev] monitoring service exited with code ${code ?? 1}`);
    shutdown(code ?? 1);
  }
});

async function waitForHealth() {
  for (let i = 0; i < 120; i += 1) {
    if (stopping) return false;
    try {
      const res = await fetch(`${apiUrl}/api/v1/health`, { signal: AbortSignal.timeout(800) });
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const healthy = await waitForHealth();
if (!healthy) {
  console.error(`[dev] the monitoring service did not answer on ${apiUrl}. Is port ${apiPort} already in use? Set HN_PORT to use another port.`);
  shutdown(1);
  await new Promise((r) => setTimeout(r, 500));
  process.exit(1);
}

console.log(`[dev] starting web UI on http://localhost:${webPort} (API ${apiUrl}, dev token injected)`);
const web = spawn(npmCmd, ['run', 'dev', '--workspace', '@house-network/web', '--', '--port', webPort], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: IS_WIN,
  env: {
    ...process.env,
    NEXT_PUBLIC_HN_API: apiUrl,
    NEXT_PUBLIC_HN_TOKEN: token,
    NEXT_TELEMETRY_DISABLED: '1',
  },
});
children.push(web);
web.on('error', (err) => {
  console.error(`[dev] could not start the web UI: ${err.message}`);
  shutdown(1);
});
web.on('exit', (code) => {
  if (!stopping) {
    console.error(`[dev] web UI exited with code ${code ?? 1}`);
    shutdown(code ?? 1);
  }
});
