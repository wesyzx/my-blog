# 轨道之外

个人博客「轨道之外」的源码。站点以 Next.js 为主站，内容由 Obsidian 管理，按板块分别通过 EdgeOne、Cloudflare Worker 和 R2 提供服务。

线上站点：<https://guanyan.me>

## 站点内容

- **博文**：Markdown / MDX 风格内容，支持封面、正文图片、RSS、归档、站点地图和评论。
- **说说**：短文字与图片动态，支持独立详情页和 Artalk 评论。
- **相册**：Obsidian 相册与 iPhone 快捷指令上传的 R2 相册合并展示，支持图片灯箱、视频和相册详情。
- **运动**：来自 Apple 健康的运动记录、指标、路线和 GPX 轨迹地图。
- **书影音**：从 NeoDB 同步公开标记，展示书籍、电影、剧集和音乐。
- **关于 / 留言 / 归档**：站点信息、留言板和按日期整理的内容入口。

首页使用轨道式视觉设计，并提供深色模式、响应式布局、图片缩略图和访问统计。

## 技术栈

- Next.js 16、React 19、TypeScript、Tailwind CSS 4
- EdgeOne：主站 SSR、EdgeOne Blob 缩略图和生产构建
- Cloudflare Workers、R2、D1：动态内容快照、媒体存储和运动数据服务
- Obsidian：博文、说说、美食和相册的主要编辑入口
- NeoDB：书影音数据源
- GitHub Actions：书架定时同步和 Cloudflare Vinext 部署

## 运行架构

```text
Obsidian / iPhone / NeoDB / Apple Health
                 │
      LiveSync、快捷指令、定时同步
                 │
       ECS 发布器 / Cloudflare Worker / R2
                 │
      EdgeOne Next.js 主站 + 运行时快照
                 │
              访客浏览器
```

博文、说说、书影音和运动数据会先生成经过校验的 JSON 快照，再由主站按请求读取。EdgeOne Makers KV 对小于 1 MiB 的快照提供加速，KV 不可用时回退到公开 Worker 或仓库内的安全快照。内容更新通常不需要重新构建主站。

相册采用混合来源：Obsidian 相册随内容发布，iPhone 上传的图片和视频先保存在私有 R2，确认发布后才进入站点清单。博客缩略图使用 EdgeOne Blob；媒体原图和视频由 Cloudflare R2 Worker 提供。

生产环境目前有两条部署形态：

- `main`：EdgeOne 上的 `guanyan.me` 主站。
- `test/vinex`：Cloudflare Vinext 对照站 `blog.215320.xyz`，用于验证另一套运行时。

## 本地开发

要求 Node.js `>=20.9.0`，推荐使用仓库中的 `.nvmrc`。

```bash
npm ci
cp .env.example .env.local
# 按需填写 .env.local
npm run dev
```

开发服务器默认运行在 <http://localhost:3000>。没有配置远端服务时，项目会尽量使用仓库内的内容快照作为回退数据。

常用命令：

```bash
npm run dev                 # 启动开发服务器
npm run build               # 同步内容并构建 Next.js 主站
npm run start               # 启动生产构建
npm run check               # TypeScript 类型检查 + ESLint
npm test                    # 运行项目测试
npm run shelf:sync:neodb   # 同步 NeoDB 书架
npm run obsidian:preview   # 隔离预览 Obsidian 内容
npm run obsidian:publish   # 手动发布 Obsidian 内容（维护用途）
npm run build:vinext       # 构建 Cloudflare Vinext 版本
npm run deploy:vinext      # 构建并部署 Cloudflare Vinext 版本
```

仅验证已经提交的本地快照、不访问内容源时，可使用：

```bash
npm run build --ignore-scripts
```

## 内容发布

### Obsidian

只把 Vault 中的 `Blog/` 作为发布区，不要把整个私人 Vault 指向发布器：

```text
Blog/
├── posts/        # 博文
├── say/          # 说说
├── food/         # 美食
├── gallery/      # 相册
├── attachments/  # 被公开内容引用的附件
└── templates/    # 草稿模板，不发布
```

公开内容需要设置 `published: true`，并填写标题、日期和板块所需字段。示例：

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

