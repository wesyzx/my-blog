<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 博客验证与发布顺序（2026-12-24 起）

- `dev` 对应 Cloudflare，`staging` 对应 EO 国际，`main` 对应 EO 国内。每次只向当前验证阶段的分支推送。验证通过后再推进已验收的提交，修复上线后同步回开发分支，避免夹带未验收功能。
- 新功能、新结构和布局调整先在 Cloudflare 独立验证站 `blog.215320.xyz` 验证布局、观感、技术结构及 Workers 交互。通过后，再到 EO 国际站 `blog.guanyan.me` 构建并实测相同功能。
- 已有功能修复优先从 EO 国际站 `blog.guanyan.me` 开始，复现问题并验证修复。涉及 Cloudflare Workers 时也要验证对应运行时。
- EO 国内站 `guanyan.me` 是最终对客站。国际站实测通过后才发布国内，发布后复核用户可见结果及国内特有配置。构建成功不能代替功能验证。
- 推送前核对分支与自动构建触发条件。验证阶段避免推送到会触发国内生产构建的分支，减少重复构建。
