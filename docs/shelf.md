# 书架运行时快照

书影音页面的数据不再由构建期读取仓库里的 `content/shelf.json`。`scripts/sync-neodb-shelf.mjs`
把 NeoDB 的「想看 / 在看 / 看完」等公开标记整理成快照，封面按内容哈希上传到 R2，站点在请求 `/shelf` 时读取。
这样每天的书架同步只写 Cloudflare，不产生 Git 提交，也就不再触发 EdgeOne 构建。

## 结构

- 契约：`lib/shelf-contract.mjs`。快照形状是 `{ version: 1, complete: true, revision, syncedAt, source, items }`，
  `revision = sha256(JSON.stringify(items))`。条目收录后字段顺序固定，站点、发布脚本和 Worker
  共用 `normalizeShelfItem`，两端算出的修订号才会一致。
- Worker：`cloudflare/shelf/worker.mjs`，复用 `cloudflare/snapshot-worker.mjs`。
  公开读取 `/v1/snapshot` 和 `/v1/media/<sha256>`；写入需要 `Authorization: Bearer <token>`，
  并用 `If-None-Match: *` / `If-Match: "<revision>"` 做条件写入，并发时后到的请求得到 412 而不是覆盖。
- 站点：`lib/shelf.ts` 在请求时拉快照，封面拼成 `https://shelf.215320.xyz/v1/media/<digest>`。
  `app/shelf` 声明了 `dynamic = 'force-dynamic'`，所以页面不依赖构建期数据。
  上游超时（3 秒）、不可用或快照校验失败时，回落到仓库内最后一次同步的 `content/shelf.json`，
  本地开发也走这条回落，没有 Worker 也能正常看页面。
- 同步：`scripts/sync-neodb-shelf.mjs --publish`。先写本地 `content/shelf.json` 和 `public/shelf/`
  （兜底与本地开发用），再上传封面、发布快照。修订号没变时直接跳过，不重复写入。

## 首次部署

需要一个有 Cloudflare 账户、R2 和 Worker 权限的登录态。R2 桶保持私有，只通过 Worker 暴露。

```sh
npx wrangler whoami
npx wrangler r2 bucket create blog-media
npx wrangler deploy --config cloudflare/shelf/wrangler.jsonc
npx wrangler secret put SHELF_PUBLISH_TOKEN --config cloudflare/shelf/wrangler.jsonc
```

`SHELF_PUBLISH_TOKEN` 是发布者与 Worker 共享的随机串（例如 `openssl rand -hex 32`），
不要把同一个值写进仓库。部署后用 `GET https://shelf.215320.xyz/v1/snapshot` 确认
未初始化时返回 404、而不是 500。

GitHub 侧：

- secret `NEODB_TOKEN`：NeoDB 的 Test Access Token。
- secret `SHELF_PUBLISH_TOKEN`：和 Worker secret 相同的值。
- 变量 `SHELF_PUBLISH_URL`（可选）：默认 `https://shelf.215320.xyz`。

工作流 `.github/workflows/shelf-sync.yml` 每天运行
`node scripts/sync-neodb-shelf.mjs --replace --prune --publish`。同步脚本默认收集 `wishlist,progress,complete`，因此博客会显示想看、在看、看完；也可以用 `--shelf=` 显式覆盖展示范围。它只有 `contents: read`，
没有提交步骤，也不需要在 CI 里装依赖。两个 secret 任一缺失时打印提示并跳过。

## 本地验收

```bash
npm run check
npm test
npm run build
```

手动同步并发布（需要 `.env.local` 里的 `SHELF_PUBLISH_TOKEN`，或用 `--publish-token=` 传入）：

```bash
NEODB_TOKEN=... npm run shelf:sync:neodb -- --replace --prune --publish
```

只想看数据、不碰线上时可以加 `--out=/tmp/shelf.json --images=/tmp/covers`。
`--publish` 必须能读到封面文件，不能和 `--no-images` 同时使用。

验证回落：把 `SHELF_API_URL` 设成一个打不通的地址，`npm run dev` 打开 `/shelf` 应该照常渲染，
封面来自 `/shelf/*.jpg`；设成有效地址时封面应变成 `/v1/media/<digest>`。

需要核对线上时，先看 `GET /v1/snapshot` 的 `revision`、`syncedAt` 和条目数，再抽读一张
`/v1/media/<digest>` 的 `Content-Type` 与 `Cache-Control`（应为长缓存、immutable）。

## 博客展示与 NAS 下载

NeoDB 的状态是博客展示数据，不应该直接当作 NAS 下载命令：博客需要保留全部公开标记，NAS 默认仍只下载 `wishlist`（想看），避免把在看或看完的条目再次拉取。快捷指令侧应继续使用独立的下载筛选条件，例如只保留 `shelf_type == wishlist`；如果将来要下载在看，改快捷指令的筛选即可，不需要改变博客同步。

当前仓库没有可维护的 NAS 快捷指令源文件，因此这次不应伪造一个同步文件。若快捷指令是手机本地编排的，只需确认它仍按 NeoDB 的 `wishlist` 筛选；若它调用博客快照，则应读取条目状态后筛选 `status == mark`，不要把所有博客条目都下载。

## 回退

把部署环境的 `SHELF_API_URL` 显式设成空字符串，站点就只读构建期的 `content/shelf.json`，
再正常部署一次即可；R2 上的快照可以留着不动。确认要长期回到构建期数据时，
再把 `--publish` 从工作流里去掉，并恢复仓库提交步骤。
