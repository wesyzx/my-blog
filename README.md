# 轨道之外

「轨道之外」是 Ferry Zhou 的个人博客，用来记录博文、短内容、照片、视频、运动，以及读过、看过和听过的东西。

- 主站：<https://guanyan.me>
- 仓库：<https://github.com/wesyzx/my-blog>

这是一个正在长期维护的个人项目。代码、内容发布链路和基础设施都放在同一个仓库里，但私人 Obsidian Vault、部署密钥和令牌不会进入仓库。

## 当前功能

- 博文：文章详情、封面、正文图片、RSS、归档、站点地图和评论。
- 说说：短文字、图片和独立详情页，每条内容有独立评论区。
- 相册：Obsidian 相册和 iPhone 上传的照片/视频合并展示，支持封面、视频播放和图片灯箱。
- 运动：Apple 健康同步的运动记录、统计指标、GPX 路线和轨迹地图。
- 书影音：从 NeoDB 同步公开的书籍、电影、剧集和音乐条目，以书架形式展示。
- 留言、关于和归档：站点的辅助页面和内容索引。
- 主题与体验：响应式布局、深色模式、动态首页、图片尺寸感知、缩略图和访问统计。

站点导航中的书影音入口是 `/shelf`；`/media` 是同一页面的媒体入口，Cloudflare 媒体服务使用 `media.215320.xyz`。

## 技术栈

- Next.js 16、React 19、TypeScript
- Tailwind CSS 4、CSS Modules、PhotoSwipe
- EdgeOne：主站 SSR、生产构建、Blob 缩略图和大陆站点入口
- Cloudflare Workers：博文、说说、媒体、图片和运动服务
- Cloudflare R2：文章附件、说说附件、相册原图/视频和媒体封面
- Cloudflare D1：运动数据
- EdgeOne Makers KV：运行时 JSON 快照缓存
- Obsidian：主要内容编辑工具
- NeoDB：书影音数据源
- GitHub Actions：媒体 Worker、Vinext 对照站和书架同步

## 运行架构

```text
Obsidian ── LiveSync / 发布器 ──┐
iPhone ──── 快捷指令 ──────────┼── Worker / R2 / D1 ──┐
NeoDB ───── GitHub Actions ────┘                     │
                                                    ▼
                         EdgeOne Next.js 主站 ── 访客浏览器
```

博文、说说、运动、路线和书影音都以经过校验的快照或接口数据提供。主站运行时优先读取 EdgeOne KV 代理，再按资源回退到对应的公开 Worker；本地开发和构建则保留仓库快照作为兜底。

KV 只缓存完整的 JSON 快照，不保存图片、视频等二进制资源。媒体原图和视频仍由 R2 Worker 提供，主站缩略图使用 `app/thumbs/[...key]/route.ts` 和 EdgeOne Blob。

## 仓库结构

```text
app/                         Next.js 页面与 API 路由
components/                  页面组件和交互组件
lib/                         内容读取、契约、媒体和运行时数据逻辑
content/                     关于页、书架和本地回退数据
public/                      头像、图标和本地静态资源
scripts/                     内容打包、发布、同步和部署辅助脚本
cloudflare/posts/             博文快照 Worker
cloudflare/say/               说说快照 Worker
cloudflare/shelf/             媒体/书影音快照 Worker（目录名沿用历史名称）
cloudflare/images/            图片 WebP、相册上传和相册发布 Worker
cloudflare/gallery/           iPhone 相册快捷指令生成器及测试
cloudflare/workouts/          运动 Worker、D1 迁移、导入和快捷指令
cloudflare/vinext/            Cloudflare Vinext 构建文件
ops/obsidian-publisher/       ECS 上的 Obsidian 读取与发布任务
obsidian/blog-create/         Obsidian Blog Create 插件
docs/                         项目文档
test/                         主站、契约和发布流程测试
.github/workflows/             GitHub Actions 工作流
```

## 部署形态

生产主站从 `main` 部署到 EdgeOne，域名是 `guanyan.me`。

Cloudflare 侧的服务域名和职责如下：

