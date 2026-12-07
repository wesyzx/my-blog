# 轨道之外

个人博客，生产分支为 `main`。

## 项目结构

- `app/`、`components/`、`lib/`：Next.js 主站，部署于 EdgeOne。
- `scripts/bundle-data.mjs`：生成内容快照；博文与美食来自 Obsidian，相册合并 Obsidian 和 iPhone 发布到 R2 的相册。`content/about.md` 管理关于页。
- `cloudflare/workouts/`：运动数据 Worker、D1 迁移与测试，是运动页面的数据服务。
- `cloudflare/say/`：Obsidian 说说公开快照与图片的 Worker。
- `cloudflare/images/`：Blog 图片 WebP 转换，以及需要 bearer token 的相册上传/发布接口。
- `cloudflare/gallery/`：从 iPhone 照片相簿发布博客相册的快捷指令生成器。
- `cloudflare/workouts/shortcuts/`：三个正式运动快捷指令及生成器，日常使用见该目录的 README。
- `scripts/import-apple-health.py`：Apple 健康历史数据批量导入工具。
- `docs/`：灯箱说明与保留的主题设计提案。

主站和 Worker 分别部署。旧的 `ios/WorkoutSync` 工程已由快捷指令替代，代码保留在 Git 历史中。

## Cloudflare 上的 vinext 版本

`blog.215320.xyz` 由 `blog-vinext` Worker 提供，与 EdgeOne 上的 `guanyan.me` 独立部署。美食路由和内容不进入 vinext 构建。博文、说说、运动和书架通过同账户 Worker 绑定读取；相册随 vinext 构建更新。

在 Node 22.12+ 或 Node 24 下运行 `npm run build:vinext`。授权 Cloudflare CLI 后，用 `npm run deploy:vinext` 重新构建并发布。运动地图使用构建环境的 `NEXT_PUBLIC_TMAP_KEY`，可选 `NEXT_PUBLIC_TMAP_STYLE_ID`，腾讯地图的 Referer 白名单需包含 `blog.215320.xyz`。

## 本地开发

```bash
npm ci
# 按 .env.example 配置 .env.local
npm run dev
```

开发与构建前会同步内容；内容源暂时不可用时沿用已提交的快照。
美食地图使用浏览器端的 `NEXT_PUBLIC_TMAP_KEY`；修改部署环境后重新部署，修改本地配置后重启服务。

## 验证

```bash
npm run check
npm test
npm run check --prefix cloudflare/workouts
npm test --prefix cloudflare/workouts
npm run check --prefix cloudflare/images
npm test --prefix cloudflare/images
npm test --prefix cloudflare/gallery
npm run build
```

仅验证现有内容快照的生产构建时，使用 `npm run build --ignore-scripts` 跳过内容同步。

运动服务部署、接口与导入说明见 `cloudflare/workouts/README.md`；图片放大交互见 `docs/lightbox.md`。
说说的手机快捷创建、ECS / Cloudflare / EdgeOne 配置与验收见 [说说说明](docs/say.md)。

## 书影音（NeoDB）

书架数据来自 NeoDB（`https://neodb.social`），由 `scripts/sync-neodb-shelf.mjs` 读“读过 / 在读”
书架的公开标记。和说说、博文一样，书架走运行时快照：封面按内容哈希上传到 `shelf.215320.xyz`
后面的 R2，再条件写入一份快照，站点请求时读取，所以同步更新书架不会触发 EdgeOne 构建。
本地写入的 `content/shelf.json` 和 `public/shelf/` 只用于本地开发和 Worker 不可用时的兜底。
NeoDB 提供条目评分、简介和封面，颜色由中文书名哈希生成，没有条目配色字段。详见 [书架说明](docs/shelf.md)。

```bash
# 先在 https://neodb.social/developer/ 生成 Test Access Token（只显示一次）
NEODB_TOKEN=... npm run shelf:sync:neodb
# 合并而不是覆盖，只同步电影
NEODB_TOKEN=... npm run shelf:sync:neodb -- --merge --categories=movie
```

默认只收 `book,movie,tv,music` 四个类别的公开标记（`visibility = 0`），分别对应书架上的
书籍、电影、剧集、音乐；播客、游戏暂不进书架。`--include-hidden` 可收非公开标记；首次迁移建议先用
`--out=/tmp/shelf.json --images=/tmp/covers` 试跑。豆瓣同步脚本已随数据源迁移删除。

