# 迁到 EdgeOne 的可行性评估

结论先说：**算了半天，只有"读接口 + 小快照"这一层值得迁，整体搬过去不划算。** 瓶颈不是算力，是存储额度和图片处理。

本文所有 EdgeOne 数字来自官方《限制与配额》与《定价》页（2026-12 抓取），账户侧实际用量来自控制台业务总览。

## 一、现在跑着什么

| 组件 | 位置 | 依赖 | 体量 |
| --- | --- | --- | --- |
| `blog-say` | `say.215320.xyz` | R2 `blog-say` | 快照 JSON + 说说配图（单张上限 12 MiB） |
| `blog-posts` | `posts.215320.xyz` | R2 `blog-posts` | 快照上限 12 MiB + 正文附件 |
| `blog-image-webp` | `img.215320.xyz` | R2 ×3 + Cloudflare Images | WebP 转码、相册清单、带令牌的上传接口 |
| `blog-workouts` | `workouts.215320.xyz` | D1 + R2 | 运动记录、路线、汇总 |
| `blog-shelf` | `shelf.215320.xyz` | R2 `blog-shelf` | 12 条条目、14 KB JSON、12 张封面 |
| `blog-vinext` | `blog.215320.xyz` | Workers | Next.js 全站（vinext 构建） |

站点本体 `guanyan.me` 已经在 EdgeOne Makers 上，静态资源走它，这部分不存在迁移问题。

## 二、EdgeOne 免费版给到什么

| 项 | 免费版 |
| --- | --- |
| 安全加速请求数 / 流量 | 不限量（无 SLA） |
| Edge Functions | 300 万次/月、300 万 ms CPU/月、单次 CPU 200 ms、请求 body 1 MB、代码包 5 MB、单次最多 64 个 fetch、仅 JS（ES2023+，没有 Node API） |
| Cloud Functions | 100 万次/月、内存时长 50 万 GB-s/月（控制台显示 5 万）、包 128 MB、body 6 MB、最长 30 s（可配到 120 s） |
| KV | 1 GB 空间（value 上限按 EO 文档为 1 MB） |
| Blob | 1 GB 空间、单文件 25 MB、简单操作 100 万/月、复杂操作 20 万/月、传输 10 GB/月 |
| 项目 | 40 个、总存储 5 GB、单文件 25 MB、单项目 2 万文件 |
| 构建 | **300 分钟/月**、500 次/月、并发 1、单次上限 20 分钟、4 核 6 GB |

账户本月实际：请求 142.14 万、流量 11.03 GB（都不限量那条线上）、Edge Functions 0 次、Cloud Functions 1.09 万次 / 1.35 万 GB·s、Blob 0、构建 165.75/300 分钟。

## 三、逐项判定

### 可以迁，代价小

**shelf（书架）** — 快照 14 KB、封面每张 20 KB 左右。KV 放 JSON，Blob 放 12 张封面，Edge Function 只做"读 KV + 拼 URL"，CPU 消耗个位数毫秒。这是最干净的一例，因为今天刚好已经把它改成快照模式了。

**say（说说）** — 快照是几十 KB 的 JSON，KV 完全放得下。图片要看总量：Blob 只有 1 GB，说说配图加起来不能超。

### 能迁，但有坑

**posts（博文）** — 快照上限 12 MiB，而 KV 单 value 只有 1 MB 量级，一份全量快照大概率塞不下，得改成"索引 + 每篇一个 key"。读写次数和 EdgeOne 的 KV 一致性问题也要重新验证（中心存储 + 边缘缓存，最长 60 秒延迟）。工作量大概是 shelf 的三倍。

### 不建议迁

**images（WebP 转码）** — 200 ms CPU + 5 MB 代码包，装不下 sharp/ImageMagick；走 Cloud Functions 倒是能跑 Node，但 4 核 6 GB 是构建机规格，函数默认 1 GB，且 Blob 传输只有 10 GB/月，而站点这个月已经走了 11 GB 流量。**这条是硬伤，别碰。**

**workouts（运动）** — 依赖 D1。EdgeOne 没有等价的事务型数据库，只能外部接 Supabase 或自建，改动等于重写数据层。

**vinext（Next.js 全站）** — 5 MB 代码包 + 200 ms CPU，跑不了 Next 运行时。这条本来就已经在 EdgeOne 上跑构建产物了，不需要"迁"。

## 四、三个方案

### 方案 A：边缘反代 + 缓存（**已实测，不成立**，见第七节）

在 Makers 项目里加一个 `/edge-functions/edge/[[default]].js` 的 catch-all，把 `say/posts/shelf/img` 的读请求代理回 Cloudflare，命中缓存就直接返回。

- 改动量：一个函数文件，约 150 行
- 收益：理论上国内用户不再跨境回源
- 实测结果：函数不能写 CDN 缓存（`forbidden cdn cache`），平台也不会缓存函数响应，于是退化成"每个请求跨境取一次"，1～3 秒。**这条方案除非能在 `edgeone.json` 或控制台给 `/edge/*` 单独配缓存，否则没有意义。**

### 方案 B：把 shelf + say 的快照搬到 KV

保留 Cloudflare 作为图片源，只把 JSON 层换到 EdgeOne。

- 改动量：shelf 约 100 行（换存储后端），say 类似
- 收益：读接口真正落在国内节点上，不再依赖 Cloudflare 可用性
- 风险：两套发布链路要同时维护；Blob/KV 写配额在免费版没写清楚，得实测

### 方案 C：整体迁移

