// PrivateDrop relay. Node 24+. All message and device envelopes are opaque.
import { notifications } from './live.mjs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  renameSync,
  readdirSync,
  statfsSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.umask(0o077);
const home = fileURLToPath(new URL('./public/', import.meta.url));
const root = resolve(process.env.DATA_DIR || './data'),
  blobs = join(root, 'chunks'),
  setup = join(root, 'setup-code');
mkdirSync(blobs, { recursive: true });
const port = Number(process.env.PORT || 8787),
  bind = process.env.HOST || '127.0.0.1';
// The ingress is chosen by the listening socket, never by client-controlled headers.
const mainRoute = process.env.MAIN_ROUTE || 'origin';
if (!['origin', 'tunnel', 'lan'].includes(mainRoute)) throw Error('Invalid MAIN_ROUTE');
const direct = process.env.DIRECT_ORIGIN || '';
const appOrigin = process.env.APP_ORIGIN || '';
function validOrigin(value) {
  const u = new URL(value);
  return u.protocol === 'https:' && u.origin === value && /^[a-z0-9.-]+$/.test(u.hostname);
}
if (direct && (!validOrigin(direct) || !validOrigin(appOrigin) || direct === appOrigin))
  throw Error(
    'APP_ORIGIN and DIRECT_ORIGIN must be distinct HTTPS domain origins without trailing slashes',
  );
const GiB = 2 ** 30,
  chunk = 4 * 1024 * 1024,
  day = 86400000;
const quota = Number(process.env.QUOTA_GIB || 20) * GiB,
  reserve = Number(process.env.MIN_FREE_MIB || 64) * 1024 ** 2,
  defaultAge = Number(process.env.KEEP_DAYS || 7) * day;
if (
  !Number.isSafeInteger(quota) ||
  !Number.isSafeInteger(reserve) ||
  reserve < 0 ||
  quota < chunk ||
  !Number.isSafeInteger(defaultAge) ||
  defaultAge < day
)
  throw Error('Invalid limits');