日常流程是：Obsidian 编辑 → LiveSync 上传 → ECS 发布器校验并生成快照 → Cloudflare 更新 → 主站按请求读取。发布器会保护草稿、无效附件和不完整同步；撤下内容时也不会立即删除 R2 文件，避免误删和无法恢复。

Obsidian 统一入口插件位于 [`obsidian/blog-create`](obsidian/blog-create/)，支持新建博文、说说、相册，以及管理从 iPhone 导入的相册。安装和构建方法见其 [README](obsidian/blog-create/README.md)。

### iPhone 相册和运动

快捷指令源文件分别位于：

- [`cloudflare/gallery/shortcuts`](cloudflare/gallery/shortcuts/)：相册和视频上传。
- [`cloudflare/workouts/shortcuts`](cloudflare/workouts/shortcuts/)：运动记录、路线和 GPX 上传。

快捷指令使用的上传令牌只应保存在本机或部署环境中，公开版快捷指令应在运行时询问令牌，不要把个人版快捷指令提交到仓库。详细流程见 [相册说明](cloudflare/gallery/README.md) 和 [运动说明](cloudflare/workouts/README.md)。

### NeoDB 书影音

本地同步需要 NeoDB Test Access Token：

```bash
NEODB_TOKEN=... npm run shelf:sync:neodb
```

默认同步公开的 `book`、`movie`、`tv`、`music` 条目，并写入本地回退快照。生产工作流 [`.github/workflows/shelf-sync.yml`](.github/workflows/shelf-sync.yml) 每天在 GitHub Actions 运行，直接发布到 Cloudflare，不提交仓库，也不触发 EdgeOne 构建。工作流需要仓库 secret `NEODB_TOKEN` 和 `SHELF_PUBLISH_TOKEN`。

书架同步和运行时快照的边界见 [书架说明](docs/shelf.md)；EdgeOne KV 的配置见 [KV 说明](docs/edgeone-kv.md)。

## 配置

复制 `.env.example` 为 `.env.local`，只填写本地需要的变量。常用配置包括：

- `OBSIDIAN_BLOG_DIR`：本地 Obsidian `Blog/` 发布区。
- `CONTENT_SOURCE`、`FOOD_CONTENT_SOURCE`、`GALLERY_CONTENT_SOURCE`：内容来源开关。
- `POSTS_API_URL`、`SAY_API_URL`、`WORKOUTS_API_URL`、`SHELF_API_URL`：动态内容服务地址。
- `NEXT_PUBLIC_TMAP_KEY`：美食地图和运动轨迹地图使用的腾讯地图 Key。
- `GALLERY_UPLOAD_TOKEN`、`EDGEONE_DEPLOY_WEBHOOK`：相册上传和发布使用的服务端密钥。
- `EDGE_KV_PROXY_URL`、`EDGE_KV_REFRESH_SECRET`：EdgeOne KV 代理和刷新接口配置。

所有 token、API key 和 webhook 都只放在 `.env.local`、GitHub Secrets 或部署平台变量中。不要提交真实值；`.gitignore` 已忽略本地环境文件。

## 验证

提交前至少运行：

```bash
npm run check
npm test
npm run build
```

涉及对应服务时，再运行专项测试：

```bash
npm run check --prefix cloudflare/workouts
npm test --prefix cloudflare/workouts
npm run check --prefix cloudflare/images
npm test --prefix cloudflare/images
npm test --prefix cloudflare/gallery
node --test test/smoke-posts-site.mjs test/smoke-say-site.mjs test/smoke-gallery-site.mjs
```

## 文档索引

- [博文动态发布](docs/posts.md)
- [说说发布](docs/say.md)
- [书架与 NeoDB](docs/shelf.md)
- [媒体运行时快照](docs/media.md)
- [EdgeOne KV 加速](docs/edgeone-kv.md)
- [图片灯箱](docs/lightbox.md)
- [Obsidian Blog Create 插件](obsidian/blog-create/README.md)
- [运动 Worker 与数据导入](cloudflare/workouts/README.md)
- [相册快捷指令与 R2 发布](cloudflare/gallery/README.md)

## 许可

这是个人博客源码。站点内容、照片、文章和个人数据不授予再发布许可；代码部分如需复用，请先联系作者。