不推荐。要把 4 个 worker + D1 + 图片转码 + 两套发布脚本一起重写，而 Blob 1 GB 和 10 GB/月传输根本装不下现在的相册和说说配图。**收益是负的。**

## 五、建议路线

1. ~~先做 A 的 spike~~ —— 已做，A 不成立（第七节）。除非能在平台层给 `/edge/*` 配缓存，否则不再考虑代理方案。
2. 直接做 B 里的 shelf：它最小、最独立，是验证 KV 写入一致性和配额的好样本。做完能量一下"边缘直接读 KV"到底是多少毫秒，再决定要不要推广到 say。
3. posts / images / workouts / vinext 明确留在 Cloudflare，别为了"统一"去迁。

## 六、还没验证的假设

这几条都会改变结论，落手之前必须实测，别按文档想当然：

- Edge Function 的响应能否进入 EdgeOne 的 CDN 缓存；`caches.default` 是否可用
- Blob 的"传输 10 GB/月"是按回源字节算还是按响应字节算（决定了图片能不能走 Blob）
- KV 在 Makers 侧的单 value 上限、每日读写次数（EO 文档给的是 1 MB / 100 万次每天，Makers 侧未单独列明）
- 免费版额度用尽后的行为：文档说"对应功能在当前周期内暂停"，要确认是函数 404 还是整个项目停
- Edge Function 单次 200 ms CPU 下，解析 1 MB 级 JSON 的实际耗时

## 七、实测结果（2026-12-05，`edge-functions/edge/[[default]].js`）

部署了 `/edge/<source>/<path>` 代理和 `/edge/_probe` 自检端点，跑下来的结论：

| 验证项 | 结果 |
| --- | --- |
| Edge Functions 是否可用 | ✅ 已部署，节点在宁波（`geo.cityName: 宁波`，`cisp: 中国联通`） |
| Runtime | `caches` 是 object、`caches.default` 存在、`waitUntil` 存在、`process` 为 undefined |
| 往 Cache API 写入 | ❌ `put failed: forbidden cdn cache` —— 只读，函数不能自己填缓存 |
| CDN 是否缓存函数响应 | ❌ 连续 4 次同一路径：3.18s / 3.14s / 1.75s / 1.05s，每次响应都带 `x-edge-proxy: miss`，没有 `Age` 头，说明函数每次都重新执行 |
| 函数回源 Cloudflare 的落地节点 | **LAX（洛杉矶）**，响应里带 `cf-ray: ...-LAX` |

**这意味着方案 A 不成立。** 函数代理不是"缓存一次、之后走边缘"，而是"每个请求都跨境去洛杉矶取一次，
再原样吐回来"，代价是 1～3 秒。缓存这条路被 `forbidden cdn cache` 堵死了，
除非能在平台层（`edgeone.json` 的 `caches` 或控制台缓存规则）给 `/edge/*` 单独配缓存，
但这属于"先部署再观察"，不是代码能保证的事。

反过来，这也说明**方案 B 才是唯一真正有效的方向**：把快照放进 KV，函数在边缘直接读，
根本不存在回源那一步，理论上 10～20 ms 就能返回。跨境取一次 1～3 秒 vs 边缘读一次十几毫秒，
差距不是优化，是量级。

目前代理还挂在 `guanyan.me/edge/*` 上，只读、不影响现有业务，留作诊断入口用。

## 八、KV 试点（进行中）

既然缓存被禁、跨境又慢，唯一能真正把读请求留在国内的只有"数据本身就存在 EdgeOne"。
shelf 是最合适的试点：快照 14 KB、结构稳定、读多写少。

设计（`edge-functions/edge/[[default]].js`）：

- `/edge/shelf/v1/snapshot` 读 KV 里的 `shelf/snapshot`，**KV 才是响应来源，不跨境**。
- 记录里带 `fetchedAt`：1 分钟内算新鲜，直接返回；超过 1 分钟仍小于 6 小时，先返回旧值、
  在 `waitUntil` 里后台回填；完全没数据时才同步取一次（每次部署后的第一发）。
- 回填只写合法 JSON，上游抖动时保留旧值。
- 响应带 `X-Edge-Shelf: kv | kv-stale | kv-cold` 和 `X-Edge-Shelf-Age`，一眼能看出走的是哪条路。
- `/edge/_probe?read=1&write=1` 自检 KV 绑定、方法、记录大小和读写是否可用。

开通步骤（KV 目前是白名单）：

1. 控制台 → 存储 → KV → **立即申请**开通账户；
2. 创建命名空间（例如 `blog-shelf`）；
3. 项目里绑定该命名空间，**变量名填 `SHELF_KV`**（可用环境变量 `EDGE_SHELF_KV_BINDING` 改）；
4. 部署后访问 `/edge/_probe?read=1&write=1`，`kv.bound` 为 true 且 `kv.write` 为 ok 即就位。

这一步的验收标准：`/edge/shelf/v1/snapshot` 在 `X-Edge-Shelf: kv` 时，耗时应落在**几十毫秒**，
而不是现在代理的 1～3 秒。达标才值得考虑把 say 也搬过来，并把站点的 `SHELF_API_URL` 指过去。

## 九、一句话总结

EdgeOne 免费版的强项是**不限量的请求和流量**，弱项是**存储（1 GB）和图片处理（200 ms CPU）**。所以正确的用法是把它当"入口和读层"，而不是"后端和存储"。现在的 Cloudflare 组合（R2 零出网费 + 10 GB 存储）恰好补上了它最弱的地方，两边的分工其实已经是对的。
