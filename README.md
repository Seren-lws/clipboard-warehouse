# ✿ 剪贴板仓库

轻量快速的个人剪贴板管理工具，PWA 支持，可安装到手机桌面。

## 功能

- 📝 快速记录，打开即写，支持 **加粗** 和 ==高亮==
- 🏷️ 独立标签系统，常用标签一键打（可增删、重命名）
- ✎ 备注（复制时不会带上）
- 📌 钉选置顶 · ♥ 收藏
- 📋 一键复制纯正文（不带标签和格式符号）
- 📅 日历视图，精确到日、显示条数
- 🔍 全文搜索（内容 / 标签 / 备注）
- 📤 按标签/日期/全局导出（TXT / JSON）
- 🖼️ 图片和文件上传（Supabase Storage）
- 🛠️ 格式整理工具
- ✦ AI 洞察：选几条记录问 AI（需要登录）
- 🔒 邮箱密码登录，没登录看不到任何内容
- 📱 PWA 离线支持

## 部署步骤

### 1. Supabase 数据库初始化

进入 [Supabase Dashboard](https://supabase.com/dashboard) → 你的项目 → SQL Editor，
把 `supabase-init.sql` 的内容全部粘贴进去，点 Run。

### 2. 本地开发

```bash
npm install
npm run dev
```

### 3. 部署到 Vercel

1. 把项目推到 GitHub
2. 在 [Vercel](https://vercel.com) 导入这个仓库
3. 在 Vercel 的 Environment Variables 中添加：
   - `VITE_SUPABASE_URL` = 你的 Supabase URL
   - `VITE_SUPABASE_ANON_KEY` = 你的 anon key
   - `AI_API_KEY` = AI 服务的 key（不用 AI 洞察可以不填）
   - `AI_API_URL`（可选）= AI 服务地址，默认 `https://yunwu.ai/v1`
   - `AI_MODEL`（可选）= 模型名
4. 登录账号：在 Supabase Dashboard → Authentication → Users 里手动添加一个邮箱+密码的用户
5. 部署完成后访问网站，在手机浏览器中点「添加到主屏幕」即可当 App 用

## 技术栈

- React 18 + Vite
- Supabase (PostgreSQL + Storage)
- vite-plugin-pwa (Service Worker + Manifest)
