// Runs on loopback with disposable data. Requires Node 24 or newer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  random,
  identity,
  invitation,
  checkCode,
  rotate,
  readRing,
  readMessage,
  writeMessage,
  open,
  seal,
  pack,
  unpack,
  aes,
  partLabel,
  CHUNK,
} from '../public/core.js';
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'privatedrop-test-'));
let child, base;
async function launch() {
  child = spawn(process.execPath, [server], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      DATA_DIR: root,
      QUOTA_GIB: '1',
      KEEP_DAYS: '7',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  for await (const chunk of child.stdout) {
    const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
    if (url) {
      base = url[0];
      return;
    }
  }
  throw Error('server did not start');
}
async function stop() {
  if (child && child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill('SIGTERM');
    await done;
  }
}
async function call(user, path, body, expected = 200, method) {
  const raw = body instanceof Uint8Array;
  const res = await fetch(base + '/api/' + path, {
    method: method || (raw ? 'PUT' : body ? 'POST' : 'GET'),
    headers: { 'X-Private-Drop': '1', ...(user ? { Authorization: 'Bearer ' + user.token } : {}) },
    body: raw ? body : body == null ? undefined : JSON.stringify(body),
  });
  assert.equal(res.status, expected, path + ' returned ' + res.status);
  return res.headers.get('content-type').includes('json')
    ? res.json()
    : new Uint8Array(await res.arrayBuffer());
}
test('private room lifecycle, storage, offline sync and revocation', async (t) => {
  t.after(async () => {
    await stop();
    rmSync(root, { recursive: true, force: true });
  });
  await launch();
  const code = readFileSync(join(root, 'setup-code'), 'utf8').trim();
  const seed = random(),
    owner = await identity(seed),
    phone = await identity(random());
  const a = owner.local,
    b = phone.local;
  owner.member.name = 'OWNER-PRIVATE-NAME';
  delete owner.member.raw;
  phone.member.name = 'PHONE-PRIVATE-NAME';
  await t.test('bootstrap is single use and inbox is authenticated', async () => {
    assert.equal((await call(null, 'info')).ready, false);
    const init = { code, owner: (await rotate(a, [owner.member])).devices[0] };
    await call(null, 'setup', init);
    assert(!existsSync(join(root, 'setup-code')));
    await call(null, 'setup', init, 409);
    await call(null, 'list', null, 401);
  });
  let ring = await readRing(a, await call(a, 'state'));
  const text = 'PRIVATE-TEST-TEXT-家里的文件';
  const row = { id: random(16), author: a.id, v: 1, size: 0 };
  await call(a, 'send', {
    ...row,
    box: await writeMessage(ring, row, { name: owner.member.name, text }),
  });
  await t.test('device approval, encrypted pairing, recovery and retained history', async () => {
    const ticketCode = random(24),
      invite = await invitation(ticketCode);
    const { ticket, key } = invite;
    const box = await pack(key, phone.member, 'invite/' + ticket);
    await call(a, 'invite', { ticket });
    await call(null, 'join', { ticket, box });
    await call(b, 'state', null, 401);
    const member = await unpack(key, (await call(a, 'invite')).box, 'invite/' + ticket);
    assert.equal(await checkCode(member), await checkCode(phone.member));
    await call(a, 'rotate', { ...(await rotate(a, [owner.member, member], ring.keys)), ticket });
    await call(null, 'join', { ticket, box }, 410);
    await call(b, 'invite', { ticket }, 403);
    await stop();
    await launch();
    const restored = (await identity(seed)).local;
    ring = await readRing(restored, await call(restored, 'state'));
    const mobile = await readRing(b, await call(b, 'state'));
    assert.equal((await readMessage(mobile, (await call(b, 'list'))[0])).text, text);
    assert(!mobile.members);
    assert.equal(ring.members.length, 2);
  });
  const file = { id: random(16), author: b.id, v: 2, size: CHUNK + 45 },
    fileKey = random(),
    key = await aes(fileKey);
  const data = Buffer.alloc(file.size, 52);
  data.write('PRIVATE-DATA-FILE');
  data[data.length - 1] = 17;
  const filename = 'PRIVATE-FILE-测试.bin';
  await t.test('authenticated chunks, interrupted upload, restart, offline retrieval', async () => {
    const mail = {
      ...file,
      box: await writeMessage(ring, file, {
        name: phone.member.name,
        file: { name: filename, key: fileKey },
      }),
    };
    await call(b, 'start', file);
    for (let i = 0; i < 2; i++) {
      const part = await seal(key, data.subarray(i * CHUNK, (i + 1) * CHUNK), partLabel(file, i));
      await call(b, 'blob/' + file.id + '/' + i, part);
      if (i === 0) {
        await call(b, 'send', mail, 409);
        await stop();
        await launch();
        assert.deepEqual((await call(b, 'start', file)).parts, [0]);
      }
    }
    await call(b, 'send', mail);
    await call(b, 'send', mail);
    const stored = await call(a, 'item/' + file.id),
      clear = await readMessage(ring, stored);
    assert.equal(clear.file.name, filename);
    assert.equal((await call(a, 'list')).length, 2);
    const received = [];
    for (let i = 0; i < 2; i++) {
      const part = await call(a, 'blob/' + file.id + '/' + i);
      received.push(Buffer.from(await open(await aes(clear.file.key), part, partLabel(stored, i))));
    }
    assert(Buffer.concat(received).equals(data));
    await call(a, 'star/' + file.id, { star: true });
    assert.equal((await call(b, 'item/' + file.id)).star, 1);
  });
  await t.test('server data has no sample plaintext, key material or API credentials', () => {
    for (const entry of readdirSync(root, { recursive: true })) {
      const path = join(root, entry);
      if (!statSync(path).isFile()) continue;
      const buf = readFileSync(path);
      for (const value of [
        a.token,
        b.token,
        filename,
        text,
        seed,
        fileKey,
        'PRIVATE-DATA-FILE',
        owner.member.name,
        phone.member.name,
        ...Object.values(ring.keys),
      ])
        assert(!buf.includes(value), 'unexpected plaintext in ' + entry);
    }
  });
  await t.test(
    'retention: preview, owner only, persisted override, favorites and reset',
    async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(join(root, 'store.sqlite'));
      db.prepare('UPDATE posts SET time=?').run(Date.now() - 2 * 86400000);
      db.close();
      const change = { days: 1, previous: null, count: 1 };
      await call(b, 'retention', change, 403);
      await call(a, 'retention', { ...change, days: 0 }, 400);
      await call(a, 'retention', { ...change, days: '1' }, 400);
      assert.deepEqual(await call(a, 'retention', { days: 1, preview: true }), {
        count: 1,
        previous: null,
      });
      await call(a, 'retention', { ...change, count: 0 }, 409);
      assert.equal((await call(a, 'list')).length, 2);
      await call(a, 'retention', change);
      await stop();
      await launch();
      assert.equal((await call(b, 'state')).days, 1);
      assert.deepEqual(
        (await call(b, 'list')).map((x) => x.id),
        [file.id],
      );
      await call(a, 'retention', { days: null, previous: 1, count: 0 });
      assert.equal((await call(a, 'state')).days, 7);
    },
  );
  await t.test('revocation rotates future keys, rejects old sessions and stale sends', async () => {
    await call(a, 'rotate', await rotate(a, [owner.member], ring.keys));
    await call(b, 'state', null, 401);
    await call(b, 'blob/' + file.id + '/0', null, 401);
    await call(a, 'send', { ...row }, 409);
    const next = await readRing(a, await call(a, 'state'));
    assert(next.keys[3]);
    assert(!ring.keys[3]);
    await call(a, 'msg/' + file.id, null, 200, 'DELETE');
    await call(a, 'blob/' + file.id + '/0', null, 404);
  });
});
