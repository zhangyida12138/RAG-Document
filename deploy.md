# 已部署服务器的版本更新

**当前发布中途报错** → 先看第 9 节。已经备份并停服时，保留原 SSH 窗口和变量，不要重新生成时间戳或覆盖旧镜像标签。

**下次正常发布** → 第 1–4 步保持旧站在线，构建并以 node 用户验证新镜像。第 5–7 步停写、备份、迁移、切换和验收。第 8 节用于回退。先提交本次 Dockerfile 修复再打包，已上传的旧包不会自动更新。

适用于单机 Linux、Docker Compose v2、MySQL 8.4、Caddy 和仓库的 infra/tencent 配置。每次按顺序操作。上传压缩包不会改变正在运行的网站。第 5 步开始短暂停服，提前通知用户等到显示已保存再关闭页面。

## 1. 本地检查并打包（Windows PowerShell）

在项目根目录执行。每条成功后再执行下一条。

~~~powershell
git status --short
npm run typecheck
npm test
npm run build:web
~~~

检查并提交本次要上线的代码，包括新文件和数据库迁移。不要提交密钥。再执行

~~~powershell
npm run deploy:pack
~~~

命令使用 Git HEAD，在 dist 下生成带 12 位提交号的源码包及 SHA-256 校验文件。发布路径有未提交改动时默认中止。只有明确要发布上一次提交时才用 `npm run deploy:pack -- --committed-only`。打包不会上传文件或修改服务器。

## 2. 上传并登录服务器（两种方式选一种）

### 2.1 扫码登录时推荐使用单连接

第 1 步打包成功后，在项目根目录的 PowerShell 执行，替换用户名和地址。也可以使用 SSH 配置中的主机别名。

~~~powershell
node scripts/deploy-connect.mjs ubuntu@你的服务器IP
~~~

脚本只启动一次 SSH。如果每条连接要求扫码一次，整个步骤只需扫一次。看到压缩包校验 OK、`VERSION=...` 和服务器提示符后，留在当前窗口直接做第 3 步，把打印的版本号填入 VERSION。无需再执行 scp 或 ssh。

脚本先核对当前 HEAD 的本地包和校验文件，再通过 SSH 反向转发的临时 Unix 套接字传输压缩包。服务器按本地摘要生成同名 .sha256 文件，校验成功后将两份文件放入家目录，替换同版本文件。需要服务器允许远程 Unix 套接字转发，并有支持 `--unix-socket` 的 curl。若提示 `remote port forwarding failed` 或传输失败，改用 2.2。若单独执行 ssh 就要求扫两次，需检查登录网关和服务器的认证流程。

### 2.2 分开上传和登录（兼容方式）

下方 scp 和 ssh 各建一次连接，可能分别要求扫码。

替换 SSH 地址。也可以用已有文件管理工具把两个文件传到同一个 SSH 用户的家目录。无需删除旧包。

~~~powershell
$server = "ubuntu@你的服务器IP"
$version = (git rev-parse HEAD).Substring(0,12)
$file = "ragdoc-$version.tar.gz"
scp "dist/$file" "dist/$file.sha256" "${server}:~/"
ssh $server
~~~

## 3. 确认原部署，解压到新目录

以下使用服务器 Bash，同一次更新保持同一个终端。每段成功后再继续。失败时先排查，尤其不要在备份失败后继续迁移。

~~~bash
docker compose ls
docker ps --format 'table {{.Names}}\t{{.Status}}'
df -h "$HOME" /var/lib/docker
docker system df
ls -lh ~/ragdoc-*.tar.gz*
~~~

从 compose ls 读取现有项目名称和配置文件路径。下方修改前三行，OLD 指向旧 compose.yaml 所在目录。第二次更新开始，它通常是上次新建的版本目录下的 infra/tencent。不要使用根目录开发配置。

~~~bash
PROJECT=ragdoc-prod
OLD=/opt/rag-document/infra/tencent
VERSION=替换成此次12位提交号
umask 077
set -o pipefail
BASE="$HOME/ragdoc-deploy"
FILE="ragdoc-$VERSION.tar.gz"
STAMP=$(date +%Y%m%d-%H%M%S)
NEW="$BASE/releases/$VERSION-$STAMP"
BACKUP="$BASE/backups/$STAMP"
old() { docker compose -p "$PROJECT" --env-file "$OLD/.env" -f "$OLD/compose.yaml" "$@"; }
test -s "$OLD/.env" && old ps
~~~

必须看到原来运行中的 mysql、api、web。若使用外部环境文件、额外 Compose 覆盖文件或不同的服务名，先核实实际启动参数再调整。始终沿用同一项目名称、数据库卷和证书卷。不要执行 `docker compose down -v`，不要重置数据库密码。

~~~bash
cd "$HOME"
sha256sum -c "$FILE.sha256" && mkdir -p "$NEW" "$BACKUP" &&
(umask 022 && tar -xzf "$FILE" -C "$NEW") &&
install -m 600 "$OLD/.env" "$NEW/infra/tencent/.env"
~~~