每天 01:15、07:15、13:15、19:15（Asia/Shanghai）由 `.github/workflows/shelf-sync.yml` 在 GitHub Actions 上运行，
需要仓库 secret `NEODB_TOKEN`，以及 `SHELF_PUBLISH_TOKEN`（可选 `SHELF_PUBLISH_URL` 变量）；
`--prune` 会顺手删掉已移除条目的封面。工作流带 `--publish`：同步结果直接上传到 Cloudflare，
不提交仓库、不触发 EdgeOne 构建。ECS 不再参与书架同步。

### 手动触发（iPhone 快捷指令）

工作流带 `workflow_dispatch`，除 GitHub App 里的「Run workflow」，也可以用一个三动作的
快捷指令随时触发：

1. GitHub → Settings → Developer settings → Fine-grained tokens，新建只授权 `my-blog`、
   `Actions: Read and write` 的 token。
2. 快捷指令里依次放：
   - 「文本」：粘贴上面的 token；
   - 「获取 URL 内容」：`https://api.github.com/repos/wesyzx/my-blog/actions/workflows/shelf-sync.yml/dispatches`，
     方法 `POST`，头部 `Authorization: Bearer <文本>`、`Accept: application/vnd.github+json`、
     `X-GitHub-Api-Version: 2022-11-28`，请求体 JSON 只有一个 `ref: main`；
   - 「显示结果」：提示已触发。
3. 返回 204 即成功，Actions 跑完后 EdgeOne 自动构建，约 1～2 分钟。

token 只存在快捷指令里，泄露后在同一页面吊销重建即可。

## Obsidian 内容发布

发布区只允许是 Obsidian Vault 内的 `Blog/`，不要指向整个私人 Vault：

```text
Blog/
  posts/*.md
  food/*.md
  gallery/*.md
  attachments/
  templates/       # 草稿模板，不对外发布
```

文章的 frontmatter：

```yaml
---
published: true
slug: example
title: 示例文章
date: 2026-10-19
category: 技术
tags:
  - Obsidian
excerpt: 摘要
cover: ""
---
```

列表卡片在 `cover` 留空时会用正文第一张图片附件作缩略图。填写 `cover` 后，文章页会显示封面横幅，分享卡片也会使用这张图。

先用隔离预览验证，不会覆盖 `lib/data-bundle.ts`：

```bash
OBSIDIAN_BLOG_DIR="/path/to/Obsidian/Blog" \
npm run obsidian:preview
```

仓库的 `content/source.json` 已将博文、美食设为 Obsidian，相册设为 `hybrid`；`CONTENT_SOURCE` 可覆盖博文来源，
`FOOD_CONTENT_SOURCE` 和 `GALLERY_CONTENT_SOURCE` 可分别覆盖美食与相册来源，留空使用仓库配置。

生产博文在请求时从 Cloudflare 读取，日常发布、修改和撤下直接经 LiveSync → ECS → Cloudflare 生效。`POSTS_API_URL` 可覆盖 Worker 地址。见 [博文动态发布](docs/posts.md)。
三个板块全部使用 Obsidian 时，构建不再请求 Notion。
默认读取仓库内 `content/obsidian`，该目录只保存已批准发布的副本，不包含私人 Vault 或草稿。
构建时只复制已发布文章实际引用到的附件到 `public/obsidian`，正文中的本地附件会改写成
`/obsidian/attachments/...`。未发布的文章和未被引用的附件不会进入博客仓库。该目录会镜像同步：
删除或取消发布文章后，下次构建会清理对应副本。

### 服务器自动发布

服务器每分钟只读检查同一 LiveSync 数据库。`Blog/posts/*.md`、`Blog/food/*.md` 和
`Blog/gallery/*.md` 中 `published: true` 的内容及其引用的 `Blog/attachments/` 附件稳定 90 秒后，
自动提交到 GitHub `main`，
由现有 EdgeOne Git 集成构建。Mac 关机不影响此流程；iPhone 需保持 Obsidian 打开，直到 LiveSync 上传完成。
同一数据库的解密密钥保存在服务器受限配置目录，具备读取整个 Vault 的能力；
发布白名单由只读导出器执行，未发布文章和私人文件不会进入公开仓库。

任务、权限、通知与恢复说明见 `ops/obsidian-publisher/README.md`。

