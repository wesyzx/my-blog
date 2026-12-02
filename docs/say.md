# 说说

每条说说对应 Obsidian 的 `Blog/say/` 下一个 Markdown 文件。LiveSync 上传后，ECS 复用现有只读 reader 读取笔记和图片，独立定时任务把通过校验的公开快照送到 Cloudflare。博客首页、`/say` 和 `/say/<id>` 在收到请求时读取这个快照。日常发布、编辑、撤下无需 Git 提交或 EdgeOne 构建。

## 在 Obsidian 里写

1. 用 Blog Create 的「新建说说」打开弹窗。可选填标题或初始正文，也可直接点击「创建」进入编辑器。填写标题时，草稿命名为 `Blog/say/2026-12-02 冬日随记.md`。只填正文时，文件名使用首个文字段落的前 24 个字符。纯图片和空草稿使用「图片说说」，进入编辑器后可以贴图或继续写。同日同名依次加 ` 2`、` 3`。
2. 将说说用到的图片存入 `Blog/attachments/`。可在「设置 → 文件与链接 → 新附件的默认位置」选择该目录，或单独移动说说图片并确认正文引用更新。支持 `![[照片.jpg]]` 和 `![照片](<../attachments/照片.jpg>)`。图片在附件子目录里时，使用带路径的引用。支持 JPEG、PNG、WebP、GIF、AVIF，单张上限 12 MiB。iPhone 的 HEIC 可先转换为 JPEG。
3. 确认正文后勾选复选框类型的 `published`。YAML 必须是布尔值 `published: true`。保持 Obsidian 打开直到 LiveSync 完成上传。ECS 每隔约一分钟检查一次，并要求公开快照稳定 90 秒。正常情况下，LiveSync 完成后约 2–3 分钟可在博客看到。
4. 编辑正文或改文件名时保留 `id`，原链接会继续可用。取消勾选、删除笔记或移出该目录会撤下。恢复原笔记、保留原 `id` 并重新勾选，可以恢复原链接。

手工创建可复制 [说说模板](../obsidian/blog-create/templates/说说模板.md)。填写 `YYYY-MM-DD` 格式的 `date`，以及小写字母、数字、连字符组成的唯一 `id`。留空 `id` 时会按路径生成链接，改文件名会改变该链接。标题可以留空，正文保留换行及图片顺序，其他 Markdown 标记按普通文字展示。`%% … %%` 内的 Obsidian 注释不会公开。

文件名在创建时确定。已有笔记和后续补写的草稿可在 Obsidian 文件树中逐条改名，保留原 `id` 和 `published` 属性。如果已发布笔记的 `id` 为空，先把现有单条链接 `/say/` 后的完整标识（包括 `note-`）填入 `id`，等同步后确认原链接可访问，再改文件名。

公开列表和详情展示正文、图片和日期。详情的浏览器标题和分享卡片使用 `title` 或正文摘要。列表的「评论」跳到对应详情，每条说说按 `/say/<id>` 使用独立的 Artalk 评论区。

### 手机快捷创建