| 地址 | 用途 |
| --- | --- |
| `posts.215320.xyz` | 博文运行时快照和附件 |
| `say.215320.xyz` | 说说运行时快照和附件 |
| `media.215320.xyz` | 书影音快照、封面和媒体资源 |
| `img.215320.xyz` | 图片 WebP、相册上传和相册发布 |
| `workouts.215320.xyz` | 运动数据、路线和快照 |

`cloudflare/shelf/` 的目录名是历史遗留名称，但当前 Worker 名称、域名和 R2 已按媒体服务运行；不要根据目录名重新创建旧的 shelf 存储资源。

`dev` 自动部署至 Cloudflare Vinext（`blog.215320.xyz`），用于验证布局、新功能及 Workers。验证通过后再将同一版本推送到 `staging`，由 EO 国际站（`blog.guanyan.me`）构建并实测。已有功能修复优先从 `staging` 验证。确认通过后才合入 `main`，由 EO 国内站（`guanyan.me`）发布。各阶段之间不自动合并。

## 本地开发

要求：普通 Next.js 开发和生产构建使用 Node.js `>=20.9.0`；Vinext 构建脚本使用 Node.js `22.12+` 或 Node.js `24+`。仓库提供了 `.nvmrc`。

```bash
npm ci
cp .env.example .env.local
# 按需填写 .env.local
npm run dev
```

开发服务器默认地址是 <http://localhost:3000>。

常用命令：

```bash
npm run dev                 # 启动开发服务器
npm run build               # 同步内容并构建 EdgeOne/Next.js 主站
npm run start               # 启动生产构建
npm run check               # TypeScript 类型检查和 ESLint
npm test                    # 运行主站测试
npm run obsidian:preview    # 隔离预览 Obsidian 内容
npm run obsidian:publish    # 手动发布 Obsidian 内容
npm run shelf:sync:neodb    # 同步 NeoDB 书影音
npm run build:vinext        # 构建 Cloudflare Vinext 版本
npm run deploy:vinext       # 构建并部署 Cloudflare Vinext 版本
npm run deploy              # 触发站点部署 webhook
```

`dev` 和普通 `build` 会先执行 `scripts/bundle-data.mjs`。如果内容源暂时不可用，脚本会在存在可用快照时沿用上一版数据；需要严格失败时可设置 `CONTENT_STRICT=1`。

只验证仓库中已经存在的快照，不访问内容源时：

```bash
npm run build --ignore-scripts
```

## 内容来源与发布

当前 `content/source.json` 配置为：

```json
{
  "posts": "obsidian",
  "gallery": "hybrid"
}
```

也就是说，博文来自 Obsidian；相册由 Obsidian 内容和已发布的 R2 相册合并。README 只描述当前默认发布链路，不把历史内容源当作日常配置。

### Obsidian 发布区

发布器只允许读取 Vault 内的 `Blog/`，不要把整个私人 Vault 作为来源：

```text
Blog/
├── posts/        # 博文
├── say/          # 说说
├── gallery/      # 相册；可包含日常、旅行、美食等分类
├── attachments/  # 被公开内容实际引用的附件
└── templates/    # 草稿模板，不发布
```

公开的博文、说说和相册需要设置布尔值 `published: true`。博文常用 frontmatter：

```yaml
---
published: true
slug: example
title: 示例文章
date: 2026-12-14
category: 技术
tags:
  - Obsidian
excerpt: 摘要
cover: ""
---
```

发布链路是：

```text
Obsidian 编辑
  → LiveSync 上传
  → ECS reader 读取 Blog/ 并校验
  → 发布器生成稳定快照
  → Cloudflare Worker / R2 条件更新
  → 主站运行时读取
```

发布器会排除草稿、私人文件、未引用附件和不完整同步。发布、修改和撤下动态内容不需要每次提交 Git，也不需要重新构建主站。R2 文件会经过引用和上线版本核对后再清理，避免撤稿时立即删除仍可能需要恢复的资源。

详细说明：

- [博文动态发布](docs/posts.md)
- [说说发布](docs/say.md)
- [Obsidian 发布器](ops/obsidian-publisher/README.md)
- [Blog Create 插件](obsidian/blog-create/README.md)

