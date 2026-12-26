# NH Archive

[![Build and publish](https://github.com/Dormiveglia0/nhentai-archive/actions/workflows/ci.yml/badge.svg)](https://github.com/Dormiveglia0/nhentai-archive/actions/workflows/ci.yml)

自托管的漫画收藏与阅读应用。把本地归档和挂载网盘整理成自己的媒体库，在浏览器中搜索、阅读和管理。

[查看 v0.5.0 发布说明](https://github.com/Dormiveglia0/nhentai-archive/releases/tag/v0.5.0) · [安装](#安装) · [添加作品](#添加作品) · [更新与备份](#更新与备份)

## v0.5.0 新增数据源

发现页可以在 nhentai 和 E-Hentai 之间切换。E-Hentai 支持关键词、标签和作品链接检索，提供详情预览、在线阅读、阅读历史和下载入库。整理页可以手动匹配并确认 E-Hentai 元数据。

在设置的连接页可以配置可选的账号 Cookie 和代理。启用 ExHentai 需要有效的账号与对应权限。请妥善保护数据目录和备份，切勿公开 Cookie。远端访问受站点配额限制，直接下载单页上限为 32 MiB。

升级前请备份数据目录和 Compose 配置。首次启动会添加作品关联字段、远端缓存表和阅读会话表，并更新阅读统计视图。

## 从收藏到阅读

- **我的库** 支持文字与标签组合搜索。添加或移除标签时保留关键词，也可以按作者合并、手动分组，或使用随机排序浏览收藏。
- **发现** 支持按标签包含或排除作品，可直接阅读、加入下载队列或订阅创作者。
- **阅读历史** 汇集本地与远端阅读记录。打开历史条目可从上次页码继续，阅读器支持单页与连续阅读，连续模式可在 50% 至 400% 之间缩放。
- **整理与词典** 可以对照封面审批刮削结果、编辑元数据、管理译名和别名。
- **文件与统计** 可查看媒体库扫描进度、清理缓存，并按周期查看阅读时长和馆藏分布。

## 安装

需要 Docker 和 Docker Compose v2。以下命令使用随主分支更新的 `latest` 镜像。

```bash
mkdir nh-archive && cd nh-archive
curl -fsSL https://raw.githubusercontent.com/Dormiveglia0/nhentai-archive/main/compose.yaml -o compose.yaml
docker compose pull
docker compose up -d --wait
```

访问 **http://localhost:4349**，首次打开设置访问密码。远端搜索与刮削所需的 API 配置在应用设置中填写。

如果拉取镜像提示需要授权，先运行 `docker login ghcr.io`，使用具有包读取权限的 GitHub 账号和 token 登录。

要固定使用本次发布的版本，将 `compose.yaml` 中的 `image` 改为 `ghcr.io/dormiveglia0/nhentai-archive:0.5.0`，再执行拉取和启动命令。

### 用 Nginx 提供 HTTPS

如果 Nginx 与 Docker 在同一台主机，且只需要通过域名访问，将 Compose 端口映射改为 `127.0.0.1:4349:8000`。先在本机完成密码设置，再把以下内容放入已配置域名和证书的 HTTPS `server` 块。

```nginx
location / {
    proxy_pass http://127.0.0.1:4349;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 2050m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

应用限制单个文件为 2 GiB，示例给代理预留了 2 MiB 余量。执行 `nginx -t` 检查配置，重载后通过域名访问 `/api/health`，应返回 `{"status":"ok"}`。

## 添加作品

**网页上传**：在“我的库”点击“上传”，选择 ZIP 或 CBZ 和目标媒体库。ZIP 自动保存为 CBZ。开启自动刮削后会展示匹配候选，由你确认；也可自行搜索作品名、ID，或手动填写元数据。单个文件最大 2 GiB。

**已有目录**：将目录挂载到容器，再在“文件 → 媒体库”中添加容器内路径。例如在 Compose 的 `volumes` 中增加：

```yaml
- /path/to/comics:/media/comics
```

随后添加 `/media/comics`。只需读取的目录可以在卷映射末尾加 `:ro`。

**rclone / 网络存储**：选择“挂载目录”。该模式使用定时检查、读取超时和阅读缓存适配远端存储；存入作品、回写 CBZ、删除源文件分别授权，默认保护已有文件。开启删除后，确认删除会移除挂载目录中的原文件。

默认下载位置在媒体库标题旁选择。rclone 请先在宿主机挂载，再启动容器；应用显示存入完成后，网盘上传仍由 rclone 处理。

扫描进度和操作记录在“文件 → 媒体库”查看；需要人工确认的匹配集中到“整理 → 刮削审批”。审批时可查看当前封面，绑定后保留远端资料；手动编辑支持来源对照、词典补全和语言多选。

**以图匹配**：整理页的刮削支持封面相似度、“封面搜图”和“随机内页”。搜图会将一张压缩图片上传至 [SoutuBot](https://soutubot.moe/)，用于定位 nhentai 作品；搜图得分仅供参考，应用前仍可核对版本及字段。

**作品分组**：在我的库批量选择作品后创建分组，点击“打开分组”查看、添加或移出作品；解散分组后各作品仍保留。切换“作品展示”为“按作者合并”可归拢同作者作品，合作作品按相同作者组合归组。封面首次加载时随机选择一张后固定；卡片显示作品总数，标签后的数字表示包含该标签的作品数。

## 更新与备份

在现有 Compose 目录执行以下命令。使用 `latest` 会跟随主分支更新，固定版本时请先把镜像标签改为目标版本。

```bash
docker compose pull
docker compose up -d --wait
```

数据保存在 `data/`，更新或重建容器不会清空。备份时先停止服务，完整复制 `data/` 后再启动；外部媒体目录需要另外备份。数据库包含配置和访问凭据，请私下保存备份。

封面与缩略图用于本地快速浏览，阅读缓存可在存储设置中管理；它们都保存在应用数据目录，不会散落到挂载媒体库中。

## 开发

技术栈：React、FastAPI、SQLite。需要 Node.js 22 和 Python 3.11。

```bash
git clone https://github.com/Dormiveglia0/nhentai-archive.git nhentai-dev
cd nhentai-dev
python3 -m venv .venv
.venv/bin/pip install -r apps/api/requirements-dev.txt
npm --prefix apps/web ci
npm run dev
```

开发页面默认在 `http://127.0.0.1:5173`，使用独立 `.local-data/`。请勿连接正式数据。

开发与维护细节见 [项目地图](docs/PROJECT_MAP.md)、[开发规则](docs/DEVELOPMENT_RULES.md) 和 [当前状态](docs/PROJECT_STATUS.md)。
