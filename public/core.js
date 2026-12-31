// PrivateDrop v1 — shared by the page and the stream worker.
// Only the browser handles the room keys. API headers carry a separate opaque credential.
const enc = new TextEncoder(),
  dec = new TextDecoder();
const sc = globalThis.crypto?.subtle;
export const CHUNK = 4194304;
export const bytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export function b64(array) {
  const data = new Uint8Array(array);
  let s = '';
  for (let i = 0; i < data.length; i += 8192)
    s += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export const un64 = (s) =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
export const random = (n = 32) => b64(bytes(n));
export const digest = async (data) => new Uint8Array(await sc.digest('SHA-256', data));
export const hash = async (s) => b64(await digest(enc.encode(s)));
const domain = 'privatedrop/v1/';
async function derive(secret, label, n = 32) {
  const base = await sc.importKey('raw', un64(secret), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await sc.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(domain), info: enc.encode(label) },
      base,
      n * 8,
    ),
  );
}
export const aes = (raw) =>
  sc.importKey('raw', un64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function seal(key, input, context) {
  const iv = bytes(12),
    ciphertext = await sc.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(domain + context) },
      key,
      input,
    );
  const output = new Uint8Array(12 + ciphertext.byteLength);
  output.set(iv);
  output.set(new Uint8Array(ciphertext), 12);
  return output;
}
export function open(key, box, context) {
  return sc.decrypt(
    { name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: enc.encode(domain + context) },
    key,
    box.subarray(12),
  );
}
export const pack = async (key, data, label) =>
  b64(await seal(key, enc.encode(JSON.stringify(data)), label));
export const unpack = async (key, box, label) =>
  JSON.parse(dec.decode(await open(key, un64(box), label)));
export async function identity(seed) {
  if (!/^[\w-]{43}$/.test(seed) || b64(un64(seed)) !== seed) throw Error('恢复码格式不正确');
  const id = b64(await derive(seed, 'device-id', 16)),
    token = b64(await derive(seed, 'api-token')),
    raw = b64(await derive(seed, 'device-envelope'));
  return {
    local: { id, token, key: await aes(raw), v: 0 },
    member: { id, auth: await hash(token), raw },
  };
}
export async function invitation(code) {
  if (!/^[\w-]{32}$/.test(code)) throw Error('请输入完整的 32 位配对码');
  return {
    ticket: b64(await derive(code, 'ticket')),
    key: await aes(b64(await derive(code, 'invitation'))),
  };
}
export async function checkCode(member) {
  const sum = await digest(
    enc.encode(JSON.stringify([member.id, member.auth, member.raw, member.name])),
  );
  return String(new DataView(sum.buffer).getUint32(0) % 1000000).padStart(6, '0');
}
export async function rotate(local, members, oldKeys = {}) {
  const v = Math.max(0, ...Object.keys(oldKeys).map(Number)) + 1;
  const keys = { ...oldKeys, [v]: random() };
  const names = Object.fromEntries(members.map((m) => [m.id, m.name]));
  const devices = [];
  for (const m of members) {
    const self = m.id === local.id,
      key = self ? local.key : await aes(m.raw);
    const content = { keys, names, ...(self ? { members } : {}) };
    devices.push({
      id: m.id,
      auth: m.auth,
      box: await pack(key, content, 'ring/' + m.id + '/' + v),
    });
  }
  return { devices, v };
}
export async function readRing(local, state) {
  if (state.v < local.v) throw Error('密钥版本回退，已停止同步');
  const key = state.wrap
    ? await aes(await unpack(local.key, state.wrap, 'owner-wrap/' + local.id + '/' + state.v))
    : local.key;
  const data = await unpack(key, state.box, 'ring/' + local.id + '/' + state.v);
  if (typeof state.owner === 'boolean' && state.owner !== !!data.members)
    throw Error('设备权限与密钥包不符');
  if (!data.keys[state.v] || !data.names[local.id]) throw Error('密钥包无效');
  return data;
}
export const profileKey = async (ring, row) =>
  aes(b64(await derive(ring.keys[row.v], 'profile/' + row.id)));
export const msgKey = async (ring, row) =>
  aes(b64(await derive(ring.keys[row.v], 'message/' + row.id)));
