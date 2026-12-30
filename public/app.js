import {
  api,
  store,
  random,
  identity,
  invitation,
  checkCode,
  rotate,
  readRing,
  pack,
  unpack,
  writeMessage,
  readMessage,
  formatSize,
  previewType,
  aes,
  seal,
  partLabel,
  CHUNK,
  chunkData,
  b64,
  digest,
} from './core.js';
import { paint } from './qr.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id),
  gate = $('onboard'),
  panel = $('panel'),
  dialog = $('dialog');
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const deviceIcon = (name) => (/android|phone|手机|平板/i.test(name) ? 'phone' : 'desktop');
const platform = /Android/i.test(navigator.userAgent)
  ? 'Android 手机'
  : /Windows/i.test(navigator.userAgent)
    ? 'Windows 电脑'
    : /Linux/i.test(navigator.userAgent)
      ? 'Linux 电脑'
      : '我的设备';
const uiNames = ['我的传输', '收藏', '图片与视频', '文件'];
const codeInLink = location.hash.startsWith('#join=') ? location.hash.slice(6) : '';
if (location.hash) history.replaceState(null, '', '/');
document.querySelectorAll('[data-icon]').forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
const say = (s) => {
  const n = $('notice');
  (dialog.open ? dialog : document.body).append(n);
  n.hidden = false;
  n.textContent = s;
  clearTimeout(say.t);
  say.t = setTimeout(() => (n.hidden = true), 3600);
};
const explain = (e) =>
  e.name === 'OperationError'
    ? '无法验证加密数据，请检查设备或恢复码'
    : e.name === 'TypeError' && /fetch/i.test(e.message)
      ? '网络连接失败，请检查服务地址'
      : e.message;
const safe =
  (fn) =>
  async (...a) => {
    try {
      await fn(...a);
    } catch (e) {
      say(explain(e));
    }
  };
const click = (id, fn) => ($(id).onclick = safe(fn));
function form(fn) {
  $('form').onsubmit = safe(async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await fn();
    } finally {
      submit.disabled = false;
    }
  });
}
function show(html) {
  $('splash').hidden = true;
  $('shell').hidden = true;
  $('gate').hidden = false;
  gate.innerHTML = html;
}
const head = (title, desc) =>
  '<div class="security">' +
  icon('lock') +
  ' 端到端加密</div><h2>' +
  title +
  '</h2><p>' +
  desc +
  '</p>';
let me,
  ring,
  state,
  waitTimer,
  inviteTimer,
  lastRev = '',
  tab = 0,
  all = [],
  loaded = 40,
  streamReady = false;
const req = (url, opt = {}) => api(url, { token: me.token, ...opt });
const post = (path, body) => req(path, { body });
const del = (path) => req(path, { method: 'DELETE' });
const secretField = (name, tip) =>
  '<label>' +
  name +
  '<input id="code" required autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="' +
  tip +
  '"></label>';
const nameField = () =>
  '<label>这台设备的名称<input id="dev" required autocomplete="off" maxlength="28" value="' +
  platform +
  '"></label>';
