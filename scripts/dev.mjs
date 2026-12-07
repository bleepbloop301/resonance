import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const grouped = process.platform !== 'win32';
const children = [];
let stopping = false;
let killTimer;

function signalChild(child, signal) {
  if (!child.pid) return;
  try {
    // Each process group belongs to this launcher, including Vite's own workers.
    if (grouped) process.kill(-child.pid, signal);
    else if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  } catch (error) {
    if (error.code !== 'ESRCH') console.error('Could not signal a development child process.');
  }
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) signalChild(child, 'SIGTERM');
  killTimer = setTimeout(() => {
    for (const child of children) signalChild(child, 'SIGKILL');
  }, 5_000);
  killTimer.unref();
}

function start(name, file) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))], {
    cwd: root,
    stdio: 'inherit',
    detached: grouped,
  });
  children.push(child);
  child.on('error', () => {
    console.error(`Could not start ${name}.`);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`${name} exited${signal ? ` (${signal})` : ''}; stopping development services.`);
      stop(code ?? 1);
    }
  });
}

process.once('SIGINT', () => stop(130));
process.once('SIGTERM', () => stop(143));
process.once('exit', () => {
  clearTimeout(killTimer);
  for (const child of children) signalChild(child, 'SIGTERM');
});

start('Local agent API', '../server/index.mjs');
start('Vite', '../node_modules/vite/bin/vite.js');
