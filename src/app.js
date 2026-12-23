import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');

const LIMITS = {
  name: 24,
  message: 180,
  list: 12,
};

function charLength(value) {
  return [...value].length;
}

function cleanText(value) {
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function parseCookies(header = '') {
  return header.split(';').reduce((cookies, part) => {
    const index = part.indexOf('=');
    if (index < 0) return cookies;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
    return cookies;
  }, {});
}

function visitorKeyFrom(request) {
  const cookies = parseCookies(request.headers.cookie);
  let visitorId = cookies.zj_visitor;

  if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) {
    visitorId = crypto.randomUUID();
  }

  const key = crypto
    .createHash('sha256')
    .update(`${visitorId}:${request.ip || 'unknown'}`)
    .digest('hex');

  return { visitorId, key };
}

function toPublicMessage(row) {
  return {
    id: row.id,
    name: row.name,
    content: row.content,
    createdAt: row.created_at,
  };
}

export function createApp(options = {}) {
  const dbPath = options.dbPath || path.resolve(__dirname, '..', 'data', 'site.db');
  const testing = options.testing === true || process.env.NODE_ENV === 'test';

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS visitors (
      visitor_key TEXT PRIMARY KEY,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      visits INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      is_visible INTEGER NOT NULL DEFAULT 1
    );

    CREATE INDEX IF NOT EXISTS idx_messages_visible_created
      ON messages (is_visible, created_at DESC, id DESC);
  `);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: '16kb' }));

  if (!testing) {
    app.use(
      '/api/messages',
      rateLimit({
        windowMs: 10 * 60 * 1000,
        limit: 8,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        skip: (request) => request.method !== 'POST',
        message: { error: '留言太频繁了，请稍后再试。' },
      }),
    );
    app.use(
      '/api/visit',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 30,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: '访问太频繁了，请稍后再试。' },
      }),
    );
  }

  app.get('/api/health', (_request, response) => {
    response.json({ ok: true, service: 'zhou-junyi-personal-site' });
  });

  app.get('/api/stats', (_request, response) => {
    const visits = db.prepare('SELECT COALESCE(SUM(visits), 0) AS total FROM visitors').get().total;
    const visitors = db.prepare('SELECT COUNT(*) AS total FROM visitors').get().total;
    const messages = db
      .prepare('SELECT COUNT(*) AS total FROM messages WHERE is_visible = 1')
      .get().total;

    response.set('Cache-Control', 'no-store');
    response.json({ visits, visitors, messages });
  });

  app.post('/api/visit', (request, response) => {
    const { visitorId, key } = visitorKeyFrom(request);
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO visitors (visitor_key, first_seen, last_seen, visits)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(visitor_key) DO UPDATE SET
         last_seen = excluded.last_seen,
         visits = visits + 1`,
    ).run(key, now, now);

    const visits = db.prepare('SELECT COALESCE(SUM(visits), 0) AS total FROM visitors').get().total;
    const visitors = db.prepare('SELECT COUNT(*) AS total FROM visitors').get().total;

    response.cookie('zj_visitor', visitorId, {
      maxAge: 365 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: 'lax',
      secure: request.secure,
    });
    response.set('Cache-Control', 'no-store');
    response.status(201).json({ visits, visitors });
  });

  app.get('/api/messages', (request, response) => {
    const requestedLimit = Number.parseInt(request.query.limit, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(LIMITS.list, Math.max(1, requestedLimit))
      : 8;

    const rows = db
      .prepare(
        `SELECT id, name, content, created_at
         FROM messages
         WHERE is_visible = 1
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(limit);

    response.set('Cache-Control', 'no-store');
    response.json({ messages: rows.map(toPublicMessage) });
  });

  app.post('/api/messages', (request, response) => {
    if (!request.body || typeof request.body !== 'object') {
      return response.status(400).json({ error: '请求内容格式不正确。' });
    }

    const honeypot = typeof request.body.website === 'string' ? request.body.website.trim() : '';
    if (honeypot) {
      return response.status(400).json({ error: '提交未通过验证。' });
    }

    if (typeof request.body.name !== 'string' || typeof request.body.content !== 'string') {
      return response.status(400).json({ error: '请填写称呼和留言内容。' });
    }

    const name = cleanText(request.body.name).replace(/\s+/g, ' ');
    const content = cleanText(request.body.content);

    if (!name || !content) {
      return response.status(400).json({ error: '请填写称呼和留言内容。' });
    }
    if (charLength(name) > LIMITS.name) {
      return response.status(400).json({ error: `称呼不能超过 ${LIMITS.name} 个字。` });
    }
    if (charLength(content) > LIMITS.message) {
      return response.status(400).json({ error: `留言不能超过 ${LIMITS.message} 个字。` });
    }

    const urlMatches = content.match(/https?:\/\/|www\./gi) || [];
    if (urlMatches.length > 1) {
      return response.status(400).json({ error: '留言中最多保留 1 个网址。' });
    }

    const createdAt = new Date().toISOString();
    const result = db
      .prepare('INSERT INTO messages (name, content, created_at, is_visible) VALUES (?, ?, ?, 1)')
      .run(name, content, createdAt);

    const message = {
      id: Number(result.lastInsertRowid),
      name,
      content,
      createdAt,
    };
    const count = db
      .prepare('SELECT COUNT(*) AS total FROM messages WHERE is_visible = 1')
      .get().total;

    response.status(201).json({ message, count });
  });

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: '接口不存在。' });
  });

  app.use(express.static(publicDir, { extensions: ['html'] }));

  app.use((error, _request, response, _next) => {
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ error: '请求内容过大。' });
    }
    if (error instanceof SyntaxError) {
      return response.status(400).json({ error: '请求内容不是有效的 JSON。' });
    }
    console.error(error);
    response.status(500).json({ error: '服务器暂时出了点问题，请稍后再试。' });
  });

  return {
    app,
    db,
    close: () => db.close(),
  };
}
