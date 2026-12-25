import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';

const target = process.argv[2];
if (process.argv.length !== 3 || !target || /^-|\s/.test(target)) {
  console.error('用法：node scripts/deploy-connect.mjs ubuntu@服务器地址');
  process.exit(1);
}
const version = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
  encoding: 'utf8',
}).slice(0, 12);
const file = `ragdoc-${version}.tar.gz`;
const path = 'dist/' + file;
const archive = readFileSync(path);
const digest = createHash('sha256').update(archive).digest('hex');
if (readFileSync(path + '.sha256', 'utf8').trimEnd() !== `${digest}  ${file}`) {
  throw new Error('本地校验失败，请重新运行 npm run deploy:pack');
}

// Keep SSH attached to the terminal for interactive authentication and Bash.
// The remote end of the reverse tunnel is a private Unix socket, not a TCP port.
const socket = '/tmp/ragdoc-' + randomBytes(16).toString('hex') + '.sock';
const route = '/' + randomBytes(32).toString('hex');
let available = true;
const server = createServer((request, response) => {
  if (!available || request.method !== 'GET' || request.url !== route) {
    response.writeHead(404).end();
    return;
  }
  available = false;
  response.writeHead(200, { 'Content-Length': archive.length }).end(archive);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const command = `
set -e
cd "$HOME"
(
  umask 077
  tmp=$(mktemp -d "$HOME/.ragdoc-upload.XXXXXXXX")
  trap 'rm -f -- "$tmp/${file}" "$tmp/${file}.sha256" "${socket}"; rmdir -- "$tmp"' EXIT
  cd "$tmp"
  curl -fsS --noproxy '*' --unix-socket '${socket}' 'http://localhost${route}' -o '${file}'
  printf '%s\\n' '${digest}  ${file}' > '${file}.sha256'
  sha256sum -c '${file}.sha256'
  mv -fT '${file}' "$HOME/${file}"
  mv -fT '${file}.sha256' "$HOME/${file}.sha256"
  cd "$HOME"
)
echo 'VERSION=${version}'
exec bash -l
`;
console.log(`上传 ${file}，校验通过后进入服务器终端`);
try {
  const ssh = spawn('ssh', [
    '-t', '-o', 'ExitOnForwardFailure=yes',
    '-R', `${socket}:127.0.0.1:${server.address().port}`, target, command,
  ], { stdio: 'inherit' });
  const [code] = await once(ssh, 'exit');
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
