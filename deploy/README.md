# Linux 部署与 GitHub 自动更新

仓库：`https://github.com/zuiaishenzi/love-calendar.git`，分支：`main`。
适用于使用 systemd 的 Linux。需要 Bash、Docker Engine、支持 `up --wait` 的 Docker Compose v2+、Git、GNU tar、gzip、GNU coreutils、awk 和 flock。安装参考 [Docker 官方文档](https://docs.docker.com/engine/install/) 和 [Compose 官方文档](https://docs.docker.com/compose/install/linux/)。

## 1. 将本次文件提交到 GitHub

服务器自动更新只能看到 GitHub 已提交的文件。本次新增的 `deploy/`、`.gitattributes` 和 Dockerfile 修改需要先提交；`.env.example`、`.dockerignore`、`.gitignore` 也必须纳入版本控制。不要提交 `.env`、数据库、备份或 SMTP 授权码。

## 2. 在服务器下载与安装

```bash
git clone https://github.com/zuiaishenzi/love-calendar.git
cd love-calendar
sudo bash deploy/install.sh
sudo nano /opt/love-calendar/shared/.env
```

配置文件填写：

```env
QQ_SMTP_USER=你的发件邮箱@qq.com
QQ_SMTP_AUTH_CODE=你的SMTP授权码
PORT=3000
APP_ORIGIN=https://你的域名
COOKIE_SECURE=true
```

不要在命令参数或 Git URL 中填写授权码。`APP_ORIGIN` 必须与最终网页地址一致且不带末尾斜杠。

## 3. 首次部署

```bash
sudo bash /opt/love-calendar/bin/update.sh
```

脚本拉取 main 的最新提交，在隔离镜像中运行测试，通过后构建正式镜像，备份数据并启动服务，等待健康检查成功。首次部署失败不会启用定时更新。

Docker 基础镜像固定为 `node:24-alpine3.23`，避免浮动标签自动切换 Alpine 发行版。安装构建依赖时依次尝试中科大、阿里云和 Alpine 官方 HTTPS 源，网络超时设为15秒；所有源均保留 TLS 和软件包签名验证。若全部失败，需要排查服务器或 Docker 构建网络的 HTTPS/DNS 连通性。`python3/make/g++ (no such package)` 若伴随索引下载错误，通常是软件源不可访问，并非这些包不存在。修复上传 GitHub 后，使用下文的 `update.sh --retry` 重试，无需删除数据库或重装应用。

应用仅监听服务器本机 `127.0.0.1:3000`。配置 Caddy 或现有 Nginx 反向代理后，通过域名访问。Caddy 示例（替换域名）：

```caddyfile
love.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

DNS 指向服务器，防火墙放行80/443，允许出站连接 GitHub、镜像仓库、npm及QQ邮件465端口。安装和验证反向代理后再开启定时更新。如果暂时没有域名，可以使用 SSH 本地转发测试，APP_ORIGIN 设置为 `http://localhost:3000`，COOKIE_SECURE 设置为 false；不要用该配置直接公开HTTP服务。

```bash
ssh -L 3000:127.0.0.1:3000 用户@服务器
```

## 4. 开启自动检查

```bash
sudo systemctl enable --now love-calendar-update.timer
sudo systemctl list-timers love-calendar-update.timer
```

开机约2分钟后检查一次，此后每次检查完成后约5分钟再检查。仅部署 main 新提交；没有更新时不会重启服务。测试/构建失败不影响在线版本，启动失败会恢复升级前数据库及旧镜像。切换期间会短暂不可用。

失败提交不会每5分钟重复部署。修复后推送新提交可自动重试；网络等临时错误已排除而提交未变时运行：

```bash
sudo bash /opt/love-calendar/bin/update.sh --retry
```

GitHub拉取在构建前失败时，下一次检查会重新拉取。没有公网 webhook，无需开放额外入站端口。

## 5. 查看与停止

```bash
# 更新任务日志（构建失败、回滚等）
sudo journalctl -u love-calendar-update.service -n 100 --no-pager
# 已部署的Git提交
sudo cat /opt/love-calendar/current
# 容器健康状态
sudo docker ps --filter label=com.docker.compose.project=love-calendar
# 停止后续自动更新，不停止网页
sudo systemctl disable --now love-calendar-update.timer
```

定时器不会主动发消息，失败记录在 systemd 日志中。

## 数据、升级与恢复边界

- `.env`：`/opt/love-calendar/shared/.env`，仅root读取。
- 数据库及图片：`/opt/love-calendar/shared/data`，归属容器node用户 UID/GID 1000。
- 升级前备份保存在 `/opt/love-calendar/backups/`。更新锁内按文件名中的 UTC 时间从新到旧检查，确认三份通过 gzip 校验且 tar 能读出 data/ 后才删除更早的归档。损坏的较新归档不占三份名额。只处理更新器命名的归档和临时文件，首次运行即生效。需要长期保留的历史快照请先异机保存。归档校验不能替代数据库恢复演练。
- 构建源码保存在 `/opt/love-calendar/releases/`。用 `current` 和 `previous` 记录最近两次成功部署的提交。旧安装缺少上一版记录时，首次成功切换后才清理历史源码和生产镜像。
- 只按完整 SHA 标签清理 `love-calendar` 和 `love-calendar-test` 镜像。跳过所有运行中及已停止容器引用的镜像。不会全局清理 Docker 缓存、卷、网络或其他项目。使用中的旧镜像可暂时超过保留数量。
- 回滚保留失败数据库为 `shared/failed-data-*`，同时恢复停服后生成的完整备份。
- 如需迁移本机已有回忆，应在首次部署前停止本机服务，将原数据目录的完整内容复制到服务器 `shared/data`，设置归属1000:1000。仓库克隆本身不包含个人数据。
- 生产 Compose 由安装脚本复制。成功部署或发现提交未变时，更新器会从该提交刷新两个更新脚本。仅升级更新器时无需覆盖 Compose 或改动其他服务。
- 自动回滚只针对检测到的启动/健康检查失败，不能检测所有功能错误。断电、磁盘故障或外部服务异常可能需要人工恢复。健康检查成功前已发出的邮件无法撤回。
- 私有仓库可在服务器配置只读SSH部署密钥，再将 `/opt/love-calendar/repository` 改为 `git@github.com:zuiaishenzi/love-calendar.git`。预先验证GitHub主机密钥，不关闭SSH主机验证；不要在URL中嵌入令牌。

### 首次启用新版更新保护

先确认服务器配置的 Git 分支已包含新版脚本。若旧版仍在运行，直接让旧版更新一次只会在部署结束后换上新脚本。要让首次更新也受到保护，可在服务器已同步到该提交的源码目录执行下面的命令。安装步骤仅替换更新器，获取锁失败时等待正在执行的更新结束后重试。

```bash
bash -n deploy/update.sh &&
sudo flock -n /opt/love-calendar/update.lock bash -ec '
  install -m 700 deploy/update.sh /opt/love-calendar/bin/update.sh.new
  mv -f /opt/love-calendar/bin/update.sh.new /opt/love-calendar/bin/update.sh
' &&
sudo bash /opt/love-calendar/bin/update.sh --retry
```

根分区完全写满时先确认没有正在运行的更新，清理已知失败的临时备份并检查 `df -h` 和 `df -i`。新脚本在 Git 拉取前先整理备份，即使远端暂时不可用也能释放旧备份空间。

### 空间不足及恢复

构建前根据数据大小、文件数量估算归档和临时还原目录的空间，另留 1 GiB 余量，并检查源码分区至少有 512 MiB。停服前重新估算，要求额外留出 256 MiB。归档写完校验后再检查恢复空间。检查覆盖根分区、项目目录、备份、数据以及本地可见的 Docker 存储目录。构建体积和其他进程的并发写入无法精确预测。

在项目分区实际写入 128 MiB 的 `.rollback-reserve`，失败时优先释放。备份失败直接重启旧服务。新版本健康检查失败时先停下新服务，将备份完整解压到独立目录后才替换数据。部署中断或回滚未完成时会留下 `/opt/love-calendar/recovery-required`，后续任务会停止。核对该文件列出的版本和备份、容器健康、`current` 及数据目录，完成恢复并确认一致后再手动移除标记。不要直接绕过标记。失败数据和人工恢复目录不会自动删除。

本地回归可运行 `bash deploy/test-update.sh`，使用临时目录和模拟 Docker、Git、磁盘统计，不访问真实服务。

本安装器不会安装系统依赖、改防火墙或覆盖已有反向代理配置。若服务器已有同项目容器或3000端口被占用，请先确认迁移方案再执行首次部署。