确认校验显示 OK 且解压和复制成功。仅解压自己生成的包。新目录避免旧代码残留。原目录、配置和历史压缩包都保留。

## 4. 停服前构建和验证

### 4.1 核对配置并保留旧镜像（每次发布只做一次）

上一步只在解压源码的子进程里使用 022。发布目录和备份仍受 077 保护，生产 .env 保持 600。不要对整个服务器目录递归开放权限。

~~~bash
cd "$NEW/infra/tencent"
dc() { docker compose -p "$PROJECT" --env-file "$NEW/infra/tencent/.env" -f "$NEW/infra/tencent/compose.yaml" "$@"; }
dc config --quiet && dc ps
diff -u "$OLD/compose.yaml" compose.yaml
ls -1 ../mysql
~~~

diff 有差异时返回 1 属正常情况。核对新增变量、卷映射与服务名，检查新增 SQL 是否兼容旧应用。若有删除列、重写数据等操作，先在隔离库演练恢复与回退。下面给正在运行的镜像加标签，记录旧目录。

~~~bash
printf '%s\n' "$OLD" > "$BACKUP/previous-dir"
for service in api web; do
  image=$(docker inspect -f '{{.Image}}' "$(old ps -q "$service")") &&
  docker image tag "$image" "ragdoc-rollback-$service:$STAMP" || break
done
docker image inspect "ragdoc-rollback-api:$STAMP" "ragdoc-rollback-web:$STAMP" --format '{{.Id}}'
~~~

### 4.2 构建新镜像（可重试）

确认上一步输出两个旧镜像 ID。以下命令都在新版本的 infra/tencent 目录运行。

~~~bash
dc build api && dc build web
~~~

### 4.3 验证新镜像的运行权限（不连接数据库）