const readCode = () => $('code').value.trim().split('#join=').pop().replace(/\s/g, '');
function setup() {
  show(
    head('创建私人空间', '先在服务器执行以下命令，获取一次性初始化码。') +
      '<form class="form" id="form"><div class="secret cmd">docker compose exec -T app cat /data/setup-code</div>' +
      nameField() +
      secretField('初始化码', '粘贴服务器生成的初始化码') +
      '<button class="primary" type="submit">继续 ' +
      icon('send') +
      '</button></form>',
  );
  form(async () => {
    const name = $('dev').value.trim(),
      code = readCode();
    if (!name || !/^[\w-]{43}$/.test(code)) throw Error('请填写设备名和完整的初始化码');
    const seed = random(),
      { local, member } = await identity(seed);
    member.name = name;
    delete member.raw;
    const { devices } = await rotate(local, [member]);
    show(
      head(
        '保存主设备恢复码',
        '清除浏览器数据或更换主设备时，需要这个恢复码。请离线保管，拿到它的人可以读取整个空间。',
      ) +
        '<form class="form" id="form"><div class="secret" id="recovery">' +
        seed +
        '</div><button type="button" class="soft" id="copyRecovery">' +
        icon('copy') +
        '复制恢复码</button><label class="check"><input id="backed" required type="checkbox">我已将恢复码保存在安全的位置</label><button type="submit" class="primary">创建并进入</button><button type="button" class="link" id="back">返回</button></form>',
    );
    click('back', setup);
    click('copyRecovery', () => copy(seed));
    form(async () => {
      await api('setup', { body: { code, owner: devices[0] } });
      await activate(local);
    });
  });
}
async function activate(local) {
  const s = await api('state', { token: local.token });
  await readRing(local, s);
  await store('me', local);
  await store('waiting', null);
  location.replace('/');
}
function join(restore = false, code = '') {
  show(
    head(
      restore ? '恢复主设备' : '连接已有空间',
      restore
        ? '仅在你信任的设备上输入创建空间时保存的恢复码。'
        : '在主设备上打开「添加设备」，扫描二维码或输入配对码。',
    ) +
      '<form class="form" id="form">' +
      (restore ? '' : nameField()) +
      secretField(
        restore ? '主设备恢复码' : '配对码',
        restore ? '43 位主设备恢复码' : '32 位配对码或配对链接',
      ) +
      '<button class="primary" type="submit">' +
      (restore ? '恢复访问' : '请求配对') +
      '</button><button class="link" type="button" id="other">' +
      (restore ? '通过配对码连接' : '我是主设备，使用恢复码') +
      '</button></form>',
  );
  $('code').value = code;
  click('other', () => join(!restore));
  form(async () => {
    if (restore) return activate((await identity(readCode())).local);
    const name = $('dev').value.trim();
    if (!name) throw Error('请填写设备名');
    const { ticket, key } = await invitation(readCode()),
      { local, member } = await identity(random());
    member.name = name;
    const box = await pack(key, member, 'invite/' + ticket);
    const pending = { local, proof: await checkCode(member), expires: Date.now() + 310000 };
    await store('waiting', pending);
    try {
      await api('join', { body: { ticket, box } });
    } catch (e) {
      await store('waiting', null);
      throw e;
    }
    waitApproval(pending);
  });
}
function waitApproval(pending) {
  show(
    head('等待主设备确认', '请核对两台设备上的 6 位数字。只有数字完全一致时，才在主设备上确认。') +
      '<div class="digits" id="proof">' +
      pending.proof +
      '</div><p id="waiting">正在等待批准…</p><button id="cancelPair" class="link">重新配对</button>',
  );
  click('cancelPair', async () => {
    clearInterval(waitTimer);
    await store('waiting', null);
    join();
  });
  let busy = false;
  waitTimer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await activate(pending.local);
      clearInterval(waitTimer);
    } catch (e) {
      if (Date.now() > pending.expires) {
        clearInterval(waitTimer);
        $('waiting').textContent = '未获得批准，请重新配对。';
      } else if (e.status !== 401) $('waiting').textContent = explain(e);
    } finally {
      busy = false;
    }
  }, 1500);
}
function modal(html) {
  clearInterval(inviteTimer);
  panel.innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
let ticketActive = false;
function close() {
  dialog.close();
}
dialog.onclose = () => {
  clearInterval(inviteTimer);
  panel.replaceChildren();
  document.body.append($('notice'));
  if (ticketActive) {
    ticketActive = false;
    del('invite').catch(() => {});
  }
};
click('close', close);
dialog.onclick = (e) => {
  if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) close();
};
function ask(title, desc, label, fn, danger = false) {
  modal(
    '<h2>' +
      esc(title) +
      '</h2><p>' +
      esc(desc) +
      '</p><div class="row"><button class="soft" id="no">取消</button><button id="yes" class="' +
      (danger ? 'soft danger' : 'primary') +
      '">' +
      label +
      '</button></div>',
  );
  click('no', close);
  click('yes', async () => {
    const el = $('yes');
    el.disabled = true;
    try {
      await fn();
      close();
    } finally {
      el.disabled = false;
    }
  });
}
async function updateRoster(members, ticket) {
  const result = await rotate(me, members, ring.keys);
  await post('rotate', { ...result, ticket });
  ticketActive = false;
  await sync(true);
}
async function addDevice() {
  rail(false);
  if (!ring.members) throw Error('请在主设备上添加新设备');
  if (ring.members.length >= 16) throw Error('最多支持 16 台设备');
  const code = random(24),
    { ticket, key } = await invitation(code);
  await post('invite', { ticket });
  ticketActive = true;
  modal(
    '<h2>添加设备</h2><p>用新设备的系统相机扫码，或在同一网址输入下方配对码。请勿向他人展示。</p><canvas id="qr"></canvas><div class="secret" id="pairCode">' +
      code +
      '</div><div class="pairline"><span class="sub" id="countdown">5 分钟内有效</span><button class="soft" id="copyCode">' +
      icon('copy') +
      '复制配对码</button></div>',
  );
  const until = Date.now() + 300000;
  paint($('qr'), location.origin + '/#join=' + code);
  click('copyCode', () => copy(code));
  let checking = false;
  inviteTimer = setInterval(async () => {
    if (checking || !$('countdown')) return;
    checking = true;
    try {
      const i = await req('invite');
      if (!$('countdown')) return;
      if (i.ticket !== ticket) {
        clearInterval(inviteTimer);
        modal('<h2>配对码已失效</h2><button id="again" class="primary">重新生成</button>');
        click('again', addDevice);
        return;
      }
      $('countdown').textContent =
        '剩余 ' + Math.max(0, Math.ceil((until - Date.now()) / 1000)) + ' 秒';
      if (i.box) {
        clearInterval(inviteTimer);
        const member = await unpack(key, i.box, 'invite/' + ticket);
        if (!member.name || member.name.length > 28 || !member.raw || ring.names[member.id])
          throw Error('配对信息无效');
        const proof = await checkCode(member);
        if (!dialog.open) return;
        ask(
          '允许「' + member.name + '」加入？',
          '核对下方数字。新设备可以读取所有保留的消息和文件。',
          '确认配对',
          async () => {
            await updateRoster([...ring.members, member], ticket);
            say('设备已加入');
          },
        );
        panel
          .querySelector('.row')
          .insertAdjacentHTML(
            'beforebegin',
            '<div class="digits" id="confirmCode">' + proof + '</div>',
          );
      }
    } catch (e) {
      if ($('countdown')) $('countdown').textContent = explain(e);
    } finally {
      checking = false;
    }
  }, 1200);
}
function devices(actions = false) {
  return Object.entries(ring.names)
    .map(
      ([id, name]) =>
        '<div class="device">' +
        icon(deviceIcon(name)) +
        '<span class="cut">' +
        esc(name) +
        '</span>' +
        (id === me.id
          ? '<span class="tag">本机</span>'
          : actions && ring.members
            ? '<button class="danger action" data-remove="' + esc(id) + '">移除</button>'
            : '') +
        '</div>',
    )
    .join('');
}
function settings() {
  rail(false);
  modal(
    '<h2>空间设置</h2><section id="appearance"></section>' +
      '<section class="device-settings"><h3>设备与安全</h3><p>所有已配对设备共享一个对话框，消息和文件均在本机加密。</p></section><div>' +
      devices(true) +
      '</div>' +
      (ring.members
        ? '<button class="soft" id="inviteMore">' + icon('plus') + '添加设备</button>'
        : '<p>添加或移除设备请在主设备上操作。</p>') +
      '<p>未收藏的消息在 ' +
      state.days +
      ' 天后清理。收藏会一直保留，直到手动删除。当前已用 ' +
      formatSize(state.usage) +
      ' / ' +
      formatSize(state.quota) +
      '。</p>' +
      '<p>只在你点击粘贴或主动发送时读取剪贴板。退出前请确认主设备恢复码已妥善保存。</p><button class="soft danger" id="forget">退出此浏览器</button>',
  );
  window.mountAppearance($('appearance'));
  if ($('inviteMore')) click('inviteMore', addDevice);
  panel.querySelectorAll('[data-remove]').forEach(
    (btn) =>
      (btn.onclick = () => {
        const id = btn.dataset.remove;
        ask(
          '移除「' + ring.names[id] + '」？',
          '将更换后续消息的加密密钥。已保存的内容无法远程抹除，未完成的上传将失效。',
          '移除设备',
          () => updateRoster(ring.members.filter((m) => m.id !== id)),
          true,
        );
      }),
  );
  click('forget', () =>
    ask(
      '退出此浏览器？',
      '本地访问密钥会被删除。主设备需要恢复码才能再次登录，其他设备需要重新配对。请在主设备上移除旧记录。',
      '退出',
      forget,
      true,
    ),
  );
}
const sessions = 'BroadcastChannel' in globalThis ? new BroadcastChannel('privatedrop.session') : null;
if (sessions)
  sessions.onmessage = (e) => {
    if (e.data === 'clear') location.replace('/');
  };
