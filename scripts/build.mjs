// Builds the static web export and the Go monitoring service binary.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MONITOR_DIR, npmCmd, goCmd, exeSuffix, appVersion, runOrExit } from './_helpers.mjs';

const version = appVersion();

console.log('Building the web UI (static export → apps/web/out)…');
await runOrExit(npmCmd, ['run', 'build', '--workspace', '@house-network/web'], {
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
});

console.log('\nBuilding the Go monitoring service…');
const binDir = path.join(MONITOR_DIR, 'bin');
mkdirSync(binDir, { recursive: true });
const out = path.join(binDir, `house-network-monitor${exeSuffix}`);
await runOrExit(
  goCmd,
  ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${version}`, '-o', out, './cmd/monitor'],
  { cwd: MONITOR_DIR },
);

console.log(`\nBuilt:\n  web UI   apps/web/out\n  service  ${out}`);
console.log('Run `npm start` to serve the UI from the local service on http://127.0.0.1:8787');
