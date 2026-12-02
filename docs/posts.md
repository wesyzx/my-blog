# 博文动态发布

`Blog/posts/` 下的博文仍通过 LiveSync 同步到 ECS。公开笔记必须有布尔值 `published: true`、标题和有效日期。沿用已发布笔记的 `slug` 可以保留详情、RSS GUID 和评论链接。如果旧笔记靠文件名生成链接，改名之前先把旧链接里的 slug 填进属性。旧镜像中曾自动加数字后缀的重名笔记，需要在迁移前明确填写各自的旧 slug。

本地附件放在 `Blog/attachments/`。正文支持 Obsidian 图片嵌入、Markdown 图片和引用式链接，封面支持图片路径。支持 JPEG、PNG、GIF、WebP、AVIF 和作为下载链接的 PDF，每个文件上限 12 MiB。ECS 校验引用位置、文件类型、字节大小及修订，Worker 复核附件哈希和快照依赖。Markdown 里的原始 HTML 和 MDX 表达式按文字处理，`%% … %%` 注释在发布前移除。已经公开的外部 HTTP(S) 链接可继续使用。

ECS 要求同一快照稳定至少 90 秒，在私有 R2 预上传附件，然后通过条件写入一次切换活动快照。撤下笔记后，详情和该笔记独占的动态附件返回 404。共享附件在仍有公开引用时可用。旧版静态附件链接仍由站点继续提供。无效笔记、缺件、读取不完整或并发切换会保留上次有效快照。

## 生产切换

1. **先确认内容与权限。** 用当前已上线的 RSS、站点地图和旧链接核对期望公开的 slug。用固定版本重新构建 [LiveSync reader 和 Git publisher](../ops/obsidian-publisher/README.md)，从 ECS 上以现有服务账号运行暂存的 reader。保留原配置，并确认 `counters.blocked` 为 0，再逐项核对返回的 slug。核对 Cloudflare 的目标账户、R2 和 Worker 管理权限、`215320.xyz` 自定义域以及 EdgeOne 项目的部署权限。检查 ECS 发布仓库是否还有待推送的发布提交。

   ```sh
   sudo -u obsidian-publisher env LIVESYNC_READER_CONFIG=/etc/obsidian-blog-publisher/reader.json \
     /opt/obsidian-blog-publisher/bin/node /path/to/staged/reader.cjs --posts-dry-run
   ```

   如果线上旧文在 LiveSync 里是草稿，先确认该文要恢复公开还是撤下。首次空快照默认拒绝。只有明确批准由空列表开始时，才为首次发布临时设置 `POSTS_ALLOW_EMPTY_INITIAL=1`，成功后移除该设置。

2. **准备 Worker。** 用有权限的 Cloudflare 凭据创建专用私有桶，关闭 R2 开发地址，域名只绑定到 Worker。为 ECS 生成独立的发布令牌。

   ```sh
   npx wrangler whoami
   npx wrangler r2 bucket create blog-posts
   npx wrangler deploy --config cloudflare/posts/wrangler.jsonc
   npx wrangler secret put POSTS_PUBLISH_TOKEN --config cloudflare/posts/wrangler.jsonc
   ```

   R2 只允许通过当前快照公开附件。保留仍被引用的对象，避免给整个 `media/` 设置按年龄删除的规则。 [Cloudflare R2 条件写入](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)

3. **初始化快照。** 暂停现有 Git 与说说定时器，等运行中的任务结束，备份并替换 reader 和 publisher，再恢复原调度。将 `posts.env` 存在 `/etc/obsidian-blog-publisher/`，设置 `root:root`、权限 `0600`。填入 `POSTS_PUBLISH_URL=https://posts.215320.xyz` 和与 Worker 相同的 `POSTS_PUBLISH_TOKEN`。安装并启用 `obsidian-blog-posts.service` 和 `obsidian-blog-posts.timer`。核验 `GET /v1/snapshot` 的 `complete`、slug 和正文，并读取附件地址核对 MIME 类型及内容。此时旧站仍可读原镜像。
4. **切换网站和旧发布任务。** 部署一次 EdgeOne，生产默认使用 `https://posts.215320.xyz`。使用其他 Worker 时，在构建和运行环境中覆盖 `POSTS_API_URL`。检查 `/`、`/posts`、`/posts/<slug>`、`/rss.xml`、`/sitemap.xml`、`/archive` 和 `/posts/media/*` 的动态响应，清理旧页面缓存。随后安装更新的 Git publisher systemd 单元，并在其 `posts-cutover.env` 设置 `OBSIDIAN_POSTS_DYNAMIC=1`，重载 systemd 恢复定时运行。这个开关从 Git 导出中排除实时博文及其独占附件，保留旧镜像中的公开路径，并继续发布相册和美食。
5. **验收切换。** 新建带图草稿，确认站点搜不到其 slug。勾选发布后检查六个入口、封面和正文附件。改标题、正文和文件名，保留 slug，复核旧链接和评论。撤下后检查详情与独占附件 404，列表、首页、RSS、站点地图和归档清除记录。整个过程对照 ECS Git 提交和 EdgeOne 构建记录，两者都应保持原版本。确认说说和相册仍可访问。

需要回退时，明确设置 EdgeOne 的 `POSTS_API_URL` 为空，并用已确认公开范围的镜像重新构建。核对 slug 和发布状态后再切流量。只在确认要恢复由 Git 发布博文后，移除 ECS 的 `OBSIDIAN_POSTS_DYNAMIC` 设置并恢复旧调度。回退期间可以保留 R2 快照。

## 本地验收

运行 `npm run check`、`npm test`、`npm run build`，然后执行 `node --test test/smoke-posts-site.mjs test/smoke-say-site.mjs`。博文 HTTP 测试在同一个生产模式 Next 进程中验证发布、编辑及撤下，R2 由内存存储替代。
