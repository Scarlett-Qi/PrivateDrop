import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { orderedReader, uploadPool, windowSize } from '../public/parallel.js';
import { routedChunk, random } from '../public/core.js';

test('the transfer window respects latency, save-data and memory', () => {
  assert.equal(windowSize(551, {}, 8), 3);
  assert.equal(windowSize(30, {}, 8), 2);
  assert.equal(windowSize(551, {}, 4), 2);
  assert.equal(windowSize(1000, { saveData: true }, 8), 1);
  assert.equal(windowSize(1000, {}, 2), 1);
});

test('range prefetch is bounded and ordered even when later parts finish first', async () => {
  const started = [],
    finished = [];
  const read = orderedReader(
    7,
    10,
    () => 3,
    async (i) => {
      started.push(i);
      if (i === 7) await wait(30);
      finished.push(i);
      return i;
    },
    new AbortController().signal,
  );
  assert.equal(await read(), 7);
  assert.deepEqual(started, [7, 8, 9]);
  assert.deepEqual(finished, [8, 9, 7]);
  assert.deepEqual([await read(), await read(), await read()], [8, 9, 10]);
  await assert.rejects(read(), RangeError);
  assert.deepEqual(started, [7, 8, 9, 10]);
});

test('prefetch surfaces later failures in order and cancels further work', async () => {
  const controller = new AbortController();
  const read = orderedReader(
    0,
    1,
    () => 2,
    async (i) => {
      if (i) throw Error('part failed');
      await wait(5);
      return i;
    },
    controller.signal,
  );
  assert.equal(await read(), 0);
  await assert.rejects(read(), /part failed/);
  controller.abort();
  await assert.rejects(read(), { name: 'AbortError' });
});

test('uploads reduce concurrency on retry and drain siblings before reporting failure', async () => {
  const started = [];
  let width = 3,
    active = 0,
    peak = 0;
  await uploadPool(
    8,
    () => width,
    new AbortController(),
    async (i) => {
      started.push(i);
      peak = Math.max(++active, peak);
      await wait(5);
      width = 1;
      active--;
    },
  );
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(peak, 3);
  const controller = new AbortController();
  await assert.rejects(
    uploadPool(
      9,
      () => 2,
      controller,
      async (i) => {
        if (i === 1) throw Error('disk full');
        active++;
        await wait(10);
        active--;
        assert.equal(controller.signal.aborted, true);
      },
    ),
    /disk full/,
  );
  assert.equal(active, 0);
  assert.ok(controller.signal.aborted);
});

test('parallel chunks of one transfer share the same short-lived grant', async (t) => {
  let grants = 0,
    puts = 0;
  const grant = random(),
    io = { plan: { direct: 'https://direct.example.org' } };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/grant') {
      grants++;
      await wait(10);
      return Response.json({ grant, ttl: 90000 });
    }
    assert.equal(init.headers.Authorization, 'Drop ' + grant);
    puts++;
    return Response.json({ ok: true });
  });
  const token = random(),
    id = random(16);
  await Promise.all(
    [0, 1, 2].map((i) =>
      routedChunk(
        io,
        token,
        id,
        i,
        new AbortController().signal,
        assert.fail,
        null,
        new Uint8Array(8),
      ),
    ),
  );
  assert.equal(puts, 3);
  assert.equal(grants, 1);
});
