# 周俊屹 · 个人网站

这是课程提交用的完整个人网站项目：保留原有动态视觉作品集，并接入可实际工作的 Node.js 后端、SQLite 数据库和公开留言墙。

## 在线功能

- 原有 6 个章节的动态视觉、横向滚动、古筝音色、猫咪互动和声波效果
- 后端访问统计：展示累计访问次数与独立访客记录
- 公开留言墙：访客填写称呼和留言，保存后立即显示
- 前后端校验：长度限制、文本清理、蜜罐字段、请求频率限制
- 移动端适配：窄屏自动改为纵向阅读
- 健康检查接口，便于部署平台确认服务正常

## 技术栈

- 前端：HTML、CSS、原生 JavaScript
- 后端：Node.js、Express
- 数据库：SQLite（Node.js 内置 `node:sqlite`）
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

测试覆盖健康检查、访问统计、留言提交、参数校验、留言读取与 API 404 处理。

## 后端接口

| 方法 | 地址 | 用途 |
| --- | --- | --- |
| `GET` | `/api/health` | 服务健康检查 |
| `GET` | `/api/stats` | 获取访问次数、独立访客数、留言总数 |
| `POST` | `/api/visit` | 记录一次访问，并通过 Cookie 识别回访 |
| `GET` | `/api/messages?limit=8` | 读取最新公开留言 |
| `POST` | `/api/messages` | 发布留言 |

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

项目包含 `render.yaml`，可在 Render 中通过 Blueprint 部署，也可以创建 Node Web Service 并填写：

- Build Command：`npm install`
- Start Command：`npm start`
- Health Check Path：`/api/health`

部署完成后，首页、静态资源和 `/api/*` 由同一个公开网址提供，不需要额外配置跨域。

Render 免费实例的本地磁盘属于临时文件系统；如果以后需要长期保留留言，建议升级并挂载持久磁盘，或把 SQLite 换成托管数据库。课程演示和当前访问期间可以正常使用。

## 项目结构

```text
.
├── public/
│   └── index.html        # 作品集页面、留言墙与前端交互
├── src/
│   └── app.js            # Express 应用、SQLite 表结构与 API
├── test/
│   └── api.test.js       # 后端自动测试
├── server.js             # 服务启动与优雅退出
├── render.yaml           # Render 部署配置
├── package.json
└── .env.example
```

## 内容说明

页面中的个人经历、学校、成绩、艺术等级和作品集链接均来自原个人网站；本次改造只新增后端功能并更新尾声引导文字。
