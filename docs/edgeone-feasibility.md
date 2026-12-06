## 十、缩略图放 Blob（已写代码，待部署验证）

### 先看实测基线（2026-12-06）

| 场景 | 耗时 |
| --- | --- |
| `img.guanyan.me` 封面已缓存 | TTFB 60 ms |
| 同一张图换个没缓存的宽度 | TTFB 1.2～2.0 s |

所以 Blob 不是把 60 ms 再压一半，它解决的是**冷启动**那 1～2 秒。

更关键的是：**博文封面并不走 img.guanyan.me**。发布的封面和正文附件都落在
`/posts/media/<sha>`（R2 `blog-posts` 原始字节），由站点路由代理、没有缩放也没有 WebP。
也就是说现在的封面可能是几百 KB 到几 MB 的原图，跨一次境。缩略图对博文的收益比想象中大。

### 官方限制（先接受，再动手）

1. **Blob 只有 Node SDK**（`@edgeone/pages-blob`），边缘函数用不了。所以走站点的 Node 路由，
   不能像 KV 那样塞进 `/edge/*`。
2. 官方原话：Blob"不建议作为公网图床或 CDN 使用"。
3. 函数响应进不了 CDN 缓存（第七节实测），每次缩略图 = 函数调用 + Blob 读 + 一次传输，
   计入 Cloud Functions 100 万次/月与 Blob 10 GB/月。
4. **命名空间不能在控制台创建**，控制台的 Blob 页面是只读浏览；第一次 `getStore("blog-thumbs")` 时自动创建。

### 已落地的实现

| 位置 | 作用 |
| --- | --- |
| `lib/thumbs.mjs` | key 契约：`<width>/posts/<sha>.webp`、`<width>/blog/obsidian/<path>`；宽度只允许 640 / 1200 |
| `app/thumbs/[...key]/route.ts` | `GET` 读 Blob（未命中 302 回原图）、`PUT`/`DELETE` 带 `THUMBS_TOKEN` 写入 |
| `scripts/thumb-upload.mjs` | 发布侧预热：取快照 → 逐张 `PUT`，支持 `--dry-run` 和并发控制 |
| `test/thumbs.test.mjs` | key 解析、路径穿越、回源地址的契约测试 |

生成缩略图不用 sharp，也不用改 Cloudflare Worker：直接借同 zone 的
`https://img.215320.xyz/cdn-cgi/image/width=640,format=webp,quality=78/<源地址>`。
实测 640 宽 WebP 约 30 KB（img worker 自己那套是 13 KB，cdn-cgi 差一点，但不用维护新代码）。

上传也不碰 EdgeOne 的 API Token / 项目 ID——ECS 只需要 `THUMBS_TOKEN`，把字节 PUT 给站点路由，
由函数内的 `getStore()` 落 Blob。

### 实测结果（2026-12-06，已上线验证）

| 路径 | 大小 | TTFB |
| --- | --- | --- |
| 封面原图（`/posts/media` 或 img 原图） | 9.0 MB | 1.27 s |
| img worker 现转 640 WebP | 13.7 KB | 0.72～0.81 s |
| **Blob 640 缩略图** | 30.5 KB | 0.15～0.30 s（EdgeOne CDN 命中，`age` 递增） |
| 对照：站点首页 | 115 KB | 0.31 s |
| 对照：站点 CSS | 4.4 KB | 0.24 s |

也就是说缩略图的延迟已经和站点自己的静态资源同级，而且省掉 9 MB 的原图。

三个必须知道的运行时行为：

1. **命名空间不是读出来的，是写出来的**：对空命名空间 `get` 会挂住（不是 404，是不返回）；
   第一次 `set` 只花 188 ms 就把命名空间建好了。所以预热脚本必须先写后读。
2. **读不存在的 key 也会挂住**：探针里 `get-missing` 8 秒超时。路由因此给读操作加了 2.5 秒上限，
   超时当作未命中、302 回原图——否则整个请求会被平台 30 秒上限掐成 504。
3. **`/cdn-cgi/image` 只吃同 zone 的源**：`img.guanyan.me` 是另一个 zone，直接 403
   （`cf-not-resized`）。源地址统一改写成 `img.215320.xyz` / `posts.215320.xyz` 才有 200。

### 上线状态

- 列表页封面已切到 `/thumbs/640|1200/...` 的 `srcset`（`components/PostCover.tsx`），
  只有 640 / 1200 两档都推算得出来才走 Blob，其余情况继续用原来的图。
- 没写 `cover` 的笔记用**正文第一张附件**兜底（`lib/post-cover.mjs`），
  预热脚本 `scripts/thumb-upload.mjs` 用同一套规则，所以列表卡片不会没图。
  实测第一篇：原图 116 KB / TTFB 1.6 s → 缩略图 37.6 KB / TTFB 0.6 s。
- 实测：命中 `200 + X-Thumb: blob`，未命中 2.9 秒后 302 回原图（不再 504）。
- 剩下的：把 `scripts/thumb-upload.mjs` 挂进 ECS 的 posts 定时任务（token 放 root-only 配置），
  以及观察一周 Blob 传输量。现在只有一篇测试博文，封面是从正文首图兜底来的。

量级：一页 10 张 640 缩略图约 150～300 KB，10 GB/月够 3～6 万次列表浏览。
只放封面缩略图，正文大图继续留在 R2。

## 十一、正文图片走 worker 的宽度变体（2026-12-06）

封面用 Blob，正文图不动存储：原图继续留在 R2 `blog-posts`，由 img worker 现场转 WebP。
这样不占 Blob 的 10 GB/月传输，也不用预热。

- worker 新路由：`/webp/posts/{width}/{sha256}.webp`，宽度必须落在既有阶梯
  （站点实际只用 384 / 640 / 1080 / 1920），等比缩放、永不裁切；
  worker 新增 `POSTS_BUCKET` 绑定（`blog-posts`），附件是内容寻址的，key 就是 `media/<sha>`。
- 转换失败时 302 回 `posts.215320.xyz/v1/media/<sha>`，不会把错误页缓存成 WebP。
- 站点侧：`/posts/media/<hash>?w=<width>` 代理 worker 变体并带 `immutable`，
  浏览器始终停在 `guanyan.me`，由 EdgeOne 缓存（响应带 `age`）。
  任何一步不成立就退回原始附件，图片不会裂。
- 渲染侧：`MarkdownImage` 给正文图加 `srcSet`，详情页大封面同样处理；灯箱仍指向原图。

实测同一篇的三张图：

| 附件 | 原图 | 1080 变体 |
| --- | --- | --- |
| IMG_8920.jpeg | 116 KB | 32 KB |
| IMG_8916.png | 1.68 MB | 122 KB |
| IMG_8915.png | 1.85 MB | 132 KB |

一次冷启动 2.5 s（worker 现转），之后 EdgeOne 缓存命中 TTFB 0.11～0.13 s；
同一张原图直连要 14.6 s。

已知遗留：worker 的 `ARCHIVE_BUCKET` 绑的是 `blog-archive`，但账户里已经没有这个桶，
只有走到 archive 别名时才会用到，暂时留着没动。

## 十二、一句话总结