const db = new DatabaseSync(join(root, 'store.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, auth TEXT UNIQUE, owner INTEGER, box TEXT);
CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, v INTEGER NOT NULL, n INTEGER NOT NULL, box TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profile_links(author TEXT PRIMARY KEY, profile TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS retention(singleton INTEGER PRIMARY KEY CHECK(singleton=1),days INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(v INTEGER);
INSERT INTO settings SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM settings);
CREATE TABLE IF NOT EXISTS handoff(singleton INTEGER PRIMARY KEY CHECK(singleton=1),tx TEXT UNIQUE,
 source TEXT,target TEXT,v INTEGER,expires INTEGER,nextId TEXT,nextAuth TEXT,wrap TEXT,reply TEXT);
CREATE TABLE IF NOT EXISTS ownerwrap(id TEXT PRIMARY KEY,wrap TEXT);
CREATE TABLE IF NOT EXISTS invite(ticket TEXT PRIMARY KEY,expires INTEGER,box TEXT);
CREATE TABLE IF NOT EXISTS posts(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE,author TEXT,v INTEGER,
 box TEXT, size INTEGER, time INTEGER,star INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY,author TEXT,v INTEGER,size INTEGER,time INTEGER);
CREATE TABLE IF NOT EXISTS parts(id TEXT,idx INTEGER,PRIMARY KEY(id,idx));
CREATE TABLE IF NOT EXISTS pending_deletes(id TEXT PRIMARY KEY, attempts INTEGER DEFAULT 0, due INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS revoked(proof TEXT PRIMARY KEY, expires INTEGER NOT NULL);`);
const one = (q, ...p) => db.prepare(q).get(...p),
  rows = (q, ...p) => db.prepare(q).all(...p),
  run = (q, ...p) => db.prepare(q).run(...p);
const retention = () => one('SELECT days FROM retention WHERE singleton=1')?.days ?? null;
const maxAge = () => (retention() ?? defaultAge / day) * day;
const ver = () => one('SELECT v FROM settings').v;
const hash = (s) => createHash('sha256').update(s).digest('base64url');
const rand = () => randomBytes(32).toString('base64url');
const usage = () =>
  one(
    'SELECT coalesce(sum(size),0) AS n FROM (SELECT size FROM drafts UNION ALL SELECT size+length(box) FROM posts)',
  ).n;
let revision = rand();
const live = notifications(
  appOrigin,
  () => revision,
  ({ id, auth }) => !!one('SELECT 1 FROM devices WHERE id=? AND auth=?', id, auth),
);
const additions = [];
function changed(append = false) {
  // Only append transitions are safe to merge. Any other mutation, restart or
  // expired cursor requires a complete snapshot of the requested history.
  if (append) {
    additions.push(revision);
    if (additions.length > 40) additions.shift();
  } else additions.length = 0;
  revision = rand();
  live.broadcast();
}
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  }
}
// Remove access and queue the disk work in the same transaction. An I/O error
// after a successful roster change must not turn it into a failed API call.
function queueDeletion(id) {
  run('DELETE FROM parts WHERE id=?', id);
  run('INSERT OR IGNORE INTO pending_deletes(id) VALUES(?)', id);
  scheduleSweep();
}
let scheduled = false;
function scheduleSweep() {
  if (scheduled) return;
  scheduled = true;
  setImmediate(() => {
    scheduled = false;
    try {
      const batch = rows('SELECT id,attempts FROM pending_deletes WHERE due<=? LIMIT 16', Date.now());
      for (const { id, attempts } of batch) {
        try {
          // A previous version may have reused an id during a rollback.
          if (!one('SELECT 1 FROM posts WHERE id=? UNION SELECT 1 FROM drafts WHERE id=?', id, id)) {
            if (!/^[a-zA-Z0-9_-]{22}$/.test(id)) throw Error('Invalid object id');
            rmSync(join(blobs, id), { recursive: true, force: true });
          }
          run('DELETE FROM pending_deletes WHERE id=?', id);
        } catch (e) {
          console.error('Cleanup retry', attempts + 1, e.code || e.name);
          const delay = 60000 * 2 ** Math.min(attempts, 6);
          run('UPDATE pending_deletes SET attempts=attempts+1,due=? WHERE id=?', Date.now() + delay, id);
        }
      }
      if (batch.length === 16) scheduleSweep();
    } catch (e) {
      console.error('Cleanup unavailable', e.code || e.name);
    }
  });
}
function checkSpace(bytes = 0) {
  const fs = statfsSync(blobs);
  check(
    fs.bavail * fs.bsize >= reserve + bytes && (!fs.files || fs.ffree > 0),
    507,
    '服务器磁盘空间不足，请释放空间后重试',
  );
}
// A missing/truncated draft part must be sent again, even if SQLite still lists it.
function draftParts({ id, size }) {
  const parts = [];
  for (const { idx } of rows('SELECT idx FROM parts WHERE id=?', id)) {
    const file = statSync(join(blobs, id, String(idx)), { throwIfNoEntry: false });
    const expected = Math.min(chunk, size - idx * chunk) + 28;
    if (file?.isFile() && file.size === expected) parts.push(idx);
    else run('DELETE FROM parts WHERE id=? AND idx=?', id, idx);
  }
  return parts;
}
let lastProbe = 0, writable = false, maintenanceFailed = false;
function storageReady() {
  try {
    checkSpace(chunk + 28);
    if (maintenanceFailed || one('SELECT 1 FROM pending_deletes WHERE attempts>0 LIMIT 1')) return false;
    if (Date.now() - lastProbe >= 30000) {
      lastProbe = Date.now();
      writable = false;
      const probe = join(blobs, '.write-check');
      if (existsSync(probe)) unlinkSync(probe);
      writeFileSync(probe, '1', { flag: 'wx', flush: true });
      unlinkSync(probe);
      transaction(() => run('UPDATE settings SET v=v'));
      writable = true;
    }
    return writable;
  } catch {
    return false;
  }
}
function activeTransfer() {
  const h = one('SELECT * FROM handoff');
  if (!h || h.expires > Date.now()) return h;
  run('DELETE FROM handoff');
  changed();
}
// Map replacement identities to the same display profile. Never use a display
// profile for authorization: requests must carry the current device credential.
const profileId = (id) =>
  one('SELECT profile FROM profile_links WHERE author=?', id)?.profile ?? id;
// A fresh credential must not inherit another identity's retained messages
// or display profile through a reused historical author ID.
const reservedAuthor = (id) =>
  !!one(
    'SELECT 1 FROM profile_links WHERE author=? OR profile=? UNION ALL SELECT 1 FROM profiles WHERE id=? UNION ALL SELECT 1 FROM posts WHERE author=? LIMIT 1',
    id,
    id,
    id,
    id,
  );
function linkProfile(previous, next) {
  run('INSERT INTO profile_links VALUES(?,?)', next, profileId(previous));
}
function clean(t = Date.now()) {
  if (run('DELETE FROM handoff WHERE expires<=?', t).changes) changed();
  run('DELETE FROM revoked WHERE expires<=?', t);
  // Removed devices keep their last label only while their messages remain.
  run(
    `DELETE FROM profile_links WHERE author NOT IN (SELECT id FROM devices UNION SELECT author FROM posts)`,
  );
  run(`DELETE FROM profiles WHERE id NOT IN
    (SELECT id FROM devices UNION SELECT author FROM posts UNION SELECT profile FROM profile_links)`);
  run('DELETE FROM invite WHERE expires<=?', t);
  const expired = rows(
    'SELECT id FROM posts WHERE star=0 AND time<? UNION SELECT id FROM drafts WHERE time<?',
    t - maxAge(),
    t - day,
  );
  if (expired.length) {
    transaction(() => {
      for (const { id } of expired) {
        run('DELETE FROM posts WHERE id=?', id);
        run('DELETE FROM drafts WHERE id=?', id);
        queueDeletion(id);
      }
    });
    changed();
  }
}
let scanOrphans = true;
function maintain() {
  try {
    clean();
    if (scanOrphans) {
      for (const id of readdirSync(blobs)) {
        if (id === '.write-check') unlinkSync(join(blobs, id));
        else if (
          /^[a-zA-Z0-9_-]{22}$/.test(id) &&
          !one('SELECT id FROM posts WHERE id=? UNION SELECT id FROM drafts WHERE id=?', id, id)
        )
          transaction(() => queueDeletion(id));
      }
      scanOrphans = false;
    }
    maintenanceFailed = false;
  } catch (e) {
    maintenanceFailed = true;
    console.error('Maintenance failed', e.code || e.name);
  }
  scheduleSweep();
}
if (!ver()) {
  if (!existsSync(setup)) writeFileSync(setup, rand() + '\n', { mode: 0o600 });
  console.log('首次启动。在容器内运行 cat /data/setup-code 查看一次性初始化码。');
} else rmSync(setup, { force: true });
maintain();
setInterval(maintain, 60000).unref();
function check(ok, status = 400, msg = '请求参数无效') {
  if (!ok) throw Object.assign(Error(msg), { status });
}
const token = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s);
const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(s);
const envelope = (s, n = 262144) =>
  typeof s === 'string' && s.length >= 39 && s.length <= n && /^[A-Za-z0-9_-]+$/.test(s);
const device = (d) => d && validId(d.id) && token(d.auth) && envelope(d.box);
function identity(req) {
  const s = req.headers.authorization?.slice(7);
  return token(s) && one('SELECT id,owner FROM devices WHERE auth=?', hash(s));
}
const instance = rand();
const grants = new Map();
const grantLifetime = 90000;
const blobRoute = /^\/api\/blob\/([a-zA-Z0-9_-]{22})\/(\d{1,7})$/;
function issueGrant(me, id, method) {
  check(direct && validId(id) && ['GET', 'PUT'].includes(method));
  check(
    method === 'GET'
      ? one('SELECT id FROM posts WHERE id=? AND size>0', id)
      : one('SELECT id FROM drafts WHERE id=? AND author=?', id, me.id),
    404,
    '附件不可用',
  );
  const now = Date.now();
  for (const [key, g] of grants) if (g.until <= now) grants.delete(key);
  check(grants.size < 1024, 429, '直连请求过多');
  const grant = rand();
  grants.set(hash(grant), { device: me.id, id, method, until: now + grantLifetime, v: ver() });
  return { grant, ttl: grantLifetime };
}
function grantIdentity(req, id) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Drop ') || !token(auth.slice(5))) return;
  const g = grants.get(hash(auth.slice(5)));
  if (g && g.until > Date.now() && g.v === ver() && g.id === id && g.method === req.method)
    return one('SELECT id FROM devices WHERE id=?', g.device);
}
// One reverse proxy may front all devices. Bound anonymous traffic separately
// from valid grants so a busy transfer cannot starve the primary API.
let invalidCount = 0,
  probes = 0;
setInterval(() => {
  invalidCount = probes = 0;
  for (const [key, g] of grants) if (g.until <= Date.now()) grants.delete(key);
}, 60000).unref();
const attempts = new Map();
function limit(req) {
  const ip = req.socket.remoteAddress;
  const t = Date.now(),
    a = attempts.get(ip) || { n: 0, until: t + 60000 };
  if (t >= a.until) {
    a.n = 0;
    a.until = t + 60000;
  }
  attempts.set(ip, a);
  check(++a.n <= 120, 429, '请求过多，稍后重试');
}
setInterval(() => attempts.clear(), 60000).unref();
async function body(req, max) {
  check(Number(req.headers['content-length'] || 0) <= max, 413, '请求过大');
  let size = 0;
  const pieces = [];
  for await (const part of req) {
    size += part.length;
    check(size <= max, 413, '请求过大');
    pieces.push(part);
  }
  return Buffer.concat(pieces);
}
const types = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  webmanifest: 'application/manifest+json',
  png: 'image/png',
  svg: 'image/svg+xml',
};
const web = new Map(
  readdirSync(home)
    .filter((x) => types[x.split('.').pop()])
    .map((x) => ['/' + x, { t: types[x.split('.').pop()], b: readFileSync(join(home, x)) }]),
);
let uploads = 0;
async function handle(req, res, ingress) {
  const method = req.method,
    url = new URL(req.url, 'http://localhost'),
    p = url.pathname;
  res.setTimeout(120000, () => res.destroy());
  Object.entries({
    'Cache-Control': 'private, no-store, no-transform',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(self),microphone=(),geolocation=()',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; worker-src 'self'; connect-src 'self'" +
      (direct ? ' ' + direct : '') +
      "; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  }).forEach(([k, v]) => res.setHeader(k, v));
  const ok = (obj = { ok: true }) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(obj));
  };
  const path = method + ' ' + p;
  if (ingress === 'direct') {
    // No page, setup, pairing, state, metadata or general device credentials here.
    check(req.headers.origin === appOrigin, 403, '来源不匹配');
    res.setHeader('Access-Control-Allow-Origin', appOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (path === 'GET /probe') {
      check(++probes <= 240, 429);
      return ok({ instance });
    }
    const match = blobRoute.exec(p);
    check(match && ['GET', 'PUT', 'OPTIONS'].includes(method), 404);
    if (method === 'OPTIONS') {
      check(++probes <= 2400, 429);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, PUT');
      res.setHeader('Access-Control-Max-Age', '300');
      res.writeHead(204);
      return res.end();
    }
    const me = grantIdentity(req, match[1]);
    if (!me) {
      check(++invalidCount <= 120, 429);
      check(false, 401, '直连凭证不可用');
    }
    return blob(req, res, match, me, () => grantIdentity(req, match[1]), ok);
  }
  if (path === 'GET /healthz') return ok();
  if (path === 'GET /readyz') {
    const ready = storageReady();
    if (!ready) res.statusCode = 503;
    return ok({ ready });
  }
  if (!p.startsWith('/api/')) {
    const asset = web.get(p === '/' ? '/index.html' : p);
    check(method === 'GET' && asset, 404, '未找到');
    res.setHeader('Content-Type', asset.t);
    return res.end(asset.b);
  }
  check(
    req.headers['x-private-drop'] === '1' &&
      (!req.headers['sec-fetch-site'] ||
        ['none', 'same-origin'].includes(req.headers['sec-fetch-site'])),
    403,
    '仅允许同源请求',
  );
  if (path === 'GET /api/info') return ok({ ready: !!ver() });
  let b = {};
  if (method === 'POST') {
    const adminPath = p === '/api/rotate' || p === '/api/transfer/finish';
    if (adminPath) check(identity(req)?.owner, 403, '需要主设备');
    else if (p !== '/api/setup' && p !== '/api/join') check(identity(req), 401, '设备未授权');
    const data = await body(req, adminPath ? 4200000 : p === '/api/join' ? 8192 : 300000);
    try {
      b = JSON.parse(data);
    } catch {
      check(false);
    }
    check(b && typeof b === 'object');
  }
  if (path === 'POST /api/setup') {
    limit(req);
    check(!ver(), 409, '已完成初始化');
    check(
      device(b.owner) &&
        token(b.code) &&
        timingSafeEqual(Buffer.from(b.code), Buffer.from(readFileSync(setup, 'utf8').trim())),
      403,
      '初始化码有误',
    );
    transaction(() => {
      run('INSERT INTO devices VALUES(?,?,1,?)', b.owner.id, b.owner.auth, b.owner.box);
      run('UPDATE settings SET v=1');
    });
    rmSync(setup, { force: true });
    changed();
    return ok();
  }
  if (path === 'POST /api/join') {
    limit(req);
    check(token(b.ticket) && envelope(b.box, 4096));
    const r = run(
      'UPDATE invite SET box=? WHERE ticket=? AND expires>? AND (box IS NULL OR box=?)',
      b.box,
      b.ticket,
      Date.now(),
      b.box,
    );
    check(r.changes, 410, '配对码已过期或已使用，请重新生成');
    return ok();
  }
  const me = identity(req);
  // A generic 401 (including a proxy login page) must never erase local keys.
  if (!me && path === 'GET /api/state') {
    const bearer = req.headers.authorization?.slice(7);
    if (
      token(bearer) &&
      one('SELECT 1 FROM revoked WHERE proof=? AND expires>?', hash('removed/' + hash(bearer)), Date.now())
    ) {
      res.statusCode = 401;
      return ok({ code: 'DEVICE_REVOKED', error: '设备已被主设备移除' });
    }
  }
  check(me, 401, '设备尚未获准或已移除');
  const owner = () => check(me.owner, 403, '仅主设备可操作');
  const routes = { primary: ingress, direct, instance: direct ? instance : '' };
  if (path === 'GET /api/route') return ok(routes);
  if (path === 'POST /api/grant') return ok(issueGrant(me, b.id, b.method));
  if (path === 'GET /api/state') return snapshot();
  function snapshot(accepted = false) {
    const transfer = activeTransfer();
    const options = url.searchParams;
    const ticket =
      !accepted && options.get('live') === '1'
        ? live.issue({ id: me.id, auth: hash(req.headers.authorization.slice(7)) })
        : undefined;
    if (!accepted && options.get('r') === revision) return ok({ same: true, routes, ticket });
    const feed = {};
    if (accepted || options.get('feed') === '1') {
      const since = accepted ? b.since : options.get('since');
      const index = additions.indexOf(since);
      if (since === revision) feed.delta = [];
      else if (index >= 0)
        feed.delta = rows(
          'SELECT * FROM posts ORDER BY seq DESC LIMIT ?',
          additions.length - index,
        );
      else feed.page = rows('SELECT * FROM posts ORDER BY seq DESC LIMIT 40');
    }
    return ok({
      v: ver(),
      r: revision,
      ticket,
      ...feed,
      ...(accepted ? { ok: true } : {}),
      routes,
      owner: !!me.owner,
      profiles: rows('SELECT id,v,n,box FROM profiles ORDER BY id'),
      profileIds: Object.fromEntries(
        rows('SELECT author,profile FROM profile_links ORDER BY author').map((r) => [
          r.author,
          r.profile,
        ]),
      ),
      ownerId: one('SELECT id FROM devices WHERE owner=1').id,
      wrap: one('SELECT wrap FROM ownerwrap WHERE id=?', me.id)?.wrap,
      transfer:
        transfer && [transfer.source, transfer.target].includes(me.id)
          ? {
              tx: transfer.tx,
              source: transfer.source,
              target: transfer.target,
              expires: transfer.expires,
              v: transfer.v,
              nextId: transfer.nextId,
              nextAuth: transfer.nextAuth,
              ...(me.owner && transfer.reply ? { reply: transfer.reply, wrap: transfer.wrap } : {}),
            }
          : null,
      box: one('SELECT box FROM devices WHERE id=?', me.id).box,
      usage: usage(),
      quota,
      days: maxAge() / day,
      defaultDays: defaultAge / day,
      retention: retention(),
      latest: one('SELECT max(seq) AS n FROM posts').n || 0,
    });
  }
  if (path === 'POST /api/profile') {
    check(
      validId(b.target) &&
        validId(b.id) &&
        envelope(b.box, 1024) &&
        Number.isSafeInteger(b.n) &&
        b.n > 0,
    );
    check(me.owner || me.id === b.target, 403, '普通设备只能编辑本机');
    check(one('SELECT 1 FROM devices WHERE id=?', b.target), 404, '该设备已移除');
    check(!activeTransfer(), 409, '请在主设备转让结束后再编辑');
    check(b.v === ver() && b.id === profileId(b.target), 409, '设备列表已更新，请重新打开编辑窗口');
    const n = one('SELECT n FROM profiles WHERE id=?', b.id)?.n ?? 0;
    check(b.n === n + 1, 409, '另一台设备已修改资料，请重新打开编辑窗口');
    run('INSERT OR REPLACE INTO profiles VALUES(?,?,?,?)', b.id, b.v, b.n, b.box);
    changed();
    return ok();
  }
  if (path === 'POST /api/retention') {
    owner();
    check([null, 1, 3, 7, 14, 30, 90].includes(b.days));
    const now = Date.now(),
      cutoff = now - (b.days === null ? defaultAge : b.days * day);
    const count = one('SELECT count(*) AS n FROM posts WHERE star=0 AND time<?', cutoff).n;
    if (b.preview === true) return ok({ count, previous: retention() });
    check(
      b.previous === retention() && b.count === count,
      409,
      '保留设置或清理数量有变化，请重新确认',
    );
    if (b.days === null) run('DELETE FROM retention');
    else run('INSERT OR REPLACE INTO retention VALUES(1,?)', b.days);
    changed();
    clean(now);
    return ok({ count });
  }

  if (path === 'POST /api/transfer/start') {
    owner();
    check(b.v === ver(), 409, '设备列表已更新，请刷新');
    check(validId(b.target) && one('SELECT id FROM devices WHERE id=? AND owner=0', b.target));
    check(!activeTransfer(), 409, '已有转让请求，请先处理或取消');
    check(
      !one('SELECT 1 FROM drafts LIMIT 1'),
      409,
      '请先完成或取消未完成的上传。未续传的分块会在 24 小时后清理。',
    );
    check(
      !one('SELECT 1 FROM invite WHERE expires>?', Date.now()),
      409,
      '请先关闭配对窗口或等待配对码过期',
    );
    const tx = rand();
    run(
      'INSERT INTO handoff(singleton,tx,source,target,v,expires) VALUES(1,?,?,?,?,?)',
      tx,
      me.id,
      b.target,
      ver(),
      Date.now() + 300000,
    );
    changed();
    return ok({ tx });
  }
  if (
    method === 'POST' &&
    ['/api/transfer/accept', '/api/transfer/cancel', '/api/transfer/finish'].includes(p)
  ) {
    const h = activeTransfer();
    check(h && h.tx === b.tx && h.v === ver(), 410, '转让已取消或过期，请重新发起');
    check(me.id === h.source || me.id === h.target, 403, '仅转让双方可以操作');
    if (p === '/api/transfer/cancel') {
      run('DELETE FROM handoff');
      changed();
      return ok();
    }
    const fresh = (id, auth) =>
      validId(id) &&
      token(auth) &&
      !reservedAuthor(id) &&
      !one('SELECT 1 FROM devices WHERE id=? OR auth=?', id, auth);
    if (p === '/api/transfer/accept') {
      check(me.id === h.target, 403, '请在接收设备上操作');
      check(!h.reply, 409, '已接受该请求');
      check(fresh(b.nextId, b.nextAuth) && envelope(b.wrap, 512) && envelope(b.reply, 4096));
      run(
        'UPDATE handoff SET nextId=?, nextAuth=?, wrap=?, reply=?',
        b.nextId,
        b.nextAuth,
        b.wrap,
        b.reply,
      );
      changed();
      return ok();
    }
    owner();
    check(me.id === h.source && h.reply && b.v === h.v + 1, 409, '请先在新设备上确认');
    const list = b.devices;
    const others = rows('SELECT id,auth FROM devices WHERE id NOT IN (?,?)', h.source, h.target);
    check(
      Array.isArray(list) &&
        list.length === others.length + 2 &&
        list.every(device) &&
        new Set(list.map((d) => d.id)).size === list.length &&
        new Set(list.map((d) => d.auth)).size === list.length,
    );
    check(
      list.some((d) => d.id === h.nextId && d.auth === h.nextAuth) &&
        others.every((o) => list.some((d) => d.id === o.id && d.auth === o.auth)) &&
        list.some((d) => d.id === b.demoted && d.id !== h.nextId && fresh(d.id, d.auth)),
      400,
      '转让的设备列表不匹配',
    );
    check(!one('SELECT 1 FROM drafts LIMIT 1'), 409, '请先完成上传');
    transaction(() => {
      run('DELETE FROM devices');
      run('DELETE FROM ownerwrap');
      for (const d of list)
        run('INSERT INTO devices VALUES(?,?,?,?)', d.id, d.auth, +(d.id === h.nextId), d.box);
      linkProfile(h.source, b.demoted);
      linkProfile(h.target, h.nextId);
      run('INSERT INTO ownerwrap VALUES(?,?)', h.nextId, h.wrap);
      run('UPDATE settings SET v=?', b.v);
      run('DELETE FROM invite');
      run('DELETE FROM handoff');
    });
    changed();
    return ok();
  }
  if (['POST /api/start', 'POST /api/rotate', 'POST /api/invite'].includes(path)) {
    check(!activeTransfer(), 409, '主设备转让中，请在完成或取消后再试');
  }
  if (path === 'POST /api/invite') {
    owner();
    check(token(b.ticket));
    run('DELETE FROM invite');
    run('INSERT INTO invite VALUES(?,?,NULL)', b.ticket, Date.now() + 300000);
    return ok();
  }
  if (path === 'GET /api/invite') {
    owner();
    return ok(one('SELECT * FROM invite WHERE expires>?', Date.now()) || {});
  }
  if (path === 'DELETE /api/invite') {
    owner();
    run('DELETE FROM invite');
    return ok();
  }
  if (path === 'POST /api/rotate') {
    owner();
    check(b.v === ver() + 1, 409, '设备列表已更新，请刷新');
    const list = b.devices;
    check(
      Array.isArray(list) &&
        list.length > 0 &&
        list.length <= 16 &&
        list.every(device) &&
        new Set(list.map((d) => d.id)).size === list.length,
    );
    check(list.some((d) => d.id === me.id));
    const old = rows('SELECT id,auth FROM devices'),
      added = list.filter((d) => !old.some((o) => o.id === d.id && o.auth === d.auth));
    if (added.length) check(!reservedAuthor(added[0].id), 409, '该设备标识已使用，请重新配对');
    if (added.length)
      check(
        added.length === 1 &&
          token(b.ticket) &&
          one(
            'SELECT 1 FROM invite WHERE ticket=? AND box IS NOT NULL AND expires>?',
            b.ticket,
            Date.now(),
          ),
        409,
        '配对已过期',
      );
    const stale = rows('SELECT id FROM drafts');
    transaction(() => {
      for (const o of old) {
        if (!list.some((d) => d.auth === o.auth))
          run(
            'INSERT OR REPLACE INTO revoked VALUES(?,?)',
            hash('removed/' + o.auth),
            Date.now() + 90 * day,
          );
      }
      run('DELETE FROM devices');
      run('DELETE FROM ownerwrap');
      run('DELETE FROM invite');
      for (const d of list)
        run('INSERT INTO devices VALUES(?,?,?,?)', d.id, d.auth, +(d.id === me.id), d.box);
      run('UPDATE settings SET v=?', b.v);
      run('DELETE FROM drafts');
      for (const d of stale) queueDeletion(d.id);
    });
    changed();
    return ok();
  }
  if (path === 'GET /api/list') {
    const before = Number(url.searchParams.get('before') || Number.MAX_SAFE_INTEGER);
    check(Number.isSafeInteger(before));
    return ok(rows('SELECT * FROM posts WHERE seq<? ORDER BY seq DESC LIMIT 40', before));
  }
  function current() {
    check(b.v === ver(), 409, '设备密钥有变化，请刷新后重试');
  }
  if (path === 'POST /api/start') {
    current();
    check(validId(b.id) && Number.isSafeInteger(b.size) && b.size > 0 && b.size <= quota);
    const prev = one(
      'SELECT * FROM drafts WHERE id=? AND author=? AND size=?',
      b.id,
      me.id,
      b.size,
    );
    if (!prev) {
      check(!one('SELECT 1 FROM pending_deletes WHERE id=?', b.id), 409, '文件正在清理');
      checkSpace(b.size + Math.ceil(b.size / chunk) * 28);
      check(
        !one('SELECT 1 FROM posts WHERE id=? UNION SELECT 1 FROM drafts WHERE id=?', b.id, b.id),
        409,
        '标识已占用',
      );
      check(
        usage() + b.size <= quota && one('SELECT count(*) n FROM drafts').n < 64,
        413,
        '空间不足或待传文件太多',
      );
      mkdirSync(join(blobs, b.id), { recursive: true });
      run('INSERT INTO drafts VALUES(?,?,?,?,?)', b.id, me.id, b.v, b.size, Date.now());
    }
    if (prev && !existsSync(join(blobs, b.id))) mkdirSync(join(blobs, b.id));
    return ok({ parts: prev ? draftParts(prev) : [] });
  }
  const match = blobRoute.exec(p);
  if (match) {
    const required = req.headers['x-drop-route'];
    check(!required || required === ingress, 409, '当前网络不符合指定线路');
    return blob(req, res, match, me, () => identity(req), ok);
  }
  if (path === 'POST /api/send') {
    current();
    check(validId(b.id) && envelope(b.box, 100000));
    const prev = one('SELECT * FROM posts WHERE id=?', b.id);
    if (prev) {
      check(prev.author === me.id, 403);
      return ok();
    }
    check(!one('SELECT 1 FROM pending_deletes WHERE id=?', b.id), 409, '文件正在清理');
    const d = one('SELECT * FROM drafts WHERE id=?', b.id);
    if (d)
      check(
        d.author === me.id && draftParts(d).length === Math.ceil(d.size / chunk),
        409,
        '文件尚未完整上传',
      );
    check((d?.size || 0) === b.size);
    checkSpace(b.box.length);
    check(usage() + b.box.length <= quota, 413, '空间已满，请删除旧消息');
    transaction(() => {
      run(
        'INSERT INTO posts(id,author,v,box,size,time) VALUES(?,?,?,?,?,?)',
        b.id,
        me.id,
        b.v,
        b.box,
        b.size,
        Date.now(),
      );
      run('DELETE FROM drafts WHERE id=?', b.id);
    });
    changed(true);
    // New clients can reconcile the accepted post in this very response.
    return token(b.since) ? snapshot(true) : ok();
  }
  const item = /^\/api\/item\/([a-zA-Z0-9_-]{22})$/.exec(p);
  if (item && method === 'GET') {
    const row = one('SELECT * FROM posts WHERE id=?', item[1]);
    check(row, 404, '文件不存在');
    return ok(row);
  }
  const action = /^\/api\/(msg|star|draft)\/([a-zA-Z0-9_-]{22})$/.exec(p);
  if (action) {
    const [, kind, id] = action;
    if (method === 'DELETE' && kind === 'draft') {
      transaction(() => {
        if (run('DELETE FROM drafts WHERE id=? AND author=?', id, me.id).changes) queueDeletion(id);
      });
      return ok();
    }
    if (method === 'DELETE' && kind === 'msg') {
      transaction(() => {
        if (run('DELETE FROM posts WHERE id=?', id).changes) queueDeletion(id);
      });
      changed();
      return ok();
    }
    if (method === 'POST' && kind === 'star') {
      run('UPDATE posts SET star=? WHERE id=?', b.star ? 1 : 0, id);
      changed();
      return ok();
    }
  }
  check(false, 404, '未知接口');
}

async function blob(req, res, match, me, authorize, ok) {
  const method = req.method;
  const id = match[1],
    i = Number(match[2]),
    f = join(blobs, id, String(i));
  if (method === 'GET') {
    check(one('SELECT 1 FROM posts WHERE id=?', id) && existsSync(f), 404, '文件已失效');
    res.setHeader('Content-Type', 'application/octet-stream');
    return res.end(readFileSync(f));
  }
  if (method === 'PUT') {
    const draft = () => one('SELECT * FROM drafts WHERE id=? AND author=?', id, me.id);
    const d = draft();
    check(d && i < Math.ceil(d.size / chunk), 404, '上传已失效，请重新发送');
    const len = Math.min(chunk, d.size - i * chunk) + 28;
    check(uploads < 10, 503, '服务忙');
    uploads++;
    try {
      const data = await body(req, len);
      check(data.length === len);
      check(draft()?.v === d.v && authorize()?.id === me.id, 409, '设备列表变化，请重新发送');
      if (!one('SELECT 1 FROM parts WHERE id=? AND idx=?', id, i)) {
        checkSpace(data.length);
        writeFileSync(f + '.tmp', data, { flush: true });
        renameSync(f + '.tmp', f);
        transaction(() => {
          run('INSERT INTO parts VALUES(?,?)', id, i);
          run('UPDATE drafts SET time=? WHERE id=?', Date.now(), id);
        });
      }
    } finally {
      uploads--;
    }
    return ok();
  }

  check(false, 405);
}
function listen(ingress, host, number) {
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 120000 }, (req, res) => {
    handle(req, res, ingress).catch((e) => {
      if (['ENOSPC', 'EDQUOT'].includes(e.code) || (e.errcode & 255) === 13)
        e = Object.assign(Error('服务器磁盘空间不足，请释放空间后重试'), { status: 507 });
      if (!e.status) console.error('Internal error', e.code || e.name);
      if (res.headersSent) return res.destroy();
      res.writeHead(e.status || 500, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ error: e.status ? e.message : '服务异常，请检查磁盘和日志' }));
    });
  });
  if (ingress !== 'direct') server.on('upgrade', live.upgrade);
  server.listen(number, host, () =>
    console.log('PrivateDrop  http://' + host + ':' + server.address().port, ingress),
  );
  return server;
}
const servers = [listen(mainRoute, bind, port)];
if (process.env.LAN_PORT) servers.push(listen('lan', '127.0.0.1', Number(process.env.LAN_PORT)));
if (direct)
  servers.push(
    listen(
      'direct',
      process.env.DIRECT_HOST || '127.0.0.1',
      Number(process.env.DIRECT_PORT || 8790),
    ),
  );

for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, async () => {
    setTimeout(() => process.exit(1), 8000).unref();
    live.close();
    await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
    db.close();
    process.exit(0);
  });
