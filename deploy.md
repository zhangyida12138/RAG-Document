# 已部署服务器的版本更新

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

## 2. 上传两个文件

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
tar -xzf "$FILE" -C "$NEW" &&
install -m 600 "$OLD/.env" "$NEW/infra/tencent/.env"
~~~

确认校验显示 OK 且解压和复制成功。仅解压自己生成的包。新目录避免旧代码残留。原目录、配置和历史压缩包都保留。

## 4. 旧服务在线时准备镜像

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
dc build api && dc build web
~~~

必须看到两个旧镜像 ID 且两次构建成功。构建失败时旧容器仍可继续运行。检查磁盘、网络和构建日志后重试。不要清除回退镜像。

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
