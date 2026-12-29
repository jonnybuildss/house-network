// Runs the Tauri desktop app in dev or build mode.
//   node scripts/desktop.mjs dev
//   node scripts/desktop.mjs build [-- <extra tauri CLI args>]
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, DESKTOP_DIR, IS_WIN, run, runOrExit } from './_helpers.mjs';

const mode = process.argv[2];
if (mode !== 'dev' && mode !== 'build') {
  console.error('usage: node scripts/desktop.mjs <dev|build> [-- extra tauri args]');
  process.exit(2);
}

if (!existsSync(path.join(DESKTOP_DIR, 'src-tauri', 'Cargo.toml'))) {
  console.error('apps/desktop is missing; the desktop shell has not been created yet.');
  process.exit(1);
}

const webOut = path.join(ROOT, 'apps', 'web', 'out');
if (mode === 'build' || !existsSync(webOut)) {
  console.log(`Building the web export for the desktop app (${mode === 'build' ? 'production' : 'dev fallback'})…`);
  await runOrExit(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')]);
}

console.log('Building the Go sidecar binary for Tauri…');
await runOrExit(process.execPath, [path.join(ROOT, 'scripts', 'build-sidecar.mjs')]);

const extra = process.argv.slice(3).filter((a) => a !== '--');
const tauriBin = path.join(ROOT, 'node_modules', '.bin', IS_WIN ? 'tauri.cmd' : 'tauri');
const tauriCmd = existsSync(tauriBin) ? tauriBin : IS_WIN ? 'npx.cmd' : 'npx';
const tauriPrefix = existsSync(tauriBin) ? [] : ['tauri'];

const { code } = await run(tauriCmd, [...tauriPrefix, mode, ...extra], {
  cwd: DESKTOP_DIR,
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
});
process.exit(code);