### iPhone 相册

相册快捷指令和生成器在 [`cloudflare/gallery`](cloudflare/gallery/)。iPhone 上传的照片和视频先进入私有 R2 相册记录，发布成功并触发部署后才进入公开清单。博客再把它与 Obsidian 相册合并。

图片处理和受保护的相册接口在 [`cloudflare/images`](cloudflare/images/)，包括：

- 固定版本的 WebP 缩略图和原图回退。
- 相册创建、上传、发布、下线和管理接口。
- 相册清单和 R2 孤立文件清理接口。

上传令牌只放在本机或部署环境。公开版快捷指令应在运行时询问令牌，个人版快捷指令不能提交到仓库。详见 [相册说明](cloudflare/gallery/README.md) 和 [图片 Worker 说明](cloudflare/images/README.md)。

### Apple 健康运动数据

运动 Worker 在 [`cloudflare/workouts`](cloudflare/workouts/)：

- D1 保存结构化运动记录。
- R2 保存公开快照和路线快照。
- `cloudflare/workouts/migrations/` 保存数据库迁移。
- `cloudflare/workouts/shortcuts/` 保存 iPhone 快捷指令。
- `scripts/import-apple-health.py` 用于历史 Apple 健康数据导入。

运动页面和地图使用请求时数据，避免构建时把空快照固定进页面。地图需要配置 `NEXT_PUBLIC_TMAP_KEY`；运动地图可选 `NEXT_PUBLIC_TMAP_STYLE_ID`。

### NeoDB 书影音

书影音同步脚本是 `scripts/sync-neodb-shelf.mjs`。本地运行需要 NeoDB Test Access Token：

```bash
NEODB_TOKEN=... npm run shelf:sync:neodb
```

默认同步公开的 `book`、`movie`、`tv`、`music` 条目。封面上传到 `media.215320.xyz` 对应的 R2，快照通过媒体 Worker 发布。书架更新不会生成 Git 提交，也不会触发 EdgeOne 主站构建。

`.github/workflows/shelf-sync.yml` 每天按 Asia/Shanghai 的 01:15、07:15、13:15、19:15 运行，也支持手动触发。工作流需要：

- Secret：`NEODB_TOKEN`
- Secret：`SHELF_PUBLISH_TOKEN`
- 可选变量：`MEDIA_PUBLISH_URL` 或兼容的 `SHELF_PUBLISH_URL`

运行时快照和回退策略见 [书架说明](docs/shelf.md) 与 [媒体说明](docs/media.md)。

## 环境变量

复制 `.env.example` 后按场景填写，不要把真实值提交到 Git：

| 变量 | 用途 |
| --- | --- |
| `OBSIDIAN_BLOG_DIR` | 本地 Obsidian `Blog/` 发布区 |
| `CONTENT_SOURCE` | 博文内容源覆盖值 |
| `GALLERY_CONTENT_SOURCE` | 相册内容源覆盖值 |
| `POSTS_API_URL` | 博文 Worker 地址覆盖值 |
| `SAY_API_URL` | 说说 Worker 地址覆盖值 |
| `WORKOUTS_API_URL` | 运动快照地址覆盖值 |
| `WORKOUTS_ROUTES_API_URL` | 运动路线快照地址覆盖值 |
| `SHELF_API_URL` | 书架/媒体地址兼容覆盖值 |
| `NEXT_PUBLIC_TMAP_KEY` | 腾讯地图浏览器端 Key |
| `NEXT_PUBLIC_TMAP_STYLE_ID` | 运动地图样式 ID，可选 |
| `GALLERY_UPLOAD_TOKEN` | 相册上传和管理接口令牌 |
| `EDGEONE_DEPLOY_WEBHOOK` | 相册发布后触发部署的 webhook |
| `EDGE_KV_PROXY_URL` | EdgeOne KV 代理地址 |
| `EDGE_KV_REFRESH_SECRET` | 国际站 KV 刷新接口密钥 |
| `MAINLAND_PUBLICATION_SECRET` | 大陆独立发布副本的服务端专用密钥，配置在发布端、大陆 Next 和边缘函数 |
| `EDGEONE_INTERNATIONAL_HOME_CACHE` | 国际站首页缓存开关 |
| `EDGEONE_MAINLAND_PAGE_CACHE` | 国内匿名首页缓存开关，默认关闭，构建时设为 `1` 启用 |