async function forget() {
  await store('me', null);
  await store('waiting', null);
  await store('resume', null);
  sessions?.postMessage('clear');
  location.replace('/');
}
function rail(open) {
  $('shell').classList.toggle('expanded', open);
}
click('menu', () => rail(true));
click('veil', () => rail(false));
click('closeRail', () => rail(false));
click('invite', addDevice);
click('settings', settings);
click('info', settings);
function switchTab(i) {
  tab = i;
  $('title').textContent = uiNames[i];
  $('search').querySelector('input').value = '';
  rail(false);
  $('tabs').innerHTML = uiNames
    .map(
      (name, j) =>
        '<button class="' +
        (j === i ? 'active' : '') +
        '">' +
        icon(['chat', 'star', 'image', 'file'][j]) +
        name +
        '</button>',
    )
    .join('');
  [...$('tabs').children].forEach((b, j) => (b.onclick = () => switchTab(j)));
  render(true);
  if (i === 1 && hasMore) safe(() => sync(true))();
}
function copy(s) {
  return navigator.clipboard.writeText(s).then(() => say('已复制到剪贴板'));
}
let polling = false,
  rerun = false,
  hasMore = false;
function status(offline) {
  $('sync').classList.toggle('off', offline);
  $('sync').querySelector('span').textContent = offline ? '连接中断 · 正在重试' : '端到端加密';
}
async function decodeRows(list) {
  return Promise.all(
    list.map(async (row) => {
      if (
        !/^[a-zA-Z0-9_-]{22}$/.test(row.id) ||
        !Number.isSafeInteger(row.size) ||
        !Number.isSafeInteger(row.time)
      )
        throw Error('接收的消息格式无效');
      try {
        return { ...row, data: await readMessage(ring, row) };
      } catch {
        return { ...row, data: { bad: true, name: '无法验证', text: '这条消息未通过解密验证。' } };
      }
    }),
  );
}
async function sync(force = false) {
  if (polling) {
    if (force) rerun = true;
    return;
  }
  polling = true;
  try {
    const s = await req('state?r=' + (force ? '' : lastRev));
    status(false);
    if (s.same) return;
    if (!state || !ring || state.v !== s.v) {
      ring = await readRing(me, s);
      me.v = s.v;
      await store('me', me);
      $('roster').innerHTML = devices();
      $('qty').textContent = Object.keys(ring.names).length;
      $('invite').hidden = !ring.members;
    }
    const descend = force || !state || nearEnd(),
      previous = state?.latest;
    state = s;
    $('usage').textContent = formatSize(s.usage) + ' / ' + formatSize(s.quota);
    $('capacity').value = (s.usage / s.quota) * 100;
    let list = [];
    do {
      const page = await req('list' + (list.length ? '?before=' + list.at(-1).seq : ''));
      list.push(...page);
      hasMore = page.length === 40;
    } while ((list.length < loaded || tab === 1) && hasMore);
    const fresh = await decodeRows(list);
    const diff =
      all.length !== fresh.length ||
      fresh.some((m, i) => all[i].id !== m.id || all[i].star !== m.star || all[i].box !== m.box);
    all = fresh;
    lastRev = s.r;
    if (diff || force) render(descend && (force || s.latest !== previous));
    if (!descend && s.latest > previous) say('有新消息，向下滚动查看');
  } catch (e) {
    if (e.status === 401) {
      clearInterval(inviteTimer);
      clearInterval(waitTimer);
      if (dialog.open) dialog.close();
      for (const j of jobs) {
        j.stop = true;
        j.controller?.abort();
      }
      $('shell').hidden = true;
      $('feed').replaceChildren();
      $('roster').replaceChildren();
      all = [];
      ring = null;
      show(
        head('此设备已断开', '访问许可已失效，请重新配对或使用主设备恢复码。') +
          '<button class="soft" id="restart">重新连接</button>',
      );
      click('restart', forget);
      clearInterval(sync.timer);
      return;
    }
    status(true);
    if (force || !state || e.name === 'OperationError') throw e;
  } finally {
    polling = false;
    if (rerun) {
      rerun = false;
      safe(() => sync(true))();
    }
  }
}
function nearEnd() {
  const c = $('scroll');
  return c.scrollHeight - c.scrollTop - c.clientHeight < 110;
}
function end() {
  $('scroll').scrollTop = $('scroll').scrollHeight;
}
function fileKind(f) {
  return previewType(f.type).split('/')[0];
}
const action = (a, title, ico, text = '', klass = '') =>
  '<button data-action="' +
  a +
  '" title="' +
  title +
  '" aria-label="' +
  title +
  '" class="action ' +
  klass +
  '">' +
  icon(ico) +
  text +
  '</button>';
