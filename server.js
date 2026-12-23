import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const port = Number.parseInt(process.env.PORT || '3000', 10);
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'site.db');

const { app, close } = createApp({ dbPath });
const server = app.listen(port, () => {
  console.log(`周俊屹个人网站已启动：http://localhost:${port}`);
});

function shutdown(signal) {
  console.log(`收到 ${signal}，正在关闭服务…`);
  server.close(() => {
    close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
