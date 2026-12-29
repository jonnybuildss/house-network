// Shared helpers for the repository scripts. No third-party dependencies.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MONITOR_DIR = path.join(ROOT, 'services', 'monitor');
export const WEB_DIR = path.join(ROOT, 'apps', 'web');
export const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');
export const IS_WIN = process.platform === 'win32';
export const npmCmd = IS_WIN ? 'npm.cmd' : 'npm';
export const goCmd = IS_WIN ? 'go.exe' : 'go';
export const exeSuffix = IS_WIN ? '.exe' : '';

/** Returns true when a command can be executed. */
export function hasCommand(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, { stdio: 'ignore' });
  return !res.error && res.status === 0;
}

/** Run a command in the foreground and resolve with its exit code. */
export function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: IS_WIN,
      ...opts,
    });
    child.on('error', (err) => {
      console.error(err.message);
      resolve({ code: 1 });
    });
    child.on('exit', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0) }));
  });
}

/** Run a command and exit the script when it fails. */
export async function runOrExit(cmd, args, opts = {}) {
  const { code } = await run(cmd, args, opts);
  if (code !== 0) process.exit(code);
}

/** App version from the root package.json. */
export function appVersion() {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}
