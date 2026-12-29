// Builds the Go monitoring service as a Tauri sidecar binary with the target
// triple suffix that Tauri expects: house-network-monitor-<triple><ext>.
//
// By default the host triple is detected from rustc. Set HN_TARGET_TRIPLE to
// cross-compile (for example x86_64-pc-windows-msvc, aarch64-apple-darwin,
// x86_64-unknown-linux-gnu).
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MONITOR_DIR, DESKTOP_DIR, goCmd, appVersion, runOrExit } from './_helpers.mjs';

function hostTriple() {
  const res = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  const match = /host:\s*(\S+)/.exec(res.stdout || '');
  if (match) return match[1];
  // Fallback when rustc is not installed.
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  return `${arch}-unknown-linux-gnu`;
}

function goEnvForTriple(triple) {
  const arch = triple.startsWith('x86_64') ? 'amd64' : triple.startsWith('aarch64') ? 'arm64' : triple.startsWith('i686') ? '386' : null;
  const os = triple.includes('windows') ? 'windows' : triple.includes('apple-darwin') ? 'darwin' : triple.includes('linux') ? 'linux' : null;
  return { arch, os };
}

const triple = process.env.HN_TARGET_TRIPLE || hostTriple();
const { arch, os } = goEnvForTriple(triple);
if (!arch || !os) {
  console.error(`Unsupported target triple: ${triple}`);
  process.exit(1);
}

const ext = os === 'windows' ? '.exe' : '';
const outDir = path.join(DESKTOP_DIR, 'src-tauri', 'binaries');
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `house-network-monitor-${triple}${ext}`);
const version = appVersion();

const hostArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
const hostOs = process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'windows' : 'linux';
const cross = arch !== (hostArch === 'aarch64' ? 'arm64' : 'amd64') || os !== hostOs;

console.log(`Building Go sidecar for ${triple} → ${out}`);
await runOrExit(
  goCmd,
  ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${version}`, '-o', out, './cmd/monitor'],
  {
    cwd: MONITOR_DIR,
    env: { ...process.env, ...(cross ? { GOOS: os, GOARCH: arch, CGO_ENABLED: '0' } : {}) },
  },
);
