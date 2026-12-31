import { orderedReader } from './parallel.js';
import { api, readRing, readMessage, chunkData, CHUNK, aes, previewType } from './core.js';
// These paths exist only inside the local service worker. Never cache plaintext.
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const u = new URL(event.request.url);
  const m = /^\/local\/(view|save)\/([\w-]{22})$/.exec(u.pathname);
  if (u.origin !== self.location.origin || !m || event.request.method !== 'GET') return;
  event.respondWith(
    stream(event.request, m[2], m[1] === 'save', u.searchParams.get('page')).catch(
      () => new Response('无法解密或文件已失效', { status: 404 }),
    ),
  );
});
// Download navigations do not always provide a clientId. Ask the originating
// page for a short-lived channel. No credential is stored in the worker or URL.
async function channel(page, id, save) {
  // Every stream needs a live page that can stop it on lock or revocation.
  if (!page) throw Error();
  const clients = await self.clients.matchAll({ type: 'window' });
  const ports = [];
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error()), 4000);
      for (const client of clients) {
        const { port1, port2 } = new MessageChannel();
        ports.push(port1);
        port1.onmessage = ({ data }) => {
          if (!data?.token) return;
          clearTimeout(timeout);
          port1.onmessage = null;
          ports.splice(ports.indexOf(port1), 1);
          resolve({ local: data, port: port1 });
        };
        client.postMessage({ kind: 'transfer', page, id, save }, [port2]);
      }
    });
  } finally {
    for (const port of ports) port.close();
  }
}
async function stream(req, id, save, page) {
  const { local, port } = await channel(page, id, save);
  try {
    const result = await response(req, id, save, local, port);
    if (!result.ok) {
      port?.postMessage({ error: true });
      port?.close();
    }
    return result;
  } catch (e) {
    port?.postMessage({ error: true });
    port?.close();
    throw e;
  }
}
async function response(req, id, save, local, port) {
  const controller = new AbortController();
  const io = {
    plan: local.route || {},
    fallback(target) {
      io.plan = { ...io.plan, direct: '' };
      port?.postMessage({ fallback: target });
    },
  };
  if (port)
    port.onmessage = ({ data }) => {
      if (data?.route) io.plan = data.route;
      else controller.abort();
    };
  const [state, row] = await Promise.all(
    ['state', 'item/' + id].map((p) =>
      api(p, {
        token: local.token,
        signal: AbortSignal.any
          ? AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
          : controller.signal,
      }),
    ),
  );
  const data = await readMessage(await readRing(local, state), row);
  controller.signal.throwIfAborted();
  if (!data.file || row.id !== id || row.size < 1) throw Error();
  const key = await aes(data.file.key),
    size = row.size,
    type = previewType(data.file.type);
  if (!save && type === 'application/octet-stream') throw Error();
  let start = 0,
    end = size - 1;
  const range = req.headers.get('range');
  if (range) {
    const r = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!r || (!r[1] && !r[2])) return new Response(null, { status: 416 });
    if (r[1]) {
      start = Number(r[1]);
      if (r[2]) end = Math.min(end, Number(r[2]));
    } else start = Math.max(0, size - Number(r[2]));
    if (start > end)
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  const headers = {
    'Content-Type': save ? 'application/octet-stream' : type,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
  };
  if (save)
    headers['Content-Disposition'] =
      "attachment; filename*=UTF-8''" + encodeURIComponent(data.file.name).replace(/'/g, '%27');
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  let i = Math.floor(start / CHUNK);
  const read = orderedReader(
    i,
    Math.floor(end / CHUNK),
    () => Math.min(save ? 3 : 2, io.plan.width || 1),
    (index) => chunkData(local, row, key, index, controller.signal, io),
    controller.signal,
  );
  const body = new ReadableStream({
    async pull(out) {
      const pos = i * CHUNK;
      try {
        const data = await read();
        i++;
        controller.signal.throwIfAborted();
        out.enqueue(data.subarray(Math.max(0, start - pos), Math.min(CHUNK, end - pos + 1)));
        const done = pos + data.length > end;
        if (save)
          port?.postMessage({
            bytes: Math.min(pos + data.length, end + 1) - start,
            total: end - start + 1,
            done,
          });
        if (done) {
          out.close();
          if (!save) port?.postMessage({ done: true });
          port?.close();
        }
      } catch (e) {
        controller.abort();
        port?.postMessage({ error: true });
        port?.close();
        throw e;
      }
    },
    cancel() {
      controller.abort();
      port?.postMessage({ cancelled: true });
      port?.close();
    },
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}
