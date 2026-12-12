import { spawn } from 'node:child_process';

const start = (cwd, ...args) => spawn(process.execPath, args, { cwd, stdio: 'inherit' });
const api = start('apps/server', '--env-file=../../.env', '--watch', 'src/index.ts');
const web = start('apps/web', '../../node_modules/vite/bin/vite.js');
function stop() {
  for (const child of [api, web]) if (child.exitCode === null && !child.killed) child.kill();
}
for (const child of [api, web])
  child.on('exit', (code) => {
    if (code) process.exitCode = code;
    stop();
  });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
