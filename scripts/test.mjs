// Runs the web unit tests, the Go tests, and (when available) the Rust tests.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MONITOR_DIR, DESKTOP_DIR, npmCmd, goCmd, hasCommand, run } from './_helpers.mjs';

const results = [];

async function step(name, fn) {
  console.log(`\n▶ ${name}`);
  const code = await fn();
  results.push({ name, code });
  console.log(code === 0 ? `✔ ${name}` : `✘ ${name} failed (exit ${code})`);
}

await step('Vitest (apps/web)', async () => (await run(npmCmd, ['run', 'test', '--workspace', '@house-network/web'])).code);

await step('go test (services/monitor)', async () => {
  if (!hasCommand(goCmd, ['version'])) {
    console.error('Go toolchain not found.');
    return 1;
  }
  return (await run(goCmd, ['test', './...'], { cwd: MONITOR_DIR })).code;
});

const cargoToml = path.join(DESKTOP_DIR, 'src-tauri', 'Cargo.toml');
if (existsSync(cargoToml) && hasCommand('cargo', ['--version'])) {
  await step('cargo test (apps/desktop)', async () =>
    (await run('cargo', ['test', '--manifest-path', path.join('apps', 'desktop', 'src-tauri', 'Cargo.toml')])).code,
  );
} else {
  console.log('\n(skipping cargo test: Rust toolchain or apps/desktop not present)');
}

console.log('\nSummary:');
for (const r of results) console.log(`  ${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name}`);
if (results.some((r) => r.code !== 0)) process.exit(1);
