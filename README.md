# 周俊屹 · 个人网站

这是课程提交用的完整个人网站项目：保留原有动态视觉作品集，并接入可实际工作的 Node.js 后端、持久数据存储和公开留言墙。

- 公开提交网址（GitHub Pages）：<https://zhoujunyi-12345.github.io/zhou-junyi-personal-site/>
- 线上后端服务：<https://zhou-junyi-personal-site.netlify.app>
- GitHub 仓库：<https://github.com/zhoujunyi-12345/zhou-junyi-personal-site>

## 在线功能

- 原有 6 个章节的动态视觉、横向滚动、古筝音色、猫咪互动和声波效果
- 站内可交互的个人作品集《我的衣柜》：衣物管理、穿搭、洗护、断舍离、本地/JSON 备份和浏览器云端同步
- 站内 Vite + React 作品集《手边》：极简物品清单、分类筛选、本地存储、浅色/深色切换和浏览器云端同步
- 后端访问统计：展示累计访问次数与独立访客记录
- 公开留言墙：访客填写称呼和留言，保存后立即显示
- 前后端校验：长度限制、文本清理、蜜罐字段、请求频率限制
- 移动端适配：窄屏自动改为纵向阅读
- 健康检查接口，便于部署平台确认服务正常

## 技术栈

- 前端：HTML、CSS、原生 JavaScript
- 后端：Node.js、Express
- 本地数据库：SQLite（Node.js 内置 `node:sqlite`）
- 线上持久存储：Netlify Blobs（免费托管，无需额外数据库账户）
- 第二个作品集源码：Vite + React，位于 `projects/item-list/`
- 安全与限流：Helmet、express-rate-limit
- 测试：Node.js 内置测试运行器

> 需要 Node.js 22.5 或更高版本。本项目使用 Node.js 24 开发。

## 本地运行

```bash
npm install
npm start
```

打开 <http://localhost:3000>。首次访问会自动创建 `data/site.db`。

开发时可以运行：

```bash
npm run dev
```

## 运行测试

```bash
npm test
```

测试覆盖健康检查、访问统计、留言提交、参数校验、留言读取、API 404 处理，以及 Netlify 部署版本的存储流程。

## 后端接口

| 方法 | 地址 | 用途 |
| --- | --- | --- |
| `GET` | `/api/health` | 服务健康检查 |
| `GET` | `/api/stats` | 获取访问次数、独立访客数、留言总数 |
| `POST` | `/api/visit` | 记录一次访问，并通过 Cookie 识别回访 |
| `GET` | `/api/messages?limit=8` | 读取最新公开留言 |
| `POST` | `/api/messages` | 发布留言 |
| `GET` | `/api/portfolio/wardrobe` | 读取当前浏览器的衣柜作品集同步数据 |
| `PUT` | `/api/portfolio/wardrobe` | 保存当前浏览器的衣柜作品集同步数据 |
| `GET` | `/api/portfolio/items` | 读取当前浏览器的物品清单同步数据 |
| `PUT` | `/api/portfolio/items` | 保存当前浏览器的物品清单同步数据 |

发布留言的请求示例：

```json
{
  "name": "一位访客",
  "content": "网站很有温度，继续加油！"
}
```

## 环境变量

复制 `.env.example` 后按需设置：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 服务端口 |
| `DB_PATH` | `./data/site.db` | SQLite 数据库文件位置 |
| `NODE_ENV` | `development` | 生产环境设为 `production` |

部署平台通常会直接注入 `PORT`。

## 部署

前端通过 GitHub Pages 发布，后端使用 Netlify Functions 和 Netlify Blobs。`docs/` 是 GitHub Pages 的发布目录，`public/` 是本地 Express 与 Netlify 使用的静态目录。GitHub Pages 页面会自动连接 Netlify 的公开 API，并已配置跨域和访客标识。`netlify.toml` 已配置好静态目录和 Serverless Function：

- 发布目录：`public`
- 函数目录：`netlify/functions`
- 线上接口入口：`netlify/functions/api.mjs`
- 线上数据存储：Netlify Blobs

在 Netlify 中导入本 GitHub 仓库后，不需要填写 Build Command，直接发布即可。首页、静态资源和 `/api/*` 由同一个公开网址提供，不需要额外配置跨域，留言与访问统计会持久保存。

`render.yaml` 也保留了传统 Node Web Service 的配置，便于以后迁移到 Render；免费 Render 实例的本地磁盘属于临时文件系统，如果使用该方案并需要长期保留留言，应升级并挂载持久磁盘。

## 项目结构

```text
.
├── public/
│   ├── index.html        # 个人网站主页、留言墙与前端交互
│   ├── items/            # 手边物品清单 Vite 构建产物
│   └── portfolio/
│       └── index.html    # 站内可交互作品集《我的衣柜》
├── docs/
│   ├── index.html        # GitHub Pages 发布副本
│   ├── items/            # GitHub Pages 物品清单构建产物
│   └── portfolio/
│       └── index.html    # GitHub Pages 站内作品集
├── projects/
│   └── item-list/        # Vite + React 极简物品清单源码
├── netlify/
│   └── functions/
│       └── api.mjs       # 线上 Netlify 函数与 Blobs 持久存储
├── src/
│   └── app.js            # Express 应用、SQLite 表结构与 API
├── test/
│   ├── api.test.js       # Express 后端自动测试
│   └── netlify-handler.test.js
├── server.js             # 服务启动与优雅退出
├── netlify.toml          # Netlify 发布与函数配置
├── render.yaml           # Render 部署配置
├── package.json
└── .env.example
```

## 内容说明

页面中的个人经历、学校、成绩、艺术等级和作品集链接均来自原个人网站；本次改造只新增后端功能并更新尾声引导文字。