function card(m) {
  const { file: f, text, name, bad } = m.data;
  const kind = f && fileKind(f),
    path = '/local/view/' + m.id;
  const preview =
    kind === 'image' && streamReady && m.size <= 24 * 1024 * 1024
      ? '<img class="thumb" src="' + path + '" alt="图片预览" loading="lazy">'
      : '';
  const content = !f
    ? esc(text)
    : '<button class="filecard" data-action="view"><span class="fileicon">' +
      icon(kind === 'application' ? 'file' : kind) +
      '</span><span class="filename"><strong>' +
      esc(f.name) +
      '</strong><small>' +
      formatSize(m.size) +
      ' · ' +
      (kind === 'video' ? '播放视频' : kind === 'image' ? '查看原图' : '查看文件') +
      '</small></span></button>';
  return (
    '<article class="post ' +
    (m.author === me.id ? 'mine' : '') +
    '" data-id="' +
    m.id +
    '"><div class="meta">' +
    icon(deviceIcon(name)) +
    '<span class="cut">' +
    esc(name) +
    '</span><time>' +
    new Date(m.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) +
    '</time></div>' +
    '<div class="bubble' +
    (f ? ' file' : '') +
    '">' +
    (preview ? '<button data-action="view">' + preview + '</button>' : '') +
    content +
    '</div><div class="actions">' +
    (bad
      ? ''
      : f
        ? action('save', '下载', 'download', '下载') +
          (kind === 'image' ? action('copyImage', '复制图片', 'copy') : '')
        : action('copy', '复制', 'copy', '复制')) +
    action('star', m.star ? '取消收藏' : '收藏', 'star', '', m.star ? 'gold' : '') +
    action('delete', '删除', 'trash') +
    '</div></article>'
  );
}
function render(bottom = false) {
  const query = $('search').querySelector('input').value.trim().toLowerCase();
  const matches = all
    .filter(
      ({ data, star }) =>
        (tab === 0 ||
          (tab === 1 && star) ||
          (tab === 2 && data.file && fileKind(data.file) !== 'application') ||
          (tab === 3 && data.file)) &&
        (!query ||
          String(data.text || data.file?.name || '')
            .toLowerCase()
            .includes(query)),
    )
    .reverse();
  let html = hasMore ? '<button id="older" class="link">加载更早的消息</button>' : '',
    day = '';
  for (const m of matches) {
    const d = new Date(m.time),
      next = d.toLocaleDateString('zh-CN');
    if (day !== next) {
      day = next;
      html +=
        '<div class="date">' +
        (next === new Date().toLocaleDateString('zh-CN') ? '今天' : next) +
        '</div>';
    }
    html += card(m);
  }
  if (!matches.length) {
    const first = !all.length && !tab && !query;
    html +=
      '<div class="empty"><img src="/flight.svg" alt=""><h2>' +
      (first ? '把第一条消息发给自己' : query ? '没有匹配的消息' : '这里还没有内容') +
      '</h2><p>' +
      (first
        ? '在下方输入文字，或选择一张照片。已配对的设备都可以看到你发来的内容。'
        : query
          ? '试试其他关键词，或加载更早的消息。'
          : '发送后，你可以在这里查看相关内容。') +
      '</p>' +
      (first && ring?.members && Object.keys(ring.names).length === 1
        ? '<button id="emptyPair" class="soft">' + icon('plus') + '配对另一台设备</button>'
        : '') +
      '</div>';
  }
  $('feed').innerHTML = html;
  if ($('emptyPair')) click('emptyPair', addDevice);
  if ($('older'))
    click('older', async () => {
      const h = $('scroll').scrollHeight;
      loaded += 40;
      await sync(true);
      $('scroll').scrollTop = Math.max(0, $('scroll').scrollHeight - h);
    });
  if (bottom) {
    end();
    requestAnimationFrame(end);
    $('feed')
      .querySelectorAll('img.thumb')
      .forEach(
        (im) =>
          (im.onload = () => {
            if (nearEnd() || im.closest('article') === $('feed').lastElementChild) end();
          }),
      );
  }
}
$('search').querySelector('input').oninput = () => render(true);

