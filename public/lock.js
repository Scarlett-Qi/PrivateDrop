import { random, un64, pack, unpack } from './core.js';

// Session-only handle for re-sealing a successor's credential with the
// same PIN. It is never written to IndexedDB or sent to the relay.
const sessionKeys = new WeakMap();
const context = (id) => 'local-pin/' + id;
async function pinKey(pin, salt) {
  if (!/^[0-9]{6,12}$/.test(pin)) throw Error('请使用 6 至 12 位数字');
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: un64(salt), iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
// Keep the existing device CryptoKey non-extractable. Encrypt the API
// credential required to retrieve the encrypted key ring, even after upgrades.
export async function protect(local, pin) {
  const { id, key, v, token } = local;
  const salt = random(16);
  const box = await pack(await pinKey(pin, salt), token, context(id));
  return { id, key, v, guard: { salt, box } };
}
export async function unlock(saved, pin) {
  const { salt, box } = saved.guard;
  const key = await pinKey(pin, salt);
  try {
    const token = await unpack(key, box, context(saved.id));
    const active = { ...saved, token };
    sessionKeys.set(active, key);
    return active;
  } catch {
    throw Error('PIN 不正确，请重试');
  }
}

export async function stageCredential(active, next) {
  if (!active.guard) return next;
  const { id, v, key } = next;
  const box = await pack(sessionKeys.get(active), next.token, context(id));
  return { id, v, key, guard: { salt: active.guard.salt, box } };
}
export async function openCredential(active, next) {
  if (!next.guard) return next;
  return {
    ...next,
    token: await unpack(sessionKeys.get(active), next.guard.box, context(next.id)),
  };
}