1. 在仓库运行 `npm ci` 和 `BLOG_CREATE_BUILD_DIR=build/blog-create npm run obsidian:plugin-build`。复制该目录的 `main.js`、`manifest.json`、`styles.css` 到 Vault 的 `.obsidian/plugins/blog-create/`。升级保留原来的 `data.json`。通过现有 LiveSync Customization Sync 分发时，在手机上应用新版本，并在第三方插件中启用 **Blog Create**。
2. 手机进入「设置 → 界面 → 配置移动端快捷操作」，选择 **Blog Create: 新建说说**。部分旧版设置页叫「工具栏」或「移动端」。之后从 Obsidian 顶部下拉，点击「创建」即可打开草稿。也可以在移动工具栏添加该命令，或从命令面板运行。 [Obsidian 移动端设置](https://obsidian.md/help/settings)

## 一次性上线配置

### Cloudflare

在仓库根目录运行。若使用别的存储桶名称，先修改 `cloudflare/say/wrangler.jsonc` 的绑定。

```sh
npx --yes wrangler@4 r2 bucket create blog-say
npx --yes wrangler@4 deploy --config cloudflare/say/wrangler.jsonc
npx --yes wrangler@4 secret put SAY_PUBLISH_TOKEN --config cloudflare/say/wrangler.jsonc
```

为写入端生成独立的高熵令牌。存储桶保持私有，关闭 R2 的公开开发地址，专用域名可绑定到 Worker。Worker 使用 R2 的单对象条件写入切换 `snapshot.json`。附件先写入私有存储，只有当前快照引用的哈希才可公开读取。撤下后旧图片地址返回 404，私有对象留存以供重发复用。避免对整个 `media/` 配置按年龄删除的生命周期规则，其中可能有仍公开的旧图。 [R2 一致性和条件写入](https://developers.cloudflare.com/r2/reference/consistency/)

### ECS

按 [现有 publisher 安装说明](../ops/obsidian-publisher/README.md) 使用原 LiveSync `1.0.38` / Commonlib `0.1.42` 环境重新打包。保留当前 `reader.json`、服务账号和 Git 发布器的配置。暂停现有 reader 的调度并等运行中的任务结束，备份和替换 `/opt/obsidian-blog-publisher/reader.cjs`，然后恢复原调度。校验新 reader 的说说导出时，可以运行以下只读检查。

```sh
sudo -u obsidian-publisher env LIVESYNC_READER_CONFIG=/etc/obsidian-blog-publisher/reader.json \
  /opt/obsidian-blog-publisher/bin/node /opt/obsidian-blog-publisher/reader.cjs --say-dry-run
```

创建 root 专用的 `/etc/obsidian-blog-publisher/say.env`，权限 `0600`。填入 Worker 地址以及同一个令牌。

```dotenv
SAY_PUBLISH_URL=https://blog-say.example.workers.dev
SAY_PUBLISH_TOKEN=实际令牌
```

将 `ops/obsidian-publisher/obsidian-blog-say.service` 和 `obsidian-blog-say.timer` 安装到 `/etc/systemd/system/`。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now obsidian-blog-say.timer
sudo systemctl start obsidian-blog-say.service
sudo journalctl -u obsidian-blog-say.service -n 20 --no-pager
```

日志会显示 `waiting_for_stability`、`published` 或 `idle`，以及公开条数和快照摘要。读取未完成、修订冲突、笔记无效、附件丢失或上传失败都会保留 Cloudflare 上次有效快照。完整扫描确认零条公开内容时会提交空清单。若无法确认当前库中存在 `Blog/` 数据，检查 reader 所连数据库和 LiveSync 同步范围。

### EdgeOne

本博客生产构建默认读取 `https://say.215320.xyz`。迁移 Worker 或验证预览站时，可在 Next.js 运行环境设置 `SAY_API_URL` 覆盖默认地址，并让 ECS 配置指向对应服务。这三个页面沿用仓库中 `/workouts` 已使用的请求时渲染模式。Worker 和 Next.js 均使用 `no-store`。如果项目另有缓存规则或 `/say` 的重定向规则，为 `/` 和 `/say*` 保留动态响应并清理旧重定向缓存。曾记住永久重定向的浏览器，可用无痕窗口复核。站点上线这次功能需要部署一次。 [EdgeOne Next.js 支持](https://pages.edgeone.ai/document/framework-nextjs)

### 验收

本地执行 `npm run check`、`npm test`、`npm run build`，再用 `node --test test/smoke-say-site.mjs` 检查生产模式下的实时更新。该 HTTP 测试在本机回环地址启动 Next 和 Worker 测试替身。

上线后取一条测试笔记，依次确认草稿无公开记录、发布图文后首页与详情可见、修改和重命名后原链接仍可用、取消勾选后原单条和仅被它引用的图片均返回 404。在博客部署控制台确认整个过程没有新增构建。Worker 的 `GET /v1/snapshot` 中 `complete: true`、`entries: []` 表示已发布有效空清单。首页遇到远端不可用时仍可展示其他内容，列表会提示暂时无法加载。
