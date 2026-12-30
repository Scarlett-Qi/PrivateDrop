// A one-epoch key lets the sender seal the first owner envelope without ever
// receiving the successor's seed, API token or permanent device key.
import { aes, identity, pack, unpack, random, checkCode, rotate } from './core.js';

function label(h) {
  return 'handoff/' + [h.source, h.target, h.v, h.tx].join('/');
}
const proof = (h, m) => checkCode({ ...m, name: label(h) });
export async function acceptTransfer(me, h, seed) {
  if (h.target !== me.id || me.v !== h.v) throw Error('接收设备已变化，请刷新');
  const { member, local } = await identity(seed);
  local.v = h.v + 1;
  const bridge = { id: member.id, auth: member.auth, raw: random() };
  const wrap = await pack(local.key, bridge.raw, 'owner-wrap/' + local.id + '/' + local.v);
  const reply = await pack(me.key, { ...bridge, wrap }, label(h));
  return {
    local,
    proof: await proof(h, bridge),
    body: { tx: h.tx, nextId: bridge.id, nextAuth: bridge.auth, wrap, reply },
  };
}
export async function finishTransfer(me, ring, h, digits) {
  if (h.source !== me.id || h.v !== me.v || !ring.members) throw Error('请在当前主设备上确认');
  const target = ring.members.find((m) => m.id === h.target);
  if (!target?.raw) throw Error('接收设备已变化');
  const bridge = await unpack(await aes(target.raw), h.reply, label(h));
  if (bridge.id !== h.nextId || bridge.auth !== h.nextAuth || bridge.wrap !== h.wrap)
    throw Error('接收设备的确认信息不匹配');
  if ((await proof(h, bridge)) !== digits) throw Error('数字不一致，请核对新设备上的 6 位确认码');
  const { member, local } = await identity(random());
  local.v = h.v + 1;
  member.name = ring.names[me.id];
  const next = { id: bridge.id, auth: bridge.auth, name: target.name };
  const members = ring.members.map((m) => (m.id === me.id ? member : m.id === h.target ? next : m));
  const change = await rotate({ id: next.id, key: await aes(bridge.raw) }, members, ring.keys);
  return { local, body: { tx: h.tx, demoted: local.id, ...change } };
}
