# Media 运行时快照

书影音页面的公开入口统一为 `/media`，Cloudflare 公开域名为
`https://media.215320.xyz`。线上 Worker 的历史名称保持为 `blog-meida`，这是现有
Cloudflare 资源的实际名称，不要改成新的 Worker 名称。

## 线上资源

- Worker：`blog-meida`
- 自定义域：`media.215320.xyz`
- R2 绑定：`MEDIA_BUCKET`
- R2 桶：生产使用 `blog-media`；旧 `blog-shelf` 已在迁移核验后删除
- 旧入口：`/shelf` 和 `SHELF_API_URL` 继续保留兼容

仓库中的 `cloudflare/shelf/` 目录暂时保留历史目录名，以避免破坏已有部署脚本；其
Wrangler 配置和 Worker 绑定已经对齐上述线上命名。

## 内容快照与缩略图边界

书影音 JSON 快照由独立 Edge Function 通过统一的 `MY_BLOG_KV` 加速，具体代理、key
和刷新方式见 `docs/edgeone-kv.md`。KV 只缓存已校验的 JSON 快照，绝不承载缩略图
或其他二进制。

封面原图和附件继续由 `media.215320.xyz` 的 Worker/R2 路径提供；博客缩略图走
Node runtime 的 `app/thumbs/[...key]/route.ts` 与 Pages Blob。媒体快照更新通过
发布流程和运行时 Worker/R2 生效，不触发主站重新构建。

## 自动部署

EdgeOne 大陆继续从 GitHub `main` 部署。`staging` 用于 EdgeOne 国际站预发布验证。
Cloudflare Vinext 由 `.github/workflows/cloudflare-vinext.yml` 从 `dev` 部署，
推送到该分支会自动触发，也可在 Actions 中选择该分支手动运行。该工作流使用
GitHub secrets `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`。
新功能从 `dev` 开始，验证后再推进到 `staging`，国际站验收后才推进到 `main`。已有功能修复优先在 `staging` 验证。

R2 改名迁移已完成，旧桶和一次性迁移工作流均已清理；后续只维护 `blog-media`。

旧 `/shelf` 路由和变量名仍保留，用于线上兼容，不代表旧 R2 桶仍存在。
