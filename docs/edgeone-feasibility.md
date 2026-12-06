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

### 部署与验收

1. 部署站点一次，随便请求一个 `/thumbs/640/blog/obsidian/....webp`，`blog-thumbs` 命名空间会自动建出来；
2. 在站点环境变量里配 `THUMBS_TOKEN`（随机串），重新部署；
3. 本地或 ECS 跑 `THUMBS_TOKEN=... node scripts/thumb-upload.mjs`，看 `uploaded / bytes / failures`；
4. 验收：同一张图命中时 `X-Thumb: blob`，TTFB 应 ≤ 60 ms；单张 640 WebP ≤ 60 KB。

量级：一页 10 张 640 缩略图约 150～300 KB，10 GB/月够 3～6 万次列表浏览。
只放封面缩略图，正文大图继续留在 R2。

### 还没做的

- 列表页还没切到 `/thumbs`；等 Blob 实测通过再接 `srcset`，未命中的 key 会 302 回原图。
- ECS 定时任务里还没挂 `thumb-upload.mjs`，等验收数字出来再挂，避免白跑流量。

## 十一、一句话总结