const context = (m) => 'message/' + [m.v, m.id, m.author, m.size].join('/');
export const writeMessage = async (ring, m, data) => pack(await msgKey(ring, m), data, context(m));
export const readMessage = async (ring, m) => unpack(await msgKey(ring, m), m.box, context(m));
export const partLabel = (m, i) => context(m) + '/part/' + i;
export function formatSize(n) {
  let i = 0;
  while (n >= 1024 && i < 4) {
    n /= 1024;
    i++;
  }
  return Number(n.toFixed(n >= 10 || !i ? 0 : 1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i];
}
let db;
function conn() {
  return (db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('privatedrop-v1', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('local');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
export async function store(key, value) {
  const d = await conn();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('local', value === undefined ? 'readonly' : 'readwrite');
    const os = tx.objectStore('local');
    const r =
      value === undefined ? os.get(key) : value === null ? os.delete(key) : os.put(value, key);
    tx.oncomplete = () => resolve(r.result);
    tx.onabort = () => reject(tx.error);
  });
}
export async function api(url, { token, body, method, binary = false, signal, required } = {}) {
  const headers = { 'X-Private-Drop': '1' };
  if (required) headers['X-Drop-Route'] = required;
  if (token) headers.Authorization = 'Bearer ' + token;
  const data = body instanceof Uint8Array;
  if (body !== undefined)
    headers['Content-Type'] = data ? 'application/octet-stream' : 'application/json';
  const res = await fetch('/api/' + url, {
    headers,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    method: method || (data ? 'PUT' : body !== undefined ? 'POST' : 'GET'),
    body: data ? body : JSON.stringify(body),
    signal: signal || AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    let why;
    let code;
    try {
      const body = await res.json();
      why = body.error;
      if (
        res.status === 401 &&
        url.split('?')[0] === 'state' &&
        res.headers.get('content-type')?.startsWith('application/json') &&
        body.code === 'DEVICE_REVOKED'
      ) code = body.code;
    } catch {}
    throw Object.assign(Error(why || '服务未响应 (' + res.status + ')'), { status: res.status, code });
  }
  if (binary) return new Uint8Array(await res.arrayBuffer());
  return res.json();
}
// A grant lives only in this transfer, never in storage or a URL. The primary
// origin alone receives the device credential. Retrying a PUT reuses its ciphertext.
export async function routedChunk(io, token, id, i, signal, primary, decode, cipher) {
  const plan = io?.plan || {};
  if (plan.active === 'blocked')
    throw Object.assign(Error('当前入口不符合线路限制，请切换网络或连接模式'), { status: 409 });
  const method = cipher ? 'PUT' : 'GET';
  const path = 'blob/' + id + '/' + i;
  const target = plan.direct;
  signal?.throwIfAborted();
  if (target) {
    try {
      const timeout = (ms) =>
        signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
      const started = Date.now();
      if (
        !io.grant ||
        io.grant.until <= started ||
        io.grant.id !== id ||
        io.grant.method !== method ||
        io.grant.target !== target
      ) {
        const scope = [target, method, id].join('/');
        if (io.pendingGrant?.scope !== scope) {
          const promise = api('grant', { token, body: { id, method }, signal: timeout(6000) }).then(
            ({ grant, ttl }) => {
              if (!/^[A-Za-z0-9_-]{43}$/.test(grant)) throw Error('直连授权失败');
              return { grant, until: started + ttl - 15000, id, method, target };
            },
          );
          io.pendingGrant = { scope, promise };
        }
        const pending = io.pendingGrant;
        try {
          io.grant = await pending.promise;
        } finally {
          if (io.pendingGrant === pending) io.pendingGrant = null;
        }
      }
      signal?.throwIfAborted();
      if (io.plan.direct !== target) {
        if (io.plan.active === 'blocked')
          throw Object.assign(Error('当前线路受限'), { status: 409 });
        return primary(path, io.plan.required);
      }
      const res = await fetch(target + '/api/' + path, {
        method,
        body: cipher,
        signal: timeout(45000),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        headers: {
          Authorization: 'Drop ' + io.grant.grant,
          ...(cipher ? { 'Content-Type': 'application/octet-stream' } : {}),
        },
      });
      if (!res.ok) throw Error('直连请求失败');
      if (cipher) {
        if ((await res.json()).ok !== true) throw Error('未确认分块');
        return;
      }
      // Verify AEAD before accepting the direct response. A failed chunk can
      // still be fetched from the primary origin without restarting the stream.
      if (Number(res.headers.get('content-length')) > CHUNK + 28) throw Error('分块过大');
      return await decode(new Uint8Array(await res.arrayBuffer()));
    } catch (e) {
      if (signal?.aborted || io.plan.active === 'blocked') throw e;
      io.grant = null;
      io.fallback(target);
    }
  }
  signal?.throwIfAborted();
  return primary(path, io?.plan.required);
}
export async function chunkData(local, m, key, i, signal, io) {
  async function decode(cipher) {
    const plain = await open(key, cipher, partLabel(m, i));
    if (plain.byteLength !== Math.min(CHUNK, m.size - i * CHUNK)) throw Error('文件长度错误');
    return new Uint8Array(plain);
  }
  const read = () =>
    routedChunk(
      io,
      local.token,
      m.id,
      i,
      signal,
      async (path, required) => {
        const timeout = AbortSignal.timeout(90000);
        const combined =
          signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : signal || timeout;
        return decode(
          await api(path, { token: local.token, binary: true, signal: combined, required }),
        );
      },
      decode,
    );
  try {
    return await read();
  } catch (err) {
    if (
      signal?.aborted ||
      !(err instanceof TypeError || err.name === 'TimeoutError' || err.status >= 500)
    )
      throw err;
    // A network handover may also reset an in-flight primary connection.
    await new Promise((resolve) => setTimeout(resolve, 850));
    return read();
  }
}
// Classification never grants permission to preview an untrusted MIME type.
export function attachmentKind(file) {
  if (/^video\//i.test(file.type)) return 'video';
  if (/^image\//i.test(file.type)) return 'image';
  if (['image', 'video'].includes(file.mediaKind)) return file.mediaKind;
  if (/\.(mp4|mov|webm|avi|mkv|m4v|mpg|mpeg|m2ts|3gp|wmv|flv|ogv|vob)$/i.test(file.name))
    return 'video';
  if (/\.(jpeg|jpg|png|gif|bmp|webp|heic|heif|avif|tiff?|svg|jxl|dng|raw)$/i.test(file.name))
    return 'image';
  // Some older encrypted descriptors only distinguish visual media from documents.
  return file.visual === true ? 'media' : 'file';
}
export const isVisual = (file) => attachmentKind(file) !== 'file';
export function previewType(type) {
  return /^(image\/(jpeg|webp|png|gif|avif|bmp)|video\/(webm|mp4|ogg|quicktime))$/.test(type)
    ? type
    : 'application/octet-stream';
}

// All updates to an existing identity must preserve the current PIN policy, even
// when another tab is finishing a device-list sync at the same time.
export async function updateDevice(local, replacement, change) {
  const d = await conn();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('local', 'readwrite');
    const os = tx.objectStore('local');
    const get = os.get('me');
    get.onsuccess = () => {
      const current = get.result;
      if (change?.forget) {
        // Never let a stale response wipe another tab's newer login or handoff.
        if (
          current?.id === local.id &&
          current.guard?.box === local.guard?.box &&
          (!change.revoked || !current.pending)
        ) {
          for (const key of ['me', 'waiting', 'resume']) os.delete(key);
        }
        return;
      }
      if (!current || current.id !== local.id || current.guard?.box !== local.guard?.box) {
        tx.abort();
        return;
      }
      if (change?.resume) {
        os.put(change.resume, 'resume');
        return;
      }
      // A staged replacement must survive a lost response or browser restart.
      // Never overwrite another tab's pending identity for the same operation.
      if (change?.stage) {
        if (current.pending?.tx === change.stage.tx) {
          tx.abort();
          return;
        }
        current.pending = change.stage;
      }
      if (change?.discard && current.pending?.tx === change.discard) delete current.pending;
      if (replacement && current.pending && change?.adopt !== current.pending.tx) {
        tx.abort();
        return;
      }
      if (
        change?.adopt &&
        (current.pending?.next.id !== replacement.id || current.pending.tx !== change.adopt)
      ) {
        tx.abort();
        return;
      }
      const next = replacement || current;
      if (change?.adopt) os.delete('resume');
      next.v = Math.max(current.v, local.v, next.v);
      os.put(next, 'me');
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || Error('本机设置有变化，请刷新后再试'));
  });
}
