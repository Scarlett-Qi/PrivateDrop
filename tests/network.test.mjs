import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  identity,
  rotate,
  random,
  routedChunk,
  chunkData,
  aes,
  seal,
  partLabel,
} from '../public/core.js';
import { planFor } from '../public/network.js';

const app = 'https://drop.example.org',
  direct = 'https://v6.example.org:10443';
test('automatic selection respects the LAN, then a reachable IPv6 endpoint, then the primary', () => {
  assert.equal(planFor('auto', 'lan', direct).active, 'lan');
  assert.equal(planFor('auto', 'tunnel', direct).active, 'ipv6');
  assert.equal(planFor('auto', 'tunnel', '').active, 'tunnel');
  assert.equal(planFor('auto', 'origin', '').active, 'origin');
  assert.equal(planFor('prefer', 'lan', direct).active, 'ipv6');
  assert.equal(planFor('prefer', 'lan', '').active, 'lan');
  assert.equal(planFor('origin', 'tunnel', direct).active, 'tunnel');
  for (const mode of ['lan', 'tunnel']) {
    assert.equal(planFor(mode, 'origin', direct).active, 'blocked');
    assert.equal(planFor(mode, mode, direct).required, mode);
  }
});
test('isolated direct listener enforces origin, scoped grants, roster changes and ingress constraints', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-route-'));
  const server = spawn(
    process.execPath,
    [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        DATA_DIR: dir,
        PORT: '0',
        LAN_PORT: '0',
        MAIN_ROUTE: 'tunnel',
        APP_ORIGIN: app,
        DIRECT_HOST: '127.0.0.1',
        DIRECT_ORIGIN: direct,
        DIRECT_PORT: '0',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  t.after(async () => {
    if (server.exitCode === null) {
      const done = once(server, 'exit');
      server.kill();
      await done;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const origins = {};
  for await (const line of createInterface({ input: server.stdout })) {
    const hit = line.match(/(http:\/\/127\.0\.0\.1:\d+) (lan|tunnel|direct)$/);
    if (hit) origins[hit[2]] = hit[1];
    if (Object.keys(origins).length === 3) break;
  }
  assert.equal(Object.keys(origins).length, 3);
  const owner = await identity(random());
  owner.member.name = 'test';
  delete owner.member.raw;
  const token = owner.local.token;
  async function call(path, body, ingress = 'tunnel', want = 200, extra = {}) {
    const res = await fetch(origins[ingress] + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Private-Drop': '1', Authorization: 'Bearer ' + token, ...extra },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, want, path);
    return res.headers.get('content-type').includes('json')
      ? res.json()
      : new Uint8Array(await res.arrayBuffer());
  }
  await call('setup', {
    code: readFileSync(join(dir, 'setup-code'), 'utf8').trim(),
    owner: (await rotate(owner.local, [owner.member])).devices[0],
  });
  const state = await call('state');
  assert.equal(state.routes.primary, 'tunnel');
  assert.equal((await call('state?r=' + state.r, undefined, 'lan')).routes.primary, 'lan');
  assert.equal(
    (await call('route', undefined, 'tunnel', 200, { 'X-Forwarded-For': '127.0.0.1' })).primary,
    'tunnel',
  );
  const csp = (await fetch(origins.tunnel)).headers.get('content-security-policy');
  assert.ok(csp.includes("connect-src 'self' " + direct + ';'));
  async function via(path, method, auth, status, body, origin = app) {
    const res = await fetch(origins.direct + path, {
      method,
      headers: { Origin: origin, ...(auth ? { Authorization: auth } : {}) },
      body,
    });
    assert.equal(res.status, status, method + ' ' + path);
    assert.equal(res.headers.get('access-control-allow-origin'), origin === app ? app : null);
    return res;
  }
  for (const path of [
    '/',
    '/readyz',
    '/api/info',
    '/api/state',
    '/api/rotate',
    '/api/grant',
    '/api/setup',
    '/api/join',
    '/sw.js',
  ])
    await via(path, 'GET', 'Bearer ' + token, 404);
  await via('/probe', 'GET', null, 403, undefined, 'https://foreign.example.org');
  assert.equal(
    (await (await via('/probe', 'GET', null, 200)).json()).instance,
    state.routes.instance,
  );
  const id = random(16),
    path = '/api/blob/' + id + '/0';
  const data = new Uint8Array(43).fill(9);
  await call('start', { id, v: 1, size: 15 });
  await call('grant', { id, method: 'GET' }, 'tunnel', 404);
  await call('grant', { id, method: 'DELETE' }, 'tunnel', 400);
  const { grant, ttl } = await call('grant', { id, method: 'PUT' });
  assert.equal(ttl, 90000);
  const put = 'Drop ' + grant;
  await via(path, 'OPTIONS', null, 204);
  await via(path, 'PUT', 'Bearer ' + token, 401, data);
  await via(path, 'PUT', put, 403, data, 'https://foreign.example.org');
  await via(path, 'GET', put, 401);
  await via('/api/blob/' + random(16) + '/0', 'PUT', put, 401, data);
  await via(path, 'PUT', put, 200, data);
  await via(path, 'PUT', put, 200, new Uint8Array(43));
  await call('send', { id, v: 1, size: 15, box: random() });
  await call('grant', { id, method: 'PUT' }, 'tunnel', 404);
  const get = 'Drop ' + (await call('grant', { id, method: 'GET' })).grant;
  const downloaded = await via(path, 'GET', get, 200);
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), data);
  await call(path.slice(5), undefined, 'tunnel', 409, { 'X-Drop-Route': 'lan' });
  assert.deepEqual(
    await call(path.slice(5), undefined, 'lan', 200, { 'X-Drop-Route': 'lan' }),
    data,
  );
  await call('rotate', await rotate(owner.local, [owner.member], { 1: random() }));
  await via(path, 'GET', get, 401);
});
test('fallback reuses a chunk, rejects corrupt direct bytes, never sends a device token off origin', async (t) => {
  const id = random(16),
    token = random(),
    grant = random(),
    local = { token };
  const meta = { id, v: 1, author: random(16), size: 8 };
  const key = await aes(random()),
    data = new Uint8Array(8).fill(2);
  const cipher = await seal(key, data, partLabel(meta, 0));
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    if (url === '/api/grant') return Response.json({ grant, ttl: 90000 });
    if (url.startsWith(direct))
      return init.method === 'PUT'
        ? new Response(null, { status: 502 })
        : new Response(new Uint8Array(cipher.length));
    return new Response(cipher);
  });
  let failures = 0;
  const io = { plan: planFor('auto', 'tunnel', direct), fallback: () => failures++ };
  assert.deepEqual(await chunkData(local, meta, key, 0, undefined, io), data);
  let primary = 0;
  await routedChunk(
    io,
    token,
    id,
    0,
    undefined,
    async (path) => {
      assert.equal(path, 'blob/' + id + '/0');
      primary++;
    },
    null,
    cipher,
  );
  assert.equal(failures, 2);
  assert.equal(primary, 1);
  for (const [url, init] of calls.filter(([url]) => url.startsWith(direct))) {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Drop ' + grant);
    assert.equal(url, direct + '/api/blob/' + id + '/0');
    if (init.method === 'PUT') assert.equal(init.body, cipher);
  }
  await assert.rejects(
    routedChunk(io, token, id, 0, AbortSignal.abort(), () => primary++, null, cipher),
  );
  assert.equal(primary, 1);
});
