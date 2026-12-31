// Runs on loopback with disposable data. Requires Node 24 or newer.
import WebSocket from 'ws';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  rmSync,
  existsSync,
  truncateSync,
} from 'node:fs';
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
import { readProfiles, writeProfile, profileId, resolveIcon } from '../public/profiles.js';
const server = fileURLToPath(new URL('../server.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'privatedrop-test-'));
let child, base;
async function launch({ reserve = '64', fail = '' } = {}) {
  const args = fail ? ['--import', new URL('./storage-faults.mjs', import.meta.url).href] : [];
  child = spawn(process.execPath, [...args, server], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      APP_ORIGIN: '',
      DIRECT_ORIGIN: '',
      DATA_DIR: root,
      QUOTA_GIB: '1',
      KEEP_DAYS: '7',
      MIN_FREE_MIB: reserve,
      FAIL_DELETE: fail,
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
async function subscribe(ticket) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/live', { origin: base });
  await once(ws, 'open');
  ws.send(ticket);
  return ws;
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
  let beforeRestart;
  await t.test(
    'one-time live subscription, send acknowledgement and incremental history',
    { timeout: 5000 },
    async () => {
      const first = await call(a, 'state?feed=1&live=1');
      assert.deepEqual(first.page, []);
      const ws = await subscribe(first.ticket);
      assert.equal(String((await once(ws, 'message'))[0]), first.r);
      const replay = await subscribe(first.ticket);
      assert.equal((await once(replay, 'close'))[0], 1006);
      const notice = once(ws, 'message');
      const ack = await call(a, 'send', {
        ...row,
        since: first.r,
        box: await writeMessage(ring, row, { name: owner.member.name, text }),
      });
      assert.equal(ack.ok, true);
      assert.equal(ack.delta[0].id, row.id);
      beforeRestart = String((await notice)[0]);
      assert.equal(beforeRestart, ack.r);
      assert.match(beforeRestart, /^[a-zA-Z0-9_-]{43}$/);
      const update = await call(a, 'state?feed=1&since=' + first.r);
      assert.deepEqual(update.delta, ack.delta);
      assert.equal(update.page, undefined);
      assert.deepEqual((await call(a, 'state?feed=1&since=' + ack.r)).delta, []);
      assert.equal((await call(a, 'state?r=' + ack.r)).same, true);
      ws.close();
    },
  );
  await t.test('device approval, encrypted pairing, recovery and retained history', async () => {
    const ticketCode = random(24),
      invite = await invitation(ticketCode);
    const { ticket, key } = invite;
    const box = await pack(key, phone.member, 'invite/' + ticket);
    await call(a, 'invite', { ticket });
    await call(null, 'join', { ticket, box });
    assert.equal((await call(b, 'state', null, 401)).code, undefined);
    const member = await unpack(key, (await call(a, 'invite')).box, 'invite/' + ticket);
    assert.equal(await checkCode(member), await checkCode(phone.member));
    await call(a, 'rotate', { ...(await rotate(a, [owner.member, member], ring.keys)), ticket });
    await call(null, 'join', { ticket, box }, 410);
    await call(b, 'invite', { ticket }, 403);
    await stop();
    await launch();
    const snapshot = await call(a, 'state?feed=1&since=' + beforeRestart);
    assert.equal(snapshot.delta, undefined);
    assert.equal(snapshot.page[0].id, row.id);
    const restored = (await identity(seed)).local;
    ring = await readRing(restored, await call(restored, 'state'));
    const mobile = await readRing(b, await call(b, 'state'));
    assert.equal((await readMessage(mobile, (await call(b, 'list'))[0])).text, text);
    assert(!mobile.members);
    assert.equal(ring.members.length, 2);
  });
  const mobileLabel = { name: 'PROFILE-私密平板', icon: 'tablet' };
  await t.test('low disk reserve rejects writes but preserves reads and liveness', async () => {
    await stop();
    await launch({ reserve: '1000000000' });
    assert.equal((await fetch(base + '/healthz')).status, 200);
    assert.equal((await fetch(base + '/readyz')).status, 503);
    await call(a, 'start', { id: random(16), v: 2, size: 1 }, 507);
    await call(a, 'send', { id: random(16), v: 2, size: 0, box: random() }, 507);
    assert.equal((await call(b, 'list')).length, 1);
    await stop();
    await launch();
    assert.deepEqual(await (await fetch(base + '/readyz')).json(), { ready: true });
  });
  await t.test('failed writes and truncated chunks cannot be published', async () => {
    const draft = { id: random(16), v: 2, size: 1 };
    const part = 'blob/' + draft.id + '/0';
    const send = { ...draft, box: random() };
    await call(a, 'start', draft);
    await stop();
    await launch({ fail: random(16) });
    await call(a, part, new Uint8Array(29), 507);
    await call(a, 'send', send, 409);
    await stop();
    await launch();
    await call(a, part, new Uint8Array(29));
    truncateSync(join(root, 'chunks', draft.id, '0'), 5);
    await call(a, 'send', send, 409);
    assert.deepEqual((await call(a, 'start', draft)).parts, []);
    await call(a, part, new Uint8Array(29));
    await call(a, 'send', send);
    await call(a, 'msg/' + draft.id, null, 200, 'DELETE');
  });
  await t.test('directory failure is isolated, queued, and retried after restart', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const first = { id: random(16), v: 2, size: 1 };
    const other = { ...first, id: random(16) };
    for (const draft of [first, other]) await call(a, 'start', draft);
    await stop();
    await launch({ fail: first.id });
    for (const draft of [first, other]) await call(a, 'draft/' + draft.id, null, 200, 'DELETE');
    await call(a, 'start', first, 409);
    assert.equal((await fetch(base + '/readyz')).status, 503);
    assert.equal((await fetch(base + '/healthz')).status, 200);
    await stop();
    assert(existsSync(join(root, 'chunks', first.id)));
    assert(!existsSync(join(root, 'chunks', other.id)));
    const db = new DatabaseSync(join(root, 'store.sqlite'));
    assert.equal(db.prepare('SELECT attempts FROM pending_deletes WHERE id=?').get(first.id).attempts, 1);
    db.exec('UPDATE pending_deletes SET due=0');
    db.close();
    await launch();
    for (let i = 0; i < 50 && existsSync(join(root, 'chunks', first.id)); i++)
      await new Promise((done) => setTimeout(done, 20));
    assert(!existsSync(join(root, 'chunks', first.id)));
    assert.equal((await fetch(base + '/readyz')).status, 200);
  });
  const desktopLabel = { name: 'PROFILE-私密工作站', icon: 'laptop' };
  await t.test(
    'encrypted device profiles, editing rights, conflict and invalid metadata',
    async () => {
      const before = await call(b, 'state');
      const own = await writeProfile(ring, before, b.id, mobileLabel);
      const admin = await writeProfile(ring, before, a.id, desktopLabel);
      assert(!JSON.stringify(own).includes(mobileLabel.name));
      assert(!JSON.stringify(own).includes(mobileLabel.icon));
      await call(null, 'profile', own, 401);
      await call(b, 'profile', admin, 403);
      await call(b, 'profile', { ...admin, target: b.id }, 409);
      await call(a, 'profile', { ...own, target: random(16) }, 404);
      await call(a, 'profile', { ...own, box: 'too small' }, 400);
      await call(b, 'profile', own);
      await call(a, 'profile', own, 409);
      await call(a, 'profile', admin);
      const after = await call(a, 'state?r=' + before.r);
      assert.equal(after.v, before.v);
      assert.equal((await call(b, 'state')).box, before.box);
      assert.equal(after.profiles.length, 2);
      const map = await readProfiles(ring, after);
      assert.deepEqual(map.get(a.id), desktopLabel);
      assert.deepEqual(map.get(b.id), mobileLabel);
      assert.equal(
        (await readProfiles(ring, { profiles: [{ ...own, n: 2 }] })).get(b.id).invalid,
        true,
      );
      assert.equal(
        (await readProfiles(ring, { profiles: [{ ...own, id: a.id }] })).get(a.id).invalid,
        true,
      );
      assert.equal(resolveIcon('我的平板', 'auto'), 'tablet');
      assert.equal(resolveIcon('办公室手机', 'desktop'), 'desktop');
      for (const name of ['   ', '设备'.repeat(16), 'test\nnew']) {
        await assert.rejects(writeProfile(ring, after, b.id, { name, icon: 'auto' }));
      }
      await assert.rejects(writeProfile(ring, after, b.id, { name: 'ok', icon: 'bogus' }));
    },
  );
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
        const pending = await call(a, 'state');
        await call(
          a,
          'profile',
          await writeProfile(ring, pending, b.id, { name: '另一个名字', icon: 'server' }),
        );
        assert.equal((await call(b, 'state')).v, file.v);
        await stop();
        await launch();
        assert.deepEqual((await call(b, 'start', file)).parts, [0]);
      }
    }
    const resumed = await call(b, 'state');
    assert.equal((await readProfiles(ring, resumed)).get(b.id).icon, 'server');
    await call(b, 'profile', await writeProfile(ring, resumed, b.id, mobileLabel));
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
    const cursor = (await call(a, 'state')).r;
    await call(a, 'star/' + file.id, { star: true });
    const snapshot = await call(b, 'state?feed=1&since=' + cursor);
    assert.equal(snapshot.delta, undefined);
    assert.equal(snapshot.page.find((p) => p.id === file.id).star, 1);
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
        mobileLabel.name,
        desktopLabel.name,
        '另一个名字',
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
  await t.test(
    'two-sided ownership transfer, cancellation, recovery, data and independent peers',
    async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const { acceptTransfer, finishTransfer } = await import('../public/transfer.js');
      const fresh = await identity(random());
      fresh.member.name = 'THIRD-DEVICE';
      const pair = await invitation(random(24));
      await call(a, 'invite', { ticket: pair.ticket });
      await call(null, 'join', {
        ticket: pair.ticket,
        box: await pack(pair.key, fresh.member, 'invite/' + pair.ticket),
      });
      await call(a, 'rotate', {
        ...(await rotate(a, [...ring.members, fresh.member], ring.keys)),
        ticket: pair.ticket,
      });
      const peer = fresh.local;
      const state = await call(a, 'state');
      ring = await readRing(a, state);
      a.v = b.v = state.v;
      const start = { target: b.id, v: a.v };
      await call(b, 'transfer/start', start, 403);
      await call(a, 'transfer/start', { ...start, target: a.id }, 400);
      const expired = await call(a, 'transfer/start', start);
      const db = new DatabaseSync(join(root, 'store.sqlite'));
      db.exec('UPDATE handoff SET expires=0');
      db.close();
      await call(b, 'transfer/accept', expired, 410);
      const early = await call(a, 'transfer/start', start);
      await call(a, 'transfer/start', start, 409);
      await call(peer, 'transfer/cancel', early, 403);
      await call(a, 'profile', await writeProfile(ring, state, b.id, mobileLabel), 409);
      await call(b, 'transfer/cancel', early);
      await call(b, 'transfer/accept', early, 410);
      const again = await call(a, 'transfer/start', start);
      const first = await acceptTransfer(b, (await call(b, 'state')).transfer, random());
      await call(b, 'transfer/accept', first.body);
      await call(a, 'transfer/cancel', again);
      await call(a, 'transfer/finish', again, 410);
      assert.equal((await call(a, 'state')).owner, true);
      const { tx } = await call(a, 'transfer/start', start);
      const h = (await call(b, 'state')).transfer;
      assert.equal((await call(peer, 'state')).transfer, null);
      await call(a, 'transfer/finish', { tx }, 409);
      await call(a, 'invite', { ticket: random() }, 409);
      await call(peer, 'start', { id: random(16), size: 500, v: a.v }, 409);
      const newSeed = random();
      const accept = await acceptTransfer(b, h, newSeed);
      await call(a, 'transfer/accept', accept.body, 403);
      await call(peer, 'transfer/accept', accept.body, 403);
      await call(b, 'transfer/accept', accept.body);
      await call(b, 'transfer/accept', accept.body, 409);
      await stop();
      await launch();
      const ready = (await call(a, 'state')).transfer;
      await assert.rejects(finishTransfer(a, ring, ready, 'xxxxxx'));
      await assert.rejects(finishTransfer(a, ring, { ...ready, nextId: random(16) }, accept.proof));
      const finish = await finishTransfer(a, ring, ready, accept.proof);
      await call(b, 'transfer/finish', finish.body, 403);
      await call(
        a,
        'transfer/finish',
        { ...finish.body, devices: finish.body.devices.slice(1) },
        400,
      );
      await call(
        a,
        'transfer/finish',
        {
          ...finish.body,
          devices: finish.body.devices.map((d) =>
            d.id === peer.id ? { ...d, auth: random() } : d,
          ),
        },
        400,
      );
      assert.equal((await call(b, 'state')).owner, false);
      await call(a, 'transfer/finish', finish.body);
      await stop();
      await launch();
      await call(a, 'state', null, 401);
      await call((await identity(seed)).local, 'state', null, 401);
      await call(b, 'state', null, 401);
      const next = (await identity(newSeed)).local,
        former = finish.local;
      const after = await call(next, 'state');
      assert.equal(after.owner, true);
      const ownerRing = await readRing(next, after);
      assert(!ownerRing.members.find((m) => m.id === next.id).raw);
      assert.equal(ownerRing.members.length, 3);
      assert.equal(profileId(after, next.id), b.id);
      assert.equal(profileId(after, former.id), a.id);
      const labels = await readProfiles(ownerRing, after);
      assert.deepEqual(labels.get(profileId(after, next.id)), mobileLabel);
      assert.deepEqual(labels.get(profileId(after, former.id)), desktopLabel);
      const changed = await writeProfile(ownerRing, after, next.id, {
        name: '新主设备',
        icon: 'phone',
      });
      await call(former, 'profile', changed, 403);
      await call(next, 'profile', changed);
      const updated = await call(peer, 'state');
      assert.equal(
        (await readProfiles(ownerRing, updated)).get(profileId(updated, file.author)).name,
        '新主设备',
      );
      assert(!ring.keys[after.v]);
      for (const dev of [peer, former, next]) {
        const s = await call(dev, 'state');
        assert.equal(s.ownerId, next.id);
        const r = await readRing(dev, s);
        assert.equal(!!r.members, dev === next);
        assert.equal(r.keys[after.v], ownerRing.keys[after.v]);
        const message = await readMessage(r, await call(dev, 'item/' + file.id));
        assert.equal(message.file.name, filename);
        const part = await call(dev, 'blob/' + file.id + '/0');
        assert(
          Buffer.from(await open(await aes(message.file.key), part, partLabel(file, 0))).equals(
            data.subarray(0, CHUNK),
          ),
        );
      }
      await call(former, 'invite', { ticket: random() }, 403);
      await call(former, 'transfer/start', { v: after.v, target: peer.id }, 403);
      const socket = await subscribe((await call(former, 'state?live=1')).ticket);
      await once(socket, 'message');
      const closed = once(socket, 'close', { signal: AbortSignal.timeout(4000) });
      await call(
        next,
        'rotate',
        await rotate(
          next,
          ownerRing.members.filter((m) => m.id !== former.id),
          ownerRing.keys,
        ),
      );
      assert.equal((await closed)[0], 4001);
      assert.equal((await call(former, 'state', null, 401)).code, 'DEVICE_REVOKED');
      await stop();
      await launch();
      assert.equal((await call(former, 'state?r=old', null, 401)).code, 'DEVICE_REVOKED');
      assert.equal((await call({ token: random() }, 'state', null, 401)).code, undefined);
      const latest = await call(next, 'state');
      await call(former, 'profile', changed, 401);
      const latestRing = await readRing(next, latest);
      const retired = { id: b.id, auth: random(), raw: random(), name: 'retired' };
      const replay = await rotate(next, [...latestRing.members, retired], latestRing.keys);
      await call(next, 'rotate', replay, 409);
      await call(former, 'blob/' + file.id + '/0', null, 401);
      await call(next, 'send', { ...row }, 409);
      assert(!ownerRing.keys[latest.v]);
      assert(!latest.wrap);
      assert.equal((await readRing(next, latest)).members.length, 2);
      assert.equal(
        (await readRing(peer, await call(peer, 'state'))).keys[latest.v],
        (await readRing(next, latest)).keys[latest.v],
      );
      for (const entry of readdirSync(root, { recursive: true })) {
        const path = join(root, entry);
        if (!statSync(path).isFile()) continue;
        const buf = readFileSync(path);
        for (const value of [newSeed, next.token, former.token, ...Object.values(ownerRing.keys)])
          assert(!buf.includes(value));
      }
      await call(next, 'msg/' + file.id, null, 200, 'DELETE');
      await call(next, 'blob/' + file.id + '/0', null, 404);
    },
  );
});
