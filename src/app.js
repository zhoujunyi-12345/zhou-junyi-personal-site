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
  portfolioBytes: 512 * 1024,
};
const PORTFOLIO_PROJECTS = new Set(['wardrobe', 'items']);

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

function portfolioVisitorKeyFrom(request) {
  const cookies = parseCookies(request.headers.cookie);
  const visitorId = request.headers['x-visitor-id'] || cookies.zj_visitor;
  if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) return null;
  return crypto.createHash('sha256').update(`portfolio:${visitorId}`).digest('hex');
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

    CREATE TABLE IF NOT EXISTS portfolio_snapshots (
      project TEXT NOT NULL,
      visitor_key TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project, visitor_key)
    );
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
  const standardJson = express.json({ limit: '16kb' });
  const portfolioJson = express.json({ limit: '512kb' });
  app.use((request, response, next) => {
    const parser = request.path.startsWith('/api/portfolio/') ? portfolioJson : standardJson;
    return parser(request, response, next);
  });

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
    app.use(
      '/api/portfolio',
      rateLimit({
        windowMs: 60 * 1000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: '同步太频繁了，请稍后再试。' },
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

  app.get('/api/portfolio/:project', (request, response) => {
    const { project } = request.params;
    if (!PORTFOLIO_PROJECTS.has(project)) {
      return response.status(404).json({ error: '作品集不存在。' });
    }
    const visitorKey = portfolioVisitorKeyFrom(request);
    if (!visitorKey) {
      return response.status(400).json({ error: '缺少浏览器同步标识。' });
    }

    const row = db
      .prepare('SELECT data_json, updated_at FROM portfolio_snapshots WHERE project = ? AND visitor_key = ?')
      .get(project, visitorKey);
    response.set('Cache-Control', 'no-store');
    if (!row) {
      return response.json({ data: null, updatedAt: null });
    }
    try {
      return response.json({ data: JSON.parse(row.data_json), updatedAt: row.updated_at });
    } catch (_error) {
      return response.json({ data: null, updatedAt: row.updated_at });
    }
  });

  app.put('/api/portfolio/:project', (request, response) => {
    const { project } = request.params;
    if (!PORTFOLIO_PROJECTS.has(project)) {
      return response.status(404).json({ error: '作品集不存在。' });
    }
    const visitorKey = portfolioVisitorKeyFrom(request);
    if (!visitorKey) {
      return response.status(400).json({ error: '缺少浏览器同步标识。' });
    }
    if (!request.body || typeof request.body !== 'object' || request.body.data == null) {
      return response.status(400).json({ error: '缺少作品集数据。' });
    }
    if (typeof request.body.data !== 'object') {
      return response.status(400).json({ error: '作品集数据格式不正确。' });
    }

    const dataJson = JSON.stringify(request.body.data);
    if (Buffer.byteLength(dataJson) > LIMITS.portfolioBytes) {
      return response.status(413).json({ error: '作品集数据过大，无法同步。' });
    }
    const updatedAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO portfolio_snapshots (project, visitor_key, data_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(project, visitor_key) DO UPDATE SET
         data_json = excluded.data_json,
         updated_at = excluded.updated_at`,
    ).run(project, visitorKey, dataJson, updatedAt);

    response.set('Cache-Control', 'no-store');
    response.json({ ok: true, updatedAt });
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
