# Media 运行时快照

书影音页面的公开入口统一为 `/media`，Cloudflare 公开域名为
`https://media.215320.xyz`。线上 Worker 的历史名称保持为 `blog-meida`，这是现有
Cloudflare 资源的实际名称，不要改成新的 Worker 名称。

## 线上资源

- Worker：`blog-meida`
- 自定义域：`media.215320.xyz`
- R2 绑定：`MEDIA_BUCKET`
- R2 桶：目标为 `blog-media`；旧 `blog-shelf` 在迁移核验完成前保留
- 旧入口：`/shelf` 和 `SHELF_API_URL` 继续保留兼容

仓库中的 `cloudflare/shelf/` 目录暂时保留历史目录名，以避免破坏已有部署脚本；其
Wrangler 配置和 Worker 绑定已经对齐上述线上命名。

## EdgeOne KV

EdgeOne 已创建以下命名空间，边缘函数绑定名保持不变：

- `MEDIA_KV` → `BLOG_MEDIA_KV` (`ns-76nlbMhiBisD`)
- `SHELF_KV` → `BLOG_SHELF_KV` (`ns-GzWTssF5InzV`, 兼容保留)
- `POSTS_KV` → `BLOG_POSTS_KV` (`ns-a5Pey4Up429D`)

KV 只缓存动态快照和博文读取。媒体快照更新通过运行时 Worker/R2 生效，不触发
主站重新构建。

## 自动部署

EdgeOne 继续监听 GitHub `main`。Cloudflare 主站由
`.github/workflows/cloudflare-vinext.yml` 在同一分支推送后部署；该工作流需要
GitHub secrets `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，构建运行在
GitHub Actions，不依赖本地电脑开机。

R2 改名迁移使用手动工作流 `.github/workflows/migrate-media-bucket.yml`。配置上述
secrets 后先运行迁移并核对对象数量、快照和线上媒体，再把 Wrangler 绑定切换到
`blog-media`；确认无误后才删除旧桶。
