import { api, store, readRing, readMessage, chunkData, CHUNK, aes, previewType } from './core.js';
// These paths exist only inside the local service worker. Never cache plaintext.
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const u = new URL(event.request.url);
  const m = /^\/local\/(view|save)\/([\w-]{22})$/.exec(u.pathname);
  if (u.origin !== self.location.origin || !m || event.request.method !== 'GET') return;
  event.respondWith(
    stream(event.request, m[2], m[1] === 'save').catch(
      () => new Response('无法解密或文件已失效', { status: 404 }),
    ),
  );
});
async function stream(req, id, save) {
  const local = await store('me');
  const [state, row] = await Promise.all(
    ['state', 'item/' + id].map((p) => api(p, { token: local.token })),
  );
  const data = await readMessage(await readRing(local, state), row);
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
  const controller = new AbortController();
  const body = new ReadableStream({
    async pull(out) {
      const pos = i * CHUNK;
      const data = await chunkData(local, row, key, i++, controller.signal);
      out.enqueue(data.subarray(Math.max(0, start - pos), Math.min(CHUNK, end - pos + 1)));
      if (pos + data.length > end) out.close();
    },
    cancel() {
      controller.abort();
    },
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}
