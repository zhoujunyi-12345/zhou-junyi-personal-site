import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

const ALLOWED_ORIGIN = 'https://zhoujunyi-12345.github.io';

const LIMITS = {
  name: 24,
  message: 180,
  list: 12,
  portfolioBytes: 512 * 1024,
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

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

function parseCookies(header = '') {
  return header.split(';').reduce((cookies, part) => {
    const index = part.indexOf('=');
    if (index < 0) return cookies;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try { cookies[key] = decodeURIComponent(value); }
      catch (_error) { cookies[key] = value; }
    }
    return cookies;
  }, {});
}

function visitorKeyFrom(request) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  let visitorId = request.headers.get('x-visitor-id') || cookies.zj_visitor;
  if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) {
    visitorId = crypto.randomUUID();
  }
  const ip = (
    request.headers.get('x-nf-client-connection-ip')
    || request.headers.get('x-forwarded-for')
    || 'unknown'
  ).split(',')[0].trim();
  const key = crypto
    .createHash('sha256')
    .update(`${visitorId}:${ip}`)
    .digest('hex');
  return { visitorId, key };
}

function portfolioVisitorKeyFrom(request) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const visitorId = request.headers.get('x-visitor-id') || cookies.zj_visitor;
  if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) return null;
  return crypto.createHash('sha256').update(`portfolio:${visitorId}`).digest('hex');
}

function publicMessage(record) {
  return {
    id: record.id,
    name: record.name,
    content: record.content,
    createdAt: record.createdAt,
  };
}

async function listValues(store, prefix) {
  const result = await store.list({ prefix });
  const blobs = Array.isArray(result?.blobs) ? result.blobs : [];
  const items = await Promise.all(
    blobs.map((blob) => store.get(blob.key, { type: 'json' })),
  );
  return items.filter(Boolean);
}

export function createHandler(store) {
  return async (request) => {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/\.netlify\/functions\/api/, '') || '/';
    const method = request.method.toUpperCase();

    if (method === 'GET' && (route === '/health' || route === '/api/health')) {
      return json({ ok: true, service: 'zhou-junyi-personal-site' });
    }

    if (method === 'GET' && (route === '/stats' || route === '/api/stats')) {
      const [visitors, messageKeys] = await Promise.all([
        listValues(store, 'visitor:'),
        store.list({ prefix: 'message:' }),
      ]);
      const visits = visitors.reduce((sum, visitor) => sum + Number(visitor.visits || 0), 0);
      return json({
        visits,
        visitors: visitors.length,
        messages: Array.isArray(messageKeys?.blobs) ? messageKeys.blobs.length : 0,
      });
    }

    if (method === 'POST' && (route === '/visit' || route === '/api/visit')) {
      const { visitorId, key } = visitorKeyFrom(request);
      const storeKey = `visitor:${key}`;
      const current = await store.get(storeKey, { type: 'json' });
      const now = new Date().toISOString();
      const visitor = {
        firstSeen: current?.firstSeen || now,
        lastSeen: now,
        visits: Number(current?.visits || 0) + 1,
      };
      await store.setJSON(storeKey, visitor);

      const amongAll = await listValues(store, 'visitor:');
      const visits = amongAll.reduce((sum, item) => sum + Number(item.visits || 0), 0);
      const secure = url.protocol === 'https:' ? '; Secure' : '';
      return json(
        { visits, visitors: amongAll.length },
        201,
        {
          'Set-Cookie': `zj_visitor=${encodeURIComponent(visitorId)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`,
        },
      );
    }

    if (method === 'GET' && (route === '/messages' || route === '/api/messages')) {
      const requestedLimit = Number.parseInt(url.searchParams.get('limit') || '', 10);
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(LIMITS.list, Math.max(1, requestedLimit))
        : 8;
      const messages = (await listValues(store, 'message:'))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, limit)
        .map(publicMessage);
      return json({ messages });
    }

    if (method === 'POST' && (route === '/messages' || route === '/api/messages')) {
      let body;
      try {
        const raw = await request.text();
        if (raw.length > 16_384) return json({ error: '请求内容过大。' }, 413);
        body = JSON.parse(raw);
      } catch (_error) {
        return json({ error: '请求内容不是有效的 JSON。' }, 400);
      }
      if (!body || typeof body !== 'object') {
        return json({ error: '请求内容格式不正确。' }, 400);
      }
      if (typeof body.website === 'string' && body.website.trim()) {
        return json({ error: '提交未通过验证。' }, 400);
      }
      if (typeof body.name !== 'string' || typeof body.content !== 'string') {
        return json({ error: '请填写称呼和留言内容。' }, 400);
      }

      const name = cleanText(body.name).replace(/\s+/g, ' ');
      const content = cleanText(body.content);
      if (!name || !content) {
        return json({ error: '请填写称呼和留言内容。' }, 400);
      }
      if (charLength(name) > LIMITS.name) {
        return json({ error: `称呼不能超过 ${LIMITS.name} 个字。` }, 400);
      }
      if (charLength(content) > LIMITS.message) {
        return json({ error: `留言不能超过 ${LIMITS.message} 个字。` }, 400);
      }
      if ((content.match(/https?:\/\/|www\./gi) || []).length > 1) {
        return json({ error: '留言中最多保留 1 个网址。' }, 400);
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const message = { id, name, content, createdAt: now };
      const suffix = `${Date.now().toString().padStart(13, '0')}:${id}`;
      await store.setJSON(`message:${suffix}`, message);
      const count = (await store.list({ prefix: 'message:' }))?.blobs?.length || 1;
      return json({ message, count }, 201);
    }

    const portfolioMatch = route.match(/^\/(?:api\/)?portfolio\/(wardrobe|items)$/);
    if (portfolioMatch) {
      const project = portfolioMatch[1];
      const visitorKey = portfolioVisitorKeyFrom(request);
      if (!visitorKey) {
        return json({ error: '缺少浏览器同步标识。' }, 400);
      }
      const storeKey = `portfolio:${project}:${visitorKey}`;

      if (method === 'GET') {
        const record = await store.get(storeKey, { type: 'json' });
        return json({
          data: record?.data ?? null,
          updatedAt: record?.updatedAt ?? null,
        });
      }

      if (method === 'PUT') {
        let body;
        try {
          const raw = await request.text();
          if (Buffer.byteLength(raw) > LIMITS.portfolioBytes) {
            return json({ error: '作品集数据过大，无法同步。' }, 413);
          }
          body = JSON.parse(raw);
        } catch (_error) {
          return json({ error: '请求内容不是有效的 JSON。' }, 400);
        }
        if (!body || typeof body !== 'object' || body.data == null || typeof body.data !== 'object') {
          return json({ error: '作品集数据格式不正确。' }, 400);
        }

        const updatedAt = new Date().toISOString();
        await store.setJSON(storeKey, { data: body.data, updatedAt });
        return json({ ok: true, updatedAt });
      }
    }

    return json({ error: '接口不存在。' }, 404);
  };
}

let cachedHandler;

export default async (request) => {
  cachedHandler ||= createHandler(getStore({ name: 'zhou-junyi-site', consistency: 'strong' }));
  const origin = request.headers.get('origin');
  const corsHeaders = origin === ALLOWED_ORIGIN
    ? {
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,X-Visitor-Id',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      }
    : {};

  if (origin === ALLOWED_ORIGIN && request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const response = await cachedHandler(request);
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }
  return response;
};

export const config = {
  path: ['/api/*'],
};