async function smallBlob(m) {
  if (m.size > 96 * 1024 * 1024)
    throw Error('大文件需要浏览器流式下载支持，请在 Chrome 或 Edge 中通过 HTTPS 重新打开');
  const parts = [],
    key = await aes(m.data.file.key);
  for (let i = 0; i < Math.ceil(m.size / CHUNK); i++) parts.push(await chunkData(me, m, key, i));
  return new Blob(parts, { type: previewType(m.data.file.type) });
}
async function saveFile(m) {
  const a = document.createElement('a');
  // Let the service worker respond to a navigation with Content-Disposition.
  // Chrome can bypass the worker for links bearing a download attribute.
  if (!streamReady) a.download = m.data.file.name;
  if (streamReady) a.href = '/local/save/' + m.id;
  else {
    a.href = URL.createObjectURL(await smallBlob(m));
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  document.body.append(a);
  a.click();
  a.remove();
}
async function view(m) {
  const f = m.data.file,
    kind = fileKind(f);
  modal(
    '<h2>' +
      esc(f.name) +
      '</h2><div class="viewer" id="view"></div><div class="pairline"><span class="sub">' +
      formatSize(m.size) +
      '</span><button id="save" class="primary">' +
      icon('download') +
      '下载原文件</button></div>',
  );
  click('save', () => saveFile(m));
  if (kind === 'application') return;
  const media = document.createElement(kind === 'image' ? 'img' : 'video');
  if (kind === 'video') {
    media.controls = true;
    media.playsInline = true;
    media.autoplay = true;
  }
  media.onerror = () => {
    if ($('view')) $('view').textContent = '无法预览，请下载文件或检查网络与设备授权。';
  };
  $('view').append(media);
  media.src = streamReady ? '/local/view/' + m.id : URL.createObjectURL(await smallBlob(m));
  if (media.src.startsWith('blob:'))
    dialog.addEventListener('close', () => URL.revokeObjectURL(media.src), { once: true });
}
async function imageCopy(m) {
  if (m.size > 24 * 1024 * 1024 || !globalThis.ClipboardItem)
    throw Error('当前图片无法复制，请下载原文件');
  async function png() {
    const bitmap = await createImageBitmap(await smallBlob(m));
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
  say('已复制图片');
}
$('feed').onclick = safe(async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const m = all.find((x) => x.id === b.closest('.post').dataset.id);
  if (!m) return;
  switch (b.dataset.action) {
    case 'view':
      return view(m);
    case 'save':
      return saveFile(m);
    case 'copyImage':
      return imageCopy(m);
    case 'copy':
      return copy(m.data.text);
    case 'star':
      await post('star/' + m.id, { star: !m.star });
      return sync();
    case 'delete':
      return ask(
        '从所有设备删除？',
        '这条消息将从服务器移除。已经下载或复制的内容仍会保留。',
        '删除消息',
        async () => {
          await del('msg/' + m.id);
          await sync(true);
        },
        true,
      );
  }
});
const jobs = [];
let running = false;
function sizes() {
  const el = $('message');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 144) + 'px';
  $('send').disabled = !(el.value.trim() || jobs.some((j) => j.stage === 'ready')) || !ring;
}
function queue(files) {
  for (const file of files) {
    if (!file.size) {
      say('不支持空文件');
      continue;
    }
    if (file.size > state.quota) {
      say('文件超过空间配额');
      continue;
    }
    jobs.push({ file, id: random(16), stage: 'ready', status: formatSize(file.size) });
  }
  drawJobs();
}
function drawJobs() {
  $('jobs').innerHTML = jobs
    .map(
      (j, i) =>
        '<div class="job">' +
        icon('file') +
        '<div class="cut">' +
        esc(j.file.name) +
        (j.progress ? '<progress max="100" value="' + j.progress + '"></progress>' : '') +
        '</div><span class="state">' +
        esc(j.status) +
        '</span>' +
        (j.stage === 'paused' ? '<button data-resume="' + i + '">继续</button>' : '') +
        (j.stage === 'uploading'
          ? '<button data-pause="' + i + '">暂停</button>'
          : '<button data-cancel="' + i + '" aria-label="移除附件">' + icon('x') + '</button>') +
        '</div>',
    )
    .join('');
  sizes();
}
$('jobs').onclick = safe(async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.pause !== undefined) {
    const j = jobs[b.dataset.pause];
    j.stop = true;
    j.controller?.abort();
    return;
  }
  if (b.dataset.resume !== undefined) {
    const j = jobs[b.dataset.resume];
    j.stage = 'queued';
    j.status = '等待上传';
    drawJobs();
    return pump();
  }
  const j = jobs[b.dataset.cancel];
  jobs.splice(jobs.indexOf(j), 1);
  drawJobs();
  if (j.meta) {
    await del('draft/' + j.id);
    await clearResume(j.id);
  }
});
const rowFor = (id, size) => ({ id, size, author: me.id, v: state.v });
async function deliver(m, content) {
  const box = await writeMessage(ring, m, { ...content, name: ring.names[me.id] });
  await post('send', { id: m.id, v: m.v, size: m.size, box });
  if (tab || $('search').querySelector('input').value) switchTab(0);
  await sync(true);
}
async function clearResume(id) {
  const r = await store('resume');
  if (r?.id === id) await store('resume', null);
}
async function saveResume(j) {
  const obj = {
    key: j.raw,
    hashes: j.hashes,
    meta: j.meta,
    name: j.file.name,
    modified: j.file.lastModified,
  };
  await store('resume', { id: j.id, box: await pack(me.key, obj, 'resume/' + j.id) });
}
async function resumeHint() {
  const saved = await store('resume');
  if (!saved) return;
  const r = await unpack(me.key, saved.box, 'resume/' + saved.id);
  if (r.meta.v !== state.v || all.some((p) => p.id === saved.id)) {
    await clearResume(saved.id);
    return;
  }
  modal(
    '<h2>有一份未完成的上传</h2><p>' +
      esc(r.name) +
      ' · ' +
      formatSize(r.meta.size) +
      '</p><p>重新选择原文件后，将核对已有分块并继续上传。</p><div class="row"><button class="soft" id="abandon">放弃上传</button><button class="primary" id="continue">选择原文件</button><input type="file" hidden id="oldFile"></div>',
  );
  click('abandon', async () => {
    await del('draft/' + saved.id);
    await clearResume(saved.id);
    close();
  });
  click('continue', () => $('oldFile').click());
  $('oldFile').onchange = safe(async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.name !== r.name || f.size !== r.meta.size || f.lastModified !== r.modified)
      throw Error('名称、大小或修改时间不同，请选择原文件');
    close();
    jobs.push({
      file: f,
      id: saved.id,
      meta: r.meta,
      raw: r.key,
      hashes: r.hashes,
      stage: 'queued',
      status: '准备续传',
    });
    drawJobs();
    await pump();
  });
}
async function upload(j) {
  j.stage = 'uploading';
  j.status = '准备加密';
  j.stop = false;
  drawJobs();
  if (!j.meta || j.meta.v !== state.v) {
    if (j.meta) j.id = random(16);
    j.meta = rowFor(j.id, j.file.size);
    j.raw = random();
    j.hashes = {};
  }
  const { file, meta } = j;
  if (all.some((p) => p.id === j.id)) {
    await clearResume(j.id);
    return;
  }
  const have = new Set((await post('start', meta)).parts);
  const key = await aes(j.raw);
  const n = Math.ceil(file.size / CHUNK);
  for (let i = 0; i < n; i++) {
    if (j.stop) throw Error('已暂停');
    const data = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
    const sum = b64(await digest(data));
    if (have.has(i)) {
      if (j.hashes[i] !== sum) throw Error('分块与原文件不一致，请移除后重新发送');
    } else {
      j.hashes[i] = sum;
      await saveResume(j);
      const cipher = await seal(key, data, partLabel(meta, i));
      for (let trial = 0; trial < 3; trial++) {
        if (j.stop) throw Error('已暂停');
        j.controller = new AbortController();
        try {
          await req('blob/' + j.id + '/' + i, {
            body: cipher,
            signal: AbortSignal.any([j.controller.signal, AbortSignal.timeout(120000)]),
          });
          break;
        } catch (e) {
          if (j.stop || trial === 2 || (e.status && e.status < 500)) throw e;
          j.status = '连接中断，正在重试';
          drawJobs();
          await new Promise((r) => setTimeout(r, 1000 * (trial + 1)));
        }
      }
    }
    j.progress = Math.round((100 * (i + 1)) / n);
    j.status = j.progress + '%';
    drawJobs();
  }
  if (j.stop) throw Error('已暂停');
  const name = file.name
    .replace(/[\u0000-\u001f\u007f\\/\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(0, 240);
  await deliver(meta, { file: { key: j.raw, name: name || 'file', type: previewType(file.type) } });
  await clearResume(j.id);
}
async function pump() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const j = jobs.find((x) => x.stage === 'queued');
      if (!j) break;
      try {
        await upload(j);
        jobs.splice(jobs.indexOf(j), 1);
      } catch (e) {
        j.status = j.stop ? '已暂停' : explain(e);
        j.stage = 'paused';
      }
      drawJobs();
    }
  } finally {
    running = false;
  }
}
async function send() {
  const input = $('message'),
    text = input.value;
  if (!ring) return;
  if (new TextEncoder().encode(text).length > 48000) throw Error('文字太长，请分段发送');
  jobs
    .filter((j) => j.stage === 'ready')
    .forEach((j) => {
      j.stage = 'queued';
      j.status = '等待上传';
    });
  input.value = '';
  drawJobs();
  pump();
  if (text.trim()) {
    try {
      await deliver(rowFor(random(16), 0), { text });
    } catch (e) {
      input.value = text + input.value;
      sizes();
      throw e;
    }
  }
  if (!matchMedia('(pointer:coarse)').matches) input.focus();
}
click('send', send);
click('pickFile', () => $('files').click());
click('pickPhoto', () => $('photos').click());
for (const el of [$('files'), $('photos')])
  el.onchange = () => {
    queue([...el.files]);
    el.value = '';
  };
