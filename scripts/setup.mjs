// Checks prerequisites and prepares local dependencies.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, MONITOR_DIR, npmCmd, goCmd, hasCommand, runOrExit } from './_helpers.mjs';

let failed = false;

function ok(msg) {
  console.log(`  ok   ${msg}`);
}
function warn(msg) {
  console.log(`  warn ${msg}`);
}
function fail(msg) {
  console.error(`  FAIL ${msg}`);
  failed = true;
}

console.log('House Network setup\n');

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor >= 20) ok(`Node.js ${process.versions.node}`);
else fail(`Node.js 20 or newer is required (found ${process.versions.node})`);

const hasGo = hasCommand(goCmd, ['version']);
if (hasGo) {
  ok('Go toolchain found (required for the local monitoring service)');
} else {
  fail('Go 1.22 or newer is required. Install it from https://go.dev/dl/ and run setup again.');
}

const hasCargo = hasCommand('cargo', ['--version']);
if (hasCargo) ok('Rust/Cargo found (desktop app can be built with npm run desktop:build)');
else warn('Rust/Cargo not found. The web app and local service work without it; install Rust from https://rustup.rs to build the desktop app.');

const hasRustc = hasCommand('rustc', ['--version']);
if (hasCargo && !hasRustc) warn('rustc was not found on PATH; install the Rust toolchain from https://rustup.rs.');

if (!existsSync(path.join(ROOT, 'node_modules'))) {
  console.log('\nInstalling npm dependencies…');
  await runOrExit(npmCmd, ['install'], { cwd: ROOT });
} else {
  ok('npm dependencies are installed');
}

if (hasGo) {
  console.log('\nDownloading Go modules…');
  await runOrExit(goCmd, ['mod', 'download'], { cwd: MONITOR_DIR });
  ok('Go modules are ready');
}

if (failed) {
  console.error('\nSetup incomplete. Fix the items marked FAIL and run `npm run setup` again.');
  process.exit(1);
}

console.log('\nReady.\n');
console.log('  npm run dev             start the local service (127.0.0.1:8787) and the web UI (http://localhost:3000)');
console.log('  npm run build           build the Go service and the static web export');
console.log('  npm start               serve the built UI from the Go service on http://127.0.0.1:8787');
console.log('  npm run desktop:dev     run the Tauri desktop app in development');
console.log('  npm run desktop:build   package the Tauri desktop app with its bundled service');
console.log('  npm run test            run the frontend and Go test suites');
console.log('  npm run lint            typecheck, lint, gofmt and go vet');
