// Runs every static check: TypeScript, ESLint, gofmt, go vet (and Rust fmt if available).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MONITOR_DIR, DESKTOP_DIR, npmCmd, goCmd, hasCommand, run } from './_helpers.mjs';

const results = [];

async function step(name, fn) {
  console.log(`\n▶ ${name}`);
  const started = Date.now();
  const code = await fn();
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  results.push({ name, code });
  console.log(code === 0 ? `✔ ${name} (${secs}s)` : `✘ ${name} failed (exit ${code})`);
}

await step('TypeScript (apps/web)', async () => (await run(npmCmd, ['run', 'typecheck', '--workspace', '@house-network/web'])).code);
await step('ESLint (apps/web)', async () => (await run(npmCmd, ['run', 'lint', '--workspace', '@house-network/web'])).code);

let gofmtOk = true;
await step('gofmt (services/monitor)', async () => {
  if (!hasCommand(goCmd, ['version'])) return 1;
  const res = spawnSync('gofmt', ['-l', '.'], { cwd: MONITOR_DIR, encoding: 'utf8' });
  const files = (res.stdout || '').trim();
  if (files) {
    console.error(`These Go files are not formatted with gofmt:\n${files}`);
    gofmtOk = false;
    return 1;
  }
  return res.status ?? 0;
});

await step('go vet (services/monitor)', async () => {
  if (!hasCommand(goCmd, ['version'])) return 1;
  return (await run(goCmd, ['vet', './...'], { cwd: MONITOR_DIR })).code;
});

const cargoToml = path.join(DESKTOP_DIR, 'src-tauri', 'Cargo.toml');
if (existsSync(cargoToml) && hasCommand('cargo', ['--version'])) {
  await step('cargo check (apps/desktop)', async () =>
    (await run('cargo', ['check', '--manifest-path', path.join('apps', 'desktop', 'src-tauri', 'Cargo.toml')])).code,
  );
} else {
  console.log('\n(skipping cargo check: Rust toolchain or apps/desktop not present)');
}

const failed = results.filter((r) => r.code !== 0);
console.log('\nSummary:');
for (const r of results) console.log(`  ${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name}`);
if (failed.length > 0 || !gofmtOk) process.exit(1);