~~~bash
dc run --rm --no-deps api sh -ec '
  test "$(id -un)" = node
  npm pkg get name
  for file in package.json apps/server/package.json apps/server/src/index.ts apps/server/src/scripts/migrate.ts infra/mysql/*.sql; do
    test -r "$file" || { echo "无法读取 $file"; exit 1; }
  done
  test -w logs
  echo "API 权限检查通过"
'
~~~

两次构建都成功且看到“API 权限检查通过”才进入第 5 步。失败时保留旧容器和回退镜像，按第 9 节处理。

## 5. 暂停写入，备份并校验

确认用户已保存，暂停其他写入程序。这里只停止前后端，保持 MySQL 运行。

~~~bash
old stop web api
old ps
~~~

~~~bash
old exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump -u"$MYSQL_USER" --no-tablespaces --set-gtid-purged=OFF --single-transaction --quick --hex-blob --skip-lock-tables "$MYSQL_DATABASE"' |
  gzip > "$BACKUP/db.sql.gz.partial" &&
gzip -t "$BACKUP/db.sql.gz.partial" &&
mv "$BACKUP/db.sql.gz.partial" "$BACKUP/db.sql.gz" &&
ls -lh "$BACKUP/db.sql.gz"
~~~

只有最后显示正式文件且大小合理才继续。失败时执行 `old start api web` 恢复原容器。将备份安全复制到另一台机器，并单独保管生产配置。gzip 校验只验证压缩文件完整性，恢复能力需在隔离空库验证。

## 6. 执行迁移，切换前后端

~~~bash
dc run --rm --no-deps api npm run migrate
~~~

迁移脚本按文件名跳过已应用的 SQL。任何迁移报错都先停止，MySQL 部分结构变更可能已经生效。成功后执行

~~~bash
dc up -d --no-deps --no-build --wait api &&
dc up -d --no-deps --no-build --wait web
~~~

## 7. 验收并记录

~~~bash
dc ps
dc logs --tail=50 api web
DOMAIN=$(dc exec -T web printenv DOMAIN)
curl -fsS "https://$DOMAIN/api/health"
printf '版本 %s\n部署目录 %s\n备份 %s\n' "$VERSION" "$NEW" "$BACKUP"
~~~

确认 mysql、api 健康，web 运行，公网健康检查成功。浏览器强制刷新，登录旧账号，打开已有正文和画板。用两个窗口编辑测试文档，确认能同步，等到已保存后刷新复读。确认本次更新的功能生效。保留最近可用的旧目录、镜像与异机备份，定期检查磁盘。下一次从第 1 步开始。

## 8. 失败回退

- 停服前构建失败可直接排查，线上容器未被替换。
- 停服后尚未迁移且未替换容器，执行 `old start api web`。
- 迁移后仅当数据库仍兼容旧应用时，使用下方旧镜像回退。若终端已关闭，重新设置 PROJECT、BASE、STAMP、BACKUP 和 OLD，并重新定义第 3 步的 old 函数。STAMP 是本次备份目录名，OLD 可从该目录的 previous-dir 读取。

~~~bash
cat > "$BACKUP/rollback.yaml" <<EOF
services:
  api:
    image: ragdoc-rollback-api:$STAMP
  web:
    image: ragdoc-rollback-web:$STAMP
EOF
old -f "$BACKUP/rollback.yaml" up -d --no-deps --no-build --pull never --wait api web
old ps
old logs --tail=50 api web
~~~

重新执行公网和浏览器验收。记录本次使用的覆盖文件。下一次发布前核对实际运行镜像。若数据库不兼容或迁移中断，保持暂停写入，保留现库和错误日志，先在独立数据库恢复备份并核对账号、权限、目录、正文和画板，再决定修复迁移或切换数据库。直接覆盖生产库可能丢失备份后的新数据。

## 9. 发布中断后从哪里继续

### 9.1 先确认当前阶段

在原 SSH 窗口执行。不要重复给旧镜像打标签。

~~~bash
type dc old
printf '新目录 %s\n旧目录 %s\n备份 %s\n' "$NEW" "$OLD" "$BACKUP"
dc ps -a
~~~

- 构建时出现 ECONNRESET 或缺少 node-linux-x64，旧站仍在运行时直接处理 9.2。
- npm 报 EACCES，明确无法打开 /app/package.json 时，这次 npm 尚未启动迁移脚本。若旧容器只被停止、尚未替换且此前没有执行过变更，可用 `old start api web` 先恢复网站。恢复写入后重新做第 5 步，先将原备份另存，避免覆盖。
- 若 SQL 已开始执行或不确定数据库状态，先核查迁移日志与 schema_migrations，按第 8 节判断兼容性。不要盲目启动旧版。
- SSH 重连后若提示 dc 或 old 未定义，按 9.3 恢复变量。

### 9.2 修复旧发布包（仅适用于本次旧版单行 RUN）

镜像已提供 Node 24。旧版安装开发依赖 node 时还会下载 node-linux-x64，网络中断会导致安装失败。源码以 077 解压时，容器内 root 复制的文件也可能只有所有者可读。新版 Dockerfile 已处理这两项。先查看当前文件。

~~~bash
cd "$NEW/infra/tencent"
cat -n Dockerfile
~~~

如果已经有多行 RUN 和 USER node 后的权限检查，跳过下面的修改，直接回到 4.2。旧包需要修改时，先备份、统一换行，再替换原 npm 安装行。这样也能处理之前已经添加 npm pkg delete 的版本。CRLF 或行尾空格都可能使原来的精确匹配失效。

~~~bash
cp -n Dockerfile Dockerfile.before-fix &&
sed -i 's/\r$//' Dockerfile &&
sed -i '/^RUN .*npm ci /c\RUN npm pkg delete devDependencies.node && chmod -R a+rX package*.json tsconfig.base.json apps packages infra && npm ci --no-audit --no-fund && mkdir -p logs && chown node logs' Dockerfile
cat -n Dockerfile
~~~

核对安装行包含 npm pkg delete、chmod 和 npm ci，且在 USER node 前。若没有变化，停止并检查文件。不要用 root 运行迁移或应用。回到 4.2 和 4.3。其他包仍报 ECONNRESET 时，检查构建网络、DNS 和 npm 仓库连通性，网络恢复后重试。无需关闭 TLS 校验。

若旧服务从备份后一直停写且原备份已校验，检查通过后直接从第 6 步继续。若恢复过写入，先换一个备份文件夹，再从第 5 步开始，保留原时间戳目录供回退。

~~~bash
BACKUP="$BASE/backups/$STAMP/retry-$(date +%H%M%S)"
mkdir -p "$BACKUP" && printf '%s\n' "$OLD" > "$BACKUP/previous-dir"
~~~

### 9.3 SSH 断开后恢复本次发布上下文

仅在需要续接时执行。按实际目录替换项目名、版本号和原时间戳。若已做过二次备份，另核对最新备份路径。

~~~bash
PROJECT=ragdoc-prod
VERSION=f0fbcfeee853
STAMP=20261224-152942
BASE="$HOME/ragdoc-deploy"
NEW="$BASE/releases/$VERSION-$STAMP"
BACKUP="$BASE/backups/$STAMP"
OLD=$(cat "$BACKUP/previous-dir")
umask 077
set -o pipefail
old() { docker compose -p "$PROJECT" --env-file "$OLD/.env" -f "$OLD/compose.yaml" "$@"; }
dc() { docker compose -p "$PROJECT" --env-file "$NEW/infra/tencent/.env" -f "$NEW/infra/tencent/compose.yaml" "$@"; }
test -s "$OLD/.env" && test -s "$NEW/infra/tencent/.env" && cd "$NEW/infra/tencent" && dc ps -a
~~~

确认目录、容器和备份属于同一次发布，再按 9.1 判断继续位置。
