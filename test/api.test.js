import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';

let app;
let close;
let baseUrl;
let server;

before(async () => {
  ({ app, close } = createApp({ dbPath: ':memory:', testing: true }));
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  close();
});

test('健康检查返回正常状态', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: 'zhou-junyi-personal-site',
  });
});

test('访问统计会记录访问次数和独立访客', async () => {
  const first = await fetch(`${baseUrl}/api/visit`, { method: 'POST' });
  assert.equal(first.status, 201);
  const cookie = first.headers.get('set-cookie');
  assert.match(cookie, /zj_visitor=/);
  assert.deepEqual(await first.json(), { visits: 1, visitors: 1 });

  const second = await fetch(`${baseUrl}/api/visit`, {
    method: 'POST',
    headers: { cookie: cookie.split(';')[0] },
  });
  assert.equal(second.status, 201);
  assert.deepEqual(await second.json(), { visits: 2, visitors: 1 });
});

test('留言可以提交、读取，并会做基本校验', async () => {
  const invalid = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '', content: '' }),
  });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '  一位访客  ',
      content: '  网站很有温度，继续加油！  ',
    }),
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.message.name, '一位访客');
  assert.equal(createdBody.message.content, '网站很有温度，继续加油！');
  assert.equal(createdBody.count, 1);

  const list = await fetch(`${baseUrl}/api/messages?limit=4`);
  assert.equal(list.status, 200);
  const listBody = await list.json();
  assert.equal(listBody.messages.length, 1);
  assert.equal(listBody.messages[0].name, '一位访客');
});

test('未知 API 返回 JSON 404', async () => {
  const response = await fetch(`${baseUrl}/api/not-found`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: '接口不存在。' });
});

test('作品集数据会按浏览器标识保存和恢复', async () => {
  const visitorId = randomUUID();
  const headers = {
    'content-type': 'application/json',
    'x-visitor-id': visitorId,
  };
  const payload = {
    data: {
      items: [
        {
          id: 'item-1',
          name: '降噪耳机',
          category: '数码',
          purchasedAt: '2026-09-01',
          price: 499,
          status: '常用',
          notes: '通勤使用',
        },
      ],
    },
  };

  const missingIdentity = await fetch(`${baseUrl}/api/portfolio/items`);
  assert.equal(missingIdentity.status, 400);

  const saved = await fetch(`${baseUrl}/api/portfolio/items`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).ok, true);

  const restored = await fetch(`${baseUrl}/api/portfolio/items`, {
    headers: { 'x-visitor-id': visitorId },
  });
  assert.equal(restored.status, 200);
  const restoredBody = await restored.json();
  assert.deepEqual(restoredBody.data, payload.data);
  assert.match(restoredBody.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  const otherVisitor = await fetch(`${baseUrl}/api/portfolio/items`, {
    headers: { 'x-visitor-id': randomUUID() },
  });
  assert.deepEqual(await otherVisitor.json(), { data: null, updatedAt: null });
});