$('message').oninput = sizes;
$('message').onkeydown = safe(async (e) => {
  if (
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    !matchMedia('(pointer:coarse)').matches
  ) {
    e.preventDefault();
    await send();
  }
});
click('paste', async () => {
  try {
    const value = await navigator.clipboard.readText();
    if (value) {
      const el = $('message');
      el.setRangeText(value, el.selectionStart, el.selectionEnd, 'end');
      el.focus();
      sizes();
      return;
    }
    const items = await navigator.clipboard.read();
    for (const i of items) {
      const type = i.types.find((t) => t.startsWith('image/'));
      if (type)
        return queue([
          new File([await i.getType(type)], '截图-' + Date.now() + '.' + type.split('/')[1], { type }),
        ]);
    }
    say('没有可粘贴的文字或图片');
  } catch {
    say('请在输入框中长按粘贴，或使用 Ctrl + V');
  }
});
document.addEventListener('paste', (e) => {
  if (!ring || dialog.open || e.target.tagName === 'INPUT') return;
  if (e.clipboardData.files.length) {
    e.preventDefault();
    queue([...e.clipboardData.files]);
  } else if (e.target !== $('message')) {
    e.preventDefault();
    $('message').value += e.clipboardData.getData('text/plain');
    sizes();
    $('message').focus();
  }
});
for (const event of ['dragover', 'drop', 'dragleave', 'dragend'])
  document.addEventListener(event, (e) => {
    if (!ring || dialog.open) return;
    if (!['dragover', 'drop'].includes(event)) {
      $('drop').hidden = true;
      return;
    }
    e.preventDefault();
    $('drop').hidden = event !== 'dragover';
    if (event === 'drop') queue([...e.dataTransfer.files]);
  });