生产环境还需要把对应的 Worker secret、R2/D1 绑定和 GitHub Actions secret 配置在部署平台。密钥、token、API key 和 webhook 不应写入 README、快捷指令源码或仓库文件。

### 首页缓存和用量核对

两个 EO 项目分别构建，只在对应项目启用自己的开关。Cloudflare Vinext 不使用这两项。只有匿名、无参数的首页 HTML 请求可以进入缓存入口。带 Cookie、鉴权、预取、站内导航和重新加载的请求走原路径。文章正文、评论、媒体及上传接口不套用首页规则。

国内首页每 60 秒可重新生成。边缘节点可缓存 60 秒，刷新时允许沿用旧页面 300 秒。启用[大陆发布副本](docs/edgeone-kv.md#mainland-publication)后，首页重新生成时优先读已确认的公开快照。撤稿同样需要发布完整的新版本，包括空列表。紧急撤稿时还需核对国内首页并按需清理边缘缓存。更改开关后需要重新构建。

上线后分别核对 `X-Blog-Route`、`X-Nextjs-Cache` 和 `EO-Cache-Status`，再对照同等流量下每天的 Cloud Functions 调用次数与内存时长。5 万 GB-s 按 30 天均摊约 1667 GB-s/天，若预留三成余量则约为 1167 GB-s/天。详见[缓存验证与回滚](docs/edgeone-kv.md#homepage-cache-and-rollout)。

## 自动化部署

仓库的 GitHub Actions 工作流包括以下任务。

- `cloudflare-media.yml`：`main` 变更媒体 Worker 相关目录时部署 `blog-meida`。
- `cloudflare-vinext.yml`：推送 `dev` 后使用 Vinext 构建并部署 `blog-vinext`。
- `mainland-check.yml` 定期对比四类内容的源站快照和国内已发布副本。
- `shelf-sync.yml`：定时从 NeoDB 同步书影音并发布快照。

主站 `guanyan.me` 由 EdgeOne 的 Git 集成从 `main` 构建。动态内容发布由 ECS 上的 systemd timer 和 Cloudflare Worker 完成，Mac 是否开机不影响已经部署的发布任务；使用 Obsidian 时仍需等待 LiveSync 上传完成。

## 验证

提交前运行主站检查：

```bash
npm run check
npm test
npm run build
```

修改对应 Cloudflare 子项目时运行专项检查：

```bash
npm run check --prefix cloudflare/workouts
npm test --prefix cloudflare/workouts
npm run check --prefix cloudflare/images
npm test --prefix cloudflare/images
npm test --prefix cloudflare/gallery
```

主站冒烟测试：

```bash
node --test test/smoke-posts-site.mjs
node --test test/smoke-say-site.mjs
node --test test/smoke-gallery-site.mjs
```

涉及发布流程、快照契约、媒体或图片行为时，也应运行 `test/` 下对应的测试文件，而不是只验证页面能否启动。

## 相关文档

- [博文动态发布](docs/posts.md)
- [说说发布](docs/say.md)
- [书架同步](docs/shelf.md)
- [媒体运行时快照](docs/media.md)
- [EdgeOne KV](docs/edgeone-kv.md)
- [图片处理与发布](docs/image-pipeline.md)
- [图片灯箱](docs/lightbox.md)
- [运动 Worker](cloudflare/workouts/README.md)
- [运动快捷指令](cloudflare/workouts/shortcuts/README.md)
- [相册快捷指令](cloudflare/gallery/README.md)
- [图片 Worker](cloudflare/images/README.md)
- [Obsidian Blog Create](obsidian/blog-create/README.md)

## 许可与内容

这是个人博客源码。站点中的文章、照片、视频、头像和个人数据不授予再发布许可；代码部分如需复用，请先联系作者。
