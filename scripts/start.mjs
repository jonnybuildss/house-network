// Serves the built web export from the local Go service (single local URL).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, MONITOR_DIR, WEB_DIR, goCmd, exeSuffix, runOrExit } from './_helpers.mjs';

const outDir = path.join(WEB_DIR, 'out');
const bin = path.join(MONITOR_DIR, 'bin', `house-network-monitor${exeSuffix}`);

if (!existsSync(outDir) || !existsSync(bin)) {
  console.log('Build output is missing; running the build first…\n');
  await runOrExit(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')]);
}

const port = process.env.HN_PORT || '8787';
const addr = process.env.HN_ADDR || `127.0.0.1:${port}`;

console.log(`Starting House Network on http://${addr} (Ctrl+C to stop)`);
const child = spawn(bin, [], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    HN_ADDR: addr,
    HN_WEB_DIR: outDir,
  },
});

child.on('error', (err) => {
  console.error(`Could not start ${bin}: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 0));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