美食与相册也使用 `published`、`slug`、`title`、`date`、`excerpt`、`cover`。
美食增加 `location`、`address`、`tags`，坐标为 WGS84 的 `lng` 与 `lat`，需要成对填写，
也可同时留空（优先复用已有坐标，配置高德 Key 后可查询新地点）。
相册增加 `category`（默认「日常」），直接把图片插入正文即可，也支持 frontmatter
中的 `images` 地址列表。本地图片自动读取真实尺寸；未指定封面时使用第一张图片。
iPhone 发布的 R2 相册会与这些 Obsidian 相册合并，原有相册不需要迁移。使用方式见
`cloudflare/gallery/README.md`；R2 相册先在 Worker 中保持私密，最后发布时才进入网站清单并触发 EdgeOne 构建。
同名文件可分别放在不同板块中，链接和 slug 分别按板块处理。
某个板块撤下最后一条已发布内容时，服务器保留该板块的旧公开副本及引用附件，
明确提示需要检查，并继续更新其他板块。三个板块全部为空时仍停止发布。
真正清空板块需要维护操作，不会因一次空同步自动删除旧公开内容。
只有发布器自己生成的待推送内容提交，遇到远端未改动发布目录的网站更新时，
才会自动重放并普通推送；发布目录被另一方改动时仍停止，不会强制覆盖。

GitHub 提交成功与网站上线分别检查。服务器记录 `git_status`、`held_sections`、
`effective_counts` 和 `site.status`；网站构建生成不含私人笔记的 `/publish-status.json`，
供服务器核对已部署的内容摘要。超过 15 分钟未核实新版本时标记为待检查。
手机相册发布后打开独立状态页，同时核对构建记录和实际相册页面，确认后才显示“已上线”。
R2 清单读取失败时默认停止本次构建；本地离线预览可显式设置 `GALLERY_ALLOW_STALE=1`，
这种旧快照不会被标记为新相册已上线。

网站版本核对成功后，发布器会扫描 `Blog/` 下所有 Markdown（包括草稿）的图片和视频引用，
并保护尚未接管的手机相册。只有上传超过 30 天且无人引用的 R2 文件才会被清理；
删除前先 dry-run，再显式确认。清理成功或失败沿用 ECS 现有 Bark 通知。

### 本地手动发布（维护用途）

将 Vault 的 `Blog` 目录作为唯一来源，运行一次手动同步：

```bash
OBSIDIAN_BLOG_DIR="$HOME/Library/Application Support/Obsidian-Local/Vaults/Obsidian LiveSync/Blog" \
npm run obsidian:publish
```

发布器只读取三个发布目录和 `Blog/attachments`，先校验所有已发布内容的 frontmatter 与附件引用，
再把文章和实际引用的附件镜像到 `content/obsidian`。它不会提交草稿、私人笔记或未被引用的附件。
有变化时自动提交并推送到 `main`；仓库在工作区不干净、来源不是 `Blog` 或没有已发布文章时会拒绝运行。
可用 `-- --dry-run` 只做校验，用 `-- --no-push` 只提交不推送。

自动发布仅使用服务器定时器。旧的 Mac 后台安装脚本已移除，避免意外启用重复发布任务。

若附件已经放在其他 HTTPS 静态存储中，可用 `OBSIDIAN_ATTACHMENT_BASE_URL` 覆盖 `/obsidian`；
该地址只用于生成文章中的 URL；构建仍会镜像已发布文章引用的附件，避免站点资源与文章指向脱节。
LiveSync 在服务器上保存的是端到端加密块，不能直接作为图片目录公开。

日常在 Obsidian 中写作时，可把本地的 `OBSIDIAN_BLOG_DIR` 临时指向 Vault 内的 `Blog/`。
发布到 Git/EdgeOne 时只同步 `content/obsidian` 这一份发布副本；不要把完整的私人 Vault
或草稿提交到仓库。

### Obsidian 统一管理入口

`obsidian/blog-create/` 是可安装的本地 Obsidian 插件。它在侧栏分别提供新建博文、美食、
相册，以及查看和删除 iPhone 快捷指令相册的入口。相册上传令牌首次验证后会保存在插件
本地的 `data.json` 配置中，便于后续直接使用；令牌不会进入博客源码仓库。安装与更新方法见
[`obsidian/blog-create/README.md`](obsidian/blog-create/README.md)。

线上相册会同步到 `Blog/gallery/线上相册/`，每个相册对应一篇带封面和照片的只读镜像笔记。
该子目录不会被发布脚本当作 Obsidian 相册发布，因此不会在网站中产生重复相册。
