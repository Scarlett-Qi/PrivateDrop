// The server stores versioned ciphertext separately from the roster. A profile
// edit never rotates the room key, changes permissions or invalidates uploads.
import { profileKey, pack, unpack } from './core.js';

export const deviceIcons = {
  auto: '自动',
  desktop: '台式机',
  laptop: '笔记本',
  phone: '手机',
  tablet: '平板',
  server: '服务器',
};
export function resolveIcon(name, choice) {
  if (choice && choice !== 'auto' && Object.hasOwn(deviceIcons, choice)) return choice;
  if (/平板|ipad|tablet/i.test(name)) return 'tablet';
  if (/笔记本|laptop|notebook|macbook|thinkpad/i.test(name)) return 'laptop';
  if (/手机|phone|android/i.test(name)) return 'phone';
  if (/服务器|server|\bnas\b/i.test(name)) return 'server';
  return 'desktop';
}
function validate({ name, icon }) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 28 ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)
  )
    throw Error('请输入 1 至 28 个字符的设备名称');
  if (typeof icon !== 'string' || !Object.hasOwn(deviceIcons, icon)) throw Error('请选择设备图标');
  return { name: name.trim(), icon };
}
const context = ({ id, v, n }) => 'profile/' + [id, v, n].join('/');
export const profileId = (state, author) => state.profileIds?.[author] ?? author;
export async function writeProfile(ring, state, target, details) {
  const data = validate(details);
  const id = profileId(state, target);
  const n = (state.profiles.find((p) => p.id === id)?.n ?? 0) + 1;
  const header = { id, v: state.v, n };
  const box = await pack(await profileKey(ring, header), data, context(header));
  return { ...header, target, box };
}
export async function readProfiles(ring, state) {
  const result = new Map();
  await Promise.all(
    (state.profiles ?? []).map(async (p) => {
      try {
        const details = await unpack(await profileKey(ring, p), p.box, context(p));
        result.set(p.id, validate(details));
      } catch {
        // A damaged profile must not prevent reading or repairing the room.
        result.set(p.id, { invalid: true });
      }
    }),
  );
  return result;
}
