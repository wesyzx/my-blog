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

### 下一步

1. 列表页封面切 `srcset` 到 `/thumbs/640|1200/...`，未命中自动 302 回原图，可以灰度；
2. 把 `scripts/thumb-upload.mjs` 挂进 ECS 的 posts 定时任务（需要 root-only 的 `THUMBS_TOKEN`）；
3. 观察一周 Blob 传输量，确认 10 GB/月够用。

量级：一页 10 张 640 缩略图约 150～300 KB，10 GB/月够 3～6 万次列表浏览。
只放封面缩略图，正文大图继续留在 R2。

### 还没做的

- 列表页还没切到 `/thumbs`；等 Blob 实测通过再接 `srcset`，未命中的 key 会 302 回原图。
- ECS 定时任务里还没挂 `thumb-upload.mjs`，等验收数字出来再挂，避免白跑流量。

## 十一、一句话总结
