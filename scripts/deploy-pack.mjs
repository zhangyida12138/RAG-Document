import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const paths = ['apps', 'packages', 'infra/mysql', 'infra/tencent',
  'package.json', 'package-lock.json', 'tsconfig.base.json'];
const commit = git('rev-parse', '--verify', 'HEAD');
const changes = git('status', '--porcelain', '--', ...paths);
if (changes) {
  console.warn('以下改动未提交，不会进入发布包：\n' + changes);
  if (!process.argv.includes('--committed-only')) {
    console.error('请先提交发布内容，或明确指定 --committed-only 仅打包 HEAD。');
    process.exit(1);
  }
}
const file = 'ragdoc-' + commit.slice(0, 12) + '.tar.gz';
mkdirSync('dist', { recursive: true });
git('archive', '--format=tar.gz', '--output=dist/' + file, commit, '--', ...paths,
  ':(exclude,glob)**/.env*', ':(exclude,glob)**/*.pem', ':(exclude,glob)**/*.key');
const hash = createHash('sha256').update(readFileSync('dist/' + file)).digest('hex');
writeFileSync('dist/' + file + '.sha256', hash + '  ' + file + '\n');
console.log('发布提交 ' + commit + '\n上传 dist/' + file + ' 和同名 .sha256 文件');