async function start() {
  if (!isSecureContext || !crypto.subtle)
    throw Error('请使用独立的 HTTPS 域名，或在本机通过 localhost 访问。');
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js', { type: 'module', updateViaCache: 'none' });
      await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 2500))]);
      streamReady = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.oncontrollerchange = () => {
        streamReady = true;
        if (ring) render(false);
      };
    } catch {}
  }
  const info = await api('info');
  me = await store('me');
  if (!info.ready) return setup();
  const waiting = await store('waiting');
  if (!me && waiting && !codeInLink) return waitApproval(waiting);
  if (!me) return join(false, codeInLink);
  $('splash').hidden = true;
  $('gate').hidden = true;
  $('shell').hidden = false;
  switchTab(0);
  await sync(true);
  if (!ring) return;
  sizes();
  await resumeHint();
  sync.timer = setInterval(() => {
    if (ring && !document.hidden) safe(() => sync())();
  }, 2200);
  document.addEventListener('visibilitychange', () => {
    if (ring && !document.hidden) safe(() => sync())();
  });
  window.addEventListener(
    'online',
    safe(() => ring && sync(true)),
  );
  if (!streamReady) say('未启用流式下载，大文件请使用新版 Chrome 或 Edge');
  if (codeInLink) say('当前浏览器已配对，无需重复添加');
}
start().catch((e) => {
  show(head('暂时无法打开', esc(explain(e))) + '<button class="primary" id="reload">重新连接</button>');
  click('reload', () => location.reload());
});
