import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createHandler } from '../netlify/functions/api.mjs';

function createMemoryStore() {
  const values = new Map();
  return {
    async get(key) {
      return values.has(key) ? structuredClone(values.get(key)) : null;
    },
    async setJSON(key, value) {
      values.set(key, structuredClone(value));
    },
    async list({ prefix = '' } = {}) {
      return {
        blobs: [...values.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };
}

test('Netlify 函数：访问统计与留言流程', async () => {
  const handler = createHandler(createMemoryStore());

  const health = await handler(new Request('https://example.netlify.app/api/health'));
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const visit = await handler(new Request('https://example.netlify.app/api/visit', {
    method: 'POST',
  }));
  assert.equal(visit.status, 201);
  assert.match(visit.headers.get('set-cookie'), /zj_visitor=/);
  assert.deepEqual(await visit.json(), { visits: 1, visitors: 1 });

  const created = await handler(new Request('https://example.netlify.app/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '访客', content: '你好，网站很漂亮！' }),
  }));
  assert.equal(created.status, 201);
  assert.equal((await created.json()).message.name, '访客');

  const list = await handler(new Request('https://example.netlify.app/api/messages?limit=4'));
  const listBody = await list.json();
  assert.equal(listBody.messages.length, 1);
  assert.equal(listBody.messages[0].content, '你好，网站很漂亮！');
});

test('Netlify 函数：作品集快照按浏览器隔离保存', async () => {
  const handler = createHandler(createMemoryStore());
  const visitorId = randomUUID();
  const payload = {
    data: {
      items: [
        { id: 'one', name: '台灯', category: '家居', status: '常用' },
      ],
    },
  };

  const saved = await handler(new Request('https://example.netlify.app/api/portfolio/items', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-visitor-id': visitorId,
    },
    body: JSON.stringify(payload),
  }));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).ok, true);

  const restored = await handler(new Request('https://example.netlify.app/api/portfolio/items', {
    headers: { 'x-visitor-id': visitorId },
  }));
  assert.deepEqual((await restored.json()).data, payload.data);

  const isolated = await handler(new Request('https://example.netlify.app/api/portfolio/items', {
    headers: { 'x-visitor-id': randomUUID() },
  }));
  assert.equal((await isolated.json()).data, null);
});
