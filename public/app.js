import { orderedReader, uploadPool } from './parallel.js';
import {
  api,
  store,
  updateDevice,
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
  attachmentKind,
  aes,
  seal,
  partLabel,
  CHUNK,
  chunkData,
  routedChunk,
  b64,
  digest,
} from './core.js';
import { findMessages } from './search.js';
import { openFilters, showResults, updateSenders } from './search-panel.js';
import { watchChanges } from './live.js';
import { network, modes, labels } from './network.js';
import { acceptTransfer, finishTransfer } from './transfer.js';
import { stageCredential, openCredential, protect, unlock } from './lock.js';
import { mountInstall } from './install.js';
import { paint } from './qr.js';
import { bindScanner, scanControls } from './scan.js';
import { deviceIcons, resolveIcon, profileId, readProfiles, writeProfile } from './profiles.js';
import { icon } from './icons.js';
import { enter, pop, sent, newMessages, swapPanel } from './motion.js';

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
  if (leaving) return;
  const n = $('notice');
  (dialog.open ? dialog : document.body).append(n);
  n.hidden = false;
  n.textContent = s;
  enter(n);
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
  enter(gate);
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
const session = new AbortController();
const req = (url, opt = {}) =>
  api(url, {
    token: me.token,
    signal: AbortSignal.any
      ? AbortSignal.any([session.signal, AbortSignal.timeout(90000)])
      : session.signal,
    ...opt,
  });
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
function revealCode(id, seed) {
  const field = $(id);
  let visible = false;
  click(id, () => {
    visible = !visible;
    field.textContent = visible ? seed : '••••••••  点击显示恢复码';
    field.setAttribute('aria-pressed', String(visible));
  });
}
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
        '<form class="form" id="form"><button type="button" class="secret" aria-pressed="false" id="recovery">••••••••  点击显示恢复码</button>' +
        '<button type="button" class="soft" id="copyRecovery">' +
        icon('copy') +
        '复制恢复码</button><label class="check"><input id="backed" required type="checkbox">我已将恢复码保存在安全的位置</label><button type="submit" class="primary">创建并进入</button><button type="button" class="link" id="back">返回</button></form>',
    );
    click('back', setup);
    revealCode('recovery', seed);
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
        ? '仅在可信设备上输入恢复码。原浏览器仍可访问，新浏览器需单独开启 PIN。'
        : '主设备点「添加设备」，再扫码或输入配对码。',
    ) +
      '<form class="form" id="form">' +
      (restore ? '' : nameField() + scanControls()) +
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
  if (restore) $('code').type = 'password';
  if (!restore) bindScanner({ dialog, modal });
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
  const previous = dialog.open
    ? { height: dialog.offsetHeight + 'px', width: dialog.offsetWidth + 'px' }
    : null;
  panel.innerHTML = html;
  dialog.scrollTop = 0;
  dialog.inert = false;
  if (!dialog.open) dialog.showModal();
  else swapPanel(dialog, panel, previous);
}
let ticketActive = false;
function close() {
  dialog.close();
}
dialog.onclose = () => {
  clearInterval(inviteTimer);
  if (dialog.open || leaving) return;
  dialog.inert = true;
  panel.querySelector('video')?.pause();
  // Native close immediately restores focus and stops the scanner. Keep the
  // inactive content only until the browser drops the dialog from the top layer.
  const exit = dialog.getAnimations().find((a) => a.transitionProperty === 'display');
  const clear = () => {
    if (!dialog.open) panel.replaceChildren();
  };
  if (exit) exit.finished.then(clear, clear);
  else clear();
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
    '<h2>添加设备</h2><p>在新设备上打开本站，点「扫码配对」，或输入下方配对码。请勿向他人展示。</p><canvas id="qr"></canvas><div class="secret" id="pairCode">' +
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
function checkIdle() {
  if (jobs.length || $('message').value.trim())
    throw Error('请先发送或清空草稿和附件，转让成功后会重新打开页面。');
}
function beginTransfer(id) {
  const { name } = displayDevice(id);
  ask(
    '将「' + name + '」设为主设备？',
    '请在 5 分钟内用两台设备完成确认。转让期间暂停新增上传和配对。完成后本机会变为普通设备，旧恢复码失效，历史内容保留。',
    '发起转让',
    async () => {
      checkIdle();
      await post('transfer/start', { target: id, v: state.v });
      await sync(true);
    },
  );
}
// Reopening a pending request in this page must show the same recovery code.
let recoveryDraft;
function handleTransferStatus(prev, h) {
  if (!h || h.nextId || recoveryDraft?.tx !== h.tx) recoveryDraft = undefined;
  const bar = $('transferBar');
  bar.hidden = !h;
  if (
    prev &&
    (prev.tx !== h?.tx ||
      (prev.nextId !== h?.nextId && $('transferPane')?.dataset.step === 'pending')) &&
    $('transferPane')
  ) {
    if (dialog.open) close();
  }
  if (!h) {
    if (prev) say('转让已取消或过期，原有权限不变');
    return;
  }
  const owner = h.source === me.id;
  const label = owner
    ? h.nextId
      ? '新设备已接受，请输入确认码'
      : '等待新设备接受转让'
    : h.nextId
      ? '已接受转让，查看确认码'
      : '收到主设备转让请求';
  bar.innerHTML =
    icon('devices') +
    '<span>' +
    label +
    '</span><strong>' +
    (owner && h.nextId ? '去确认' : '查看') +
    ' ›</strong>';
  bar.onclick = safe(transferDetails);
}
async function transferDetails() {
  const h = state.transfer;
  if (!h) return;
  const owner = me.id === h.source;
  const name = esc(displayDevice(owner ? h.target : h.source).name);
  let body = '',
    run;
  if (!h.nextId && !owner) {
    if (recoveryDraft?.tx !== h.tx) recoveryDraft = { tx: h.tx, seed: random() };
    const seed = recoveryDraft.seed;
    body =
      '<h2>接任主设备</h2><p>「' +
      name +
      '」请求把管理权交给本机。请离线保存本页的新恢复码。接受前刷新页面会生成不同的码，只有接受时显示的那份会在转让完成后生效。</p>' +
      '<button type="button" class="secret" aria-pressed="false" id="newRecovery">••••••••  点击显示恢复码</button>' +
      '<button id="copyNew" class="soft">' +
      icon('copy') +
      '复制新恢复码</button>' +
      '<label class="check"><input type="checkbox" id="savedNew">我已安全保存新的主设备恢复码</label><button id="acceptTransfer" class="primary" disabled>接受并显示确认码</button>';
    run = () => {
      revealCode('newRecovery', seed);
      click('copyNew', () => copy(seed));
      $('savedNew').onchange = () => {
        $('acceptTransfer').disabled = !$('savedNew').checked;
      };
      click('acceptTransfer', async () => {
        checkIdle();
        const button = $('acceptTransfer');
        button.disabled = true;
        try {
          const result = await acceptTransfer(me, h, seed);
          if (!button.isConnected || !dialog.open) return;
          await stageHandoff(h, result);
          await post('transfer/accept', result.body);
          if (button.isConnected) showProof(result.proof, h);
          await sync(true);
        } finally {
          button.disabled = false;
        }
      });
    };
  } else if (!owner) {
    const saved = await store('me');
    if (saved?.pending?.tx === h.tx && saved.pending.next.id === h.nextId) {
      const proof = await unpack(me.key, saved.pending.proof, 'approval/' + h.tx);
      if (state.transfer?.tx === h.tx) showProof(proof, h);
      return;
    }
    body = '<h2>请求已接受</h2><p>请回到接受请求的设备查看确认码。</p>';
  } else if (h.nextId) {
    body =
      '<h2>确认转让给「' +
      name +
      '」</h2><p>输入接收设备显示的 6 位数字。确认后旧恢复码立即失效，本机变为普通设备。其他设备不需要重新配对。</p>' +
      '<form class="form" id="form"><label>接收设备确认码<input id="handoffDigits" required inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]{6}" placeholder="6 位数字"></label><button class="primary" type="submit">确认转让</button></form>';
    run = () =>
      form(async () => {
        checkIdle();
        const field = $('handoffDigits');
        const result = await finishTransfer(me, ring, h, field.value);
        if (!field.isConnected || !dialog.open) return;
        await stageHandoff(h, result);
        await post('transfer/finish', result.body);
        await sync(true);
      });
  } else {
    body =
      '<h2>等待「' +
      name +
      '」接受</h2><p>请在接收设备打开 PrivateDrop，点击顶部的转让提示，保存新恢复码并接受。然后回到本机输入确认码。</p>';
  }
  transferModal(h, body);
  run?.();
}
function transferModal(h, body) {
  modal(
    '<div id="transferPane" data-step="' +
      (h.nextId ? 'accepted' : 'pending') +
      '">' +
      body +
      '<p class="transfer-note">请在 ' +
      esc(new Date(h.expires).toLocaleTimeString('zh-CN')) +
      ' 前完成。关闭此窗口可从顶部提示继续。</p>' +
      '<button id="cancelTransfer" class="link danger">取消转让</button></div>',
  );
  click('cancelTransfer', async () => {
    await post('transfer/cancel', { tx: h.tx });
    close();
    await sync(true);
  });
}
function showProof(proof, h) {
  transferModal(
    { ...h, nextId: true },
    '<h2>等待原主设备确认</h2><p>在原主设备的转让窗口输入下方数字。请勿把数字发给他人。</p><div id="handoffProof" class="digits">' +
      esc(proof) +
      '</div>',
  );
}
async function stageHandoff(h, { local, proof }) {
  const next = await stageCredential(me, local);
  const stage = { tx: h.tx, next };
  if (proof) stage.proof = await pack(me.key, proof, 'approval/' + h.tx);
  const active = await req('state');
  if (active.transfer?.tx !== h.tx || active.transfer.nextId !== h.nextId)
    throw Error('转让状态有变化，请重新打开');
  if ((await store('me'))?.pending?.tx === h.tx)
    throw Error('本机已尝试提交。请刷新查看结果，若仍未完成，请取消转让后重新发起。');
  await updateDevice(me, null, { stage });
}
// A lost final response must not strand either browser. Verify the new device
// against the server and decrypt its ring before replacing the previous login.
async function adoptHandoff() {
  const saved = await store('me');
  if (!saved || saved.id !== me.id) {
    leave();
    return true;
  }
  const pending = saved.pending;
  if (!pending) return false;
  const next = await openCredential(me, pending.next);
  let current;
  try {
    current = await api('state', { token: next.token, signal: AbortSignal.timeout(10000) });
  } catch (e) {
    if (e.status === 401) return false;
    throw e;
  }
  await readRing(next, current);
  await updateDevice(me, { ...pending.next, v: current.v }, { adopt: pending.tx });
  leave(true);
  return true;
}

let profiles = new Map();
function displayDevice(id, fallback) {
  const p = profiles.get(profileId(state, id));
  const name = p?.name ?? ring.names[id] ?? fallback;
  const choice = p?.icon ?? 'auto';
  return { name, choice, kind: resolveIcon(name, choice), invalid: p?.invalid };
}
function devices(actions = false) {
  return Object.keys(ring.names)
    .map((id) => {
      const { name, kind, invalid } = displayDevice(id);
      const self = id === me.id,
        admin = !!ring.members;
      const owner = id === state.ownerId || (self && admin);
      const canEdit = actions && (self || admin) && !state.transfer;
      const canManage = actions && !self && admin && !state.transfer;
      return (
        '<div class="device">' +
        icon(kind) +
        '<span class="cut" title="' +
        esc(name) +
        '">' +
        esc(name) +
        '</span>' +
        (invalid ? '<span class="danger">资料无效</span>' : '') +
        (owner ? '<span class="tag">主设备</span>' : '') +
        (self ? '<span class="tag">本机</span>' : '') +
        (canEdit
          ? '<div class="device-actions"><button class="action edit-device" aria-label="编辑 ' +
            esc(name) +
            '" data-edit="' +
            esc(id) +
            '">' +
            icon('edit') +
            '编辑</button>' +
            (canManage
              ? '<button class="action promote" data-promote="' +
                esc(id) +
                '">设为主设备</button><button class="danger action" data-remove="' +
                esc(id) +
                '">移除</button>'
              : '') +
            '</div>'
          : '') +
        '</div>'
      );
    })
    .join('');
}
function editDevice(id) {
  const snapshot = state;
  const original = displayDevice(id);
  const scrollTop = dialog.scrollTop;
  const back = () => {
    settings();
    dialog.scrollTop = scrollTop;
  };
  modal(
    '<h2>编辑设备</h2>' +
      '<form class="form" id="form"><div class="device-preview"><div id="previewIcon"></div><div><strong id="previewName"></strong><small>' +
      (id === me.id ? '本机' : '已配对设备') +
      (id === state.ownerId ? ' · 主设备' : '') +
      '</small></div></div>' +
      '<label>设备名称<input id="deviceName" required maxlength="28" autocomplete="off" placeholder="输入设备名称"></label>' +
      '<fieldset class="device-picker"><legend>设备图标</legend><div>' +
      Object.entries(deviceIcons)
        .map(
          ([value, label]) =>
            '<label><input type="radio" name="deviceIcon" value="' +
            value +
            '"' +
            (value === original.choice ? ' checked' : '') +
            '>' +
            icon(value === 'auto' ? 'devices' : value) +
            '<span>' +
            label +
            '</span></label>',
        )
        .join('') +
      '</div></fieldset><p class="profile-hint">' +
      icon('lock') +
      '修改会加密同步到所有设备，历史消息也会显示新的名称和图标。</p>' +
      '<div class="row"><button type="button" id="cancelEdit" class="soft">取消</button><button type="submit" class="primary">保存修改</button></div></form>',
  );
  const editor = $('form'),
    input = $('deviceName');
  input.value = original.name;
  const choice = () => editor.elements.deviceIcon.value;
  function preview() {
    const name = input.value.trim();
    $('previewName').textContent = name || '未命名设备';
    $('previewIcon').innerHTML = icon(resolveIcon(name, choice()));
  }
  editor.oninput = (e) => {
    preview();
    if (e.target.name === 'deviceIcon') pop($('previewIcon'));
  };
  preview();
  click('cancelEdit', back);
  form(async () => {
    const details = { name: input.value.trim(), icon: choice() };
    if (!original.invalid && details.name === original.name && details.icon === original.choice)
      return back();
    const body = await writeProfile(ring, snapshot, id, details);
    if (!editor.isConnected || !dialog.open) return;
    try {
      await post('profile', body);
    } catch (e) {
      if (e.status === 409 || e.status === 404) await sync(true);
      throw e;
    }
    await sync(true);
    if (editor.isConnected && dialog.open) back();
    say('设备资料已更新');
  });
}
function retentionSettings() {
  const current = state.retention;
  const choices = [null, 1, 3, 7, 14, 30, 90]
    .map(
      (n) =>
        '<option value="' +
        (n ?? 'default') +
        '" ' +
        (current === n ? 'selected' : '') +
        '>' +
        (n === null ? '跟随服务器（' + state.defaultDays + ' 天）' : n + ' 天') +
        '</option>',
    )
    .join('');
  modal(
    '<h2>自动清理</h2><p>所有设备共用。保留期从发送时开始，收藏的内容始终保留。取消收藏后，过期消息也会被清理。</p><label class="field">未收藏消息的保留时间<select id="days">' +
      choices +
      '</select></label><div class="row"><button class="soft" id="backSettings">返回</button><button id="applyDays" class="primary" disabled>下一步</button></div>',
  );
  click('backSettings', settings);
  const days = () => ($('days').value === 'default' ? null : Number($('days').value));
  $('days').onchange = () => {
    $('applyDays').disabled = days() === current;
  };
  click('applyDays', async () => {
    const next = days();
    const { count, previous } = await post('retention', { days: next, preview: true });
    if (!$('days') || !dialog.open) return;
    ask(
      '保留 ' + (next ?? state.defaultDays) + ' 天？',
      count
        ? '将从所有设备的对话中立即删除 ' + count + ' 条未收藏的过期消息及附件，无法撤销。'
        : '新期限适用于现有及之后发送的消息。目前没有需要立即清理的内容。',
      count ? '确认清理' : '确认修改',
      async () => {
        await post('retention', { days: next, count, previous });
        await sync(true);
      },
      count > 0,
    );
  });
}
function installHelp() {
  modal(
    '<h2>添加到桌面</h2><p>请使用已经配对的浏览器打开当前网址。</p><div class="instructions"><h3>Android</h3><p>打开 Chrome 右上角的 ⋮ 菜单，选择「添加到主屏幕」，再选择「安装」或「创建快捷方式」。</p><h3>Windows 和 Linux</h3><p>在 Chrome 或 Edge 地址栏点安装图标，或从浏览器菜单中选择安装此网站。</p></div><p>若已安装，请直接从桌面打开。应用需要连接服务器才能收发消息。</p><button id="backSettings" class="soft">返回设置</button>',
  );
  click('backSettings', settings);
}
const deviceHint = () =>
  state.transfer
    ? '转让期间暂时无法编辑设备。'
    : ring.members
      ? '可以修改所有设备的名称和图标。'
      : '可以修改本机的名称和图标。';
function bindDeviceActions() {
  for (const btn of panel.querySelectorAll('[data-edit]'))
    btn.onclick = () => editDevice(btn.dataset.edit);
  for (const btn of panel.querySelectorAll('[data-promote]'))
    btn.onclick = () => beginTransfer(btn.dataset.promote);
  panel.querySelectorAll('[data-remove]').forEach(
    (btn) =>
      (btn.onclick = () => {
        const id = btn.dataset.remove;
        ask(
          '移除「' + displayDevice(id).name + '」？',
          '将更换后续消息的加密密钥。已保存的内容无法远程抹除，未完成的上传将失效。',
          '移除设备',
          () => updateRoster(ring.members.filter((m) => m.id !== id)),
          true,
        );
      }),
  );
}
const routes = network(() => !leaving && me?.token, drawNetwork);
function drawNetwork({
  mode,
  plan,
  primary,
  enabled,
  primaryMs,
  directMs,
  primaryCount,
  directCount,
  checking,
  failed,
}) {
  if (leaving) return;
  const active = labels[plan.active];
  $('routeLabel').textContent = active;
  $('sync').title = '端到端加密 · 附件线路：' + active;
  if ($('networkSummary')) $('networkSummary').textContent = modes[mode][0] + ' · ' + active;
  for (const port of streams) port.postMessage({ route: plan });
  if (!$('routeMode')) return;
  $('routeMode').value = mode;
  $('routeDetail').textContent =
    modes[mode][1] + (live.active ? ' 消息实时同步。' : ' 消息轮询同步。');
  $('networkActive').textContent = active;
  $('networkState').textContent = plan.active === 'blocked' ? '附件传输已暂停' : '附件传输线路';
  $('networkHint').textContent =
    plan.active === 'blocked'
      ? '请切换到对应网络，或选择智能模式后重试。'
      : primaryMs === null
        ? '主站连接异常，请检查网络。登录、配对和消息同步需要主站。'
        : !enabled
          ? '服务器尚未配置 IPv6 直连入口。当前使用主站，原有配对不受影响。'
          : failed && ['auto', 'prefer'].includes(mode)
            ? 'IPv6 暂不可用，已使用主站。网络变化后会重新检测。'
            : '仅加密附件分块使用所选线路。登录、配对和消息同步始终通过主站。';
  const ms = (value, count) =>
    value == null
      ? value === null
        ? '不可达'
        : '未检测'
      : (count > 1 ? count + ' 次平均 ' : '') + value + ' ms';
  $('routePrimary').textContent = labels[primary] + (primary === 'origin' ? '' : ' · 主站');
  $('primaryTime').textContent = ms(primaryMs, primaryCount);
  $('directTime').textContent = enabled ? ms(directMs, directCount) : '未配置';
  $('retryRoute').disabled = checking;
  $('retryRoute').textContent = checking ? '正在检测…' : '重新检测';
}
function networkPanel() {
  if (!ring) return;
  rail(false);
  modal(
    '<h2>网络与连接</h2><section class="network-panel">' +
      '<div class="current-route">' +
      icon('route') +
      '<div><small id="networkState"></small><strong id="networkActive"></strong></div>' +
      '<button id="retryRoute" class="soft"></button></div>' +
      '<label>连接模式<select id="routeMode">' +
      Object.entries(modes)
        .map(([id, [name]]) => '<option value="' + id + '">' + name + '</option>')
        .join('') +
      '</select></label>' +
      '<p id="routeDetail"></p><div class="route-lines">' +
      '<div><span id="routePrimary"></span><strong id="primaryTime"></strong></div>' +
      '<div><span>IPv6 直连</span><strong id="directTime"></strong></div></div>' +
      '<p id="networkHint" role="status"></p><button id="backSettings" class="soft">返回空间设置</button></section>',
  );
  $('routeMode').onchange = (e) => routes.choose(e.target.value);
  click('retryRoute', () => routes.refresh(true));
  click('backSettings', settings);
  drawNetwork(routes.snapshot());
  routes.refresh(false, true);
}
click('sync', networkPanel);
function settings() {
  rail(false);
  modal(
    '<h2>空间设置</h2><section id="appearance"></section>' +
      '<section class="preferences">' +
      '<div>' +
      icon('route') +
      '<div><h3>网络与连接</h3><p id="networkSummary"></p></div><button class="soft" id="network">管理</button></div>' +
      '<div>' +
      icon('lock') +
      '<div><h3>本机应用锁</h3><p>' +
      (me.guard ? '已启用 · 闲置 5 分钟后锁定' : '使用 PIN 保护此浏览器') +
      '</p></div><button class="soft" id="managePin">' +
      (me.guard ? '管理' : '开启') +
      '</button></div>' +
      '<div>' +
      icon('clock') +
      '<div><h3>自动清理</h3><p>未收藏的消息保留 ' +
      state.days +
      ' 天</p></div>' +
      (ring.members
        ? '<button id="retention" class="soft">更改</button>'
        : '<span class="sub">主设备管理</span>') +
      '</div>' +
      '<div>' +
      icon('desktop') +
      '<div><h3>添加到桌面</h3><p>从桌面直接打开对话</p></div><button class="soft" id="installApp">安装方法</button></div></section>' +
      '<section class="device-settings"><h3>已配对设备</h3><p>' +
      deviceHint() +
      '</p><div id="deviceRows">' +
      devices(true) +
      '</div></section>' +
      (ring.members
        ? '<button class="soft" id="inviteMore">' + icon('plus') + '添加设备</button>'
        : '<p>添加或移除设备请在主设备上操作。</p>') +
      '<p>空间已用 ' +
      formatSize(state.usage) +
      ' / ' +
      formatSize(state.quota) +
      '。退出前请确认已保存主设备恢复码。</p><button class="soft danger" id="forget">退出此浏览器</button>',
  );
  click('network', networkPanel);
  drawNetwork(routes.snapshot());
  mountInstall(installHelp);
  click('managePin', managePin);
  if ($('retention')) click('retention', retentionSettings);
  window.mountAppearance($('appearance'));
  if ($('inviteMore')) click('inviteMore', addDevice);
  bindDeviceActions();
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
const sessions =
  'BroadcastChannel' in globalThis ? new BroadcastChannel('privatedrop.session') : null;
const streams = new Set();
const objectUrls = new Set();
function objectUrl(blob) {
  session.signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  objectUrls.add(url);
  return url;
}
function releaseUrl(url) {
  if (objectUrls.delete(url)) URL.revokeObjectURL(url);
}
// Discard restored sessions, including tabs frozen before another tab enabled its lock.
window.addEventListener('pageshow', (e) => {
  if (e.persisted) leave();
});
let leaving = false;
function stopSession() {
  if (leaving) return;
  leaving = true;
  session.abort();
  live.stop();
  outbox.clear();
  clearInterval(sync.timer);
  clearInterval(inviteTimer);
  clearInterval(waitTimer);
  clearInterval(armLock.timer);
  ticketActive = false;
  panel.querySelector('video')?.pause();
  if (dialog.open) dialog.close();
  panel.replaceChildren();
  $('shell').hidden = true;
  $('message').value = '';
  $('notice').hidden = true;
  $('notice').textContent = '';
  resetSearch();
  for (const id of ['feed', 'roster', 'jobs', 'downloads', 'onboard']) $(id).replaceChildren();
  for (const job of jobs) {
    job.stop = true;
    job.controller?.abort();
  }
  jobs.length = 0;
  for (const port of streams) {
    port.postMessage('stop');
    port.close();
  }
  streams.clear();
  for (const url of objectUrls) releaseUrl(url);
  profiles.clear();
  recoveryDraft = ring = state = null;
  all = [];
}
function leave(broadcast = false) {
  stopSession();
  me = null;
  if (broadcast) sessions?.postMessage('clear');
  document.body.replaceChildren();
  location.replace('/');
}
if (sessions)
  sessions.onmessage = (e) => {
    if (e.data === 'clear') leave();
  };
async function forget(local = me) {
  await updateDevice(local, null, { forget: true });
  leave(true);
}
async function disconnected(error) {
  const active = me;
  stopSession();
  try {
    if (await adoptHandoff()) return;
    // A removal can race with pagination. Only /state confirms revocation.
    if (error.code !== 'DEVICE_REVOKED') {
      try {
        await api('state', { token: active.token, signal: AbortSignal.timeout(6000) });
      } catch (e) {
        error = e;
      }
    }
    if (error.code === 'DEVICE_REVOKED' && !(await store('me'))?.pending) {
      await updateDevice(active, null, { forget: true, revoked: true });
      return leave(true);
    }
  } catch {
    // A pending transfer or a storage failure needs a retry with intact keys.
  }
  const local = { id: active.id, guard: active.guard };
  me = null;
  show(
    head('此设备已断开', '暂时无法确认授权。请检查登录状态后重连，本机凭据已保留。') +
    '<button class="soft" id="restart">重新连接</button>' +
    '<button class="link" id="clearLocal">退出此浏览器</button>',
  );
  click('restart', () => location.reload());
  click('clearLocal', () =>
    ask('退出此浏览器？', '将清除本机凭据和未完成的转让。', '退出', () => forget(local), true),
  );
}
const pinField = (id, title) =>
  '<label>' +
  title +
  '<input type="password" id="' +
  id +
  '" inputmode="numeric" autocomplete="off" required minlength="6" maxlength="12" pattern="[0-9]{6,12}" placeholder="6 至 12 位数字"></label>';
function managePin() {
  if (state.transfer) throw Error('请在转让完成或取消后更改应用锁');
  const enabled = !!me.guard;
  modal(
    '<h2>本机应用锁</h2><p>只保护这个浏览器。重新打开或闲置 5 分钟后需要 PIN，锁定会中断传输并清空未发送的草稿。</p>' +
      '<form id="form" class="form">' +
      (enabled ? pinField('oldPin', '当前 PIN') : '') +
      pinField('newPin', enabled ? '新 PIN' : '设置 PIN') +
      pinField('repeatPin', '确认新 PIN') +
      '<p>请先保管好主设备恢复码。忘记 PIN 后需退出并重新配对或恢复。</p>' +
      '<button type="submit" class="primary">' +
      (enabled ? '更改 PIN 并锁定' : '启用并锁定') +
      '</button>' +
      (enabled
        ? '<button type="button" class="soft danger" id="disablePin">验证当前 PIN 并关闭应用锁</button>'
        : '') +
      '</form>',
  );
  const verify = async () => {
    if (enabled) await unlock(me, $('oldPin').value);
  };
  if (enabled)
    click('disablePin', async () => {
      await verify();
      const { id, key, token, v } = me;
      await updateDevice(me, { id, key, token, v });
      leave(true);
    });
  form(async () => {
    const pin = $('newPin').value;
    if (pin !== $('repeatPin').value) throw Error('两次输入的 PIN 不一致');
    await verify();
    await updateDevice(me, await protect(me, pin));
    leave(true);
  });
}
function pinScreen(saved) {
  show(
    head('私人空间已锁定', '输入这台设备的 PIN 继续。') +
      '<form id="form" class="form">' +
      pinField('pin', '本机 PIN') +
      '<button class="primary" type="submit">解锁</button><button id="forgotPin" type="button" class="link">忘记 PIN？</button></form>',
  );
  click('forgotPin', () =>
    ask(
      '退出并清除本机配对？',
      '仅清除此浏览器的凭据和续传记录。主设备需要原恢复码，其他设备需要重新配对。服务器内容会保留。',
      '清除本机配对',
      () => forget(saved),
      true,
    ),
  );
  form(async () => {
    const value = $('pin').value;
    $('pin').value = '';
    const active = await unlock(saved, value);
    const latest = await store('me');
    if (!latest || latest.guard?.box !== saved.guard.box) return leave();
    me = active;
    me.v = latest.v;
    $('notice').hidden = true;
    gate.replaceChildren();
    await openSpace().catch(startFailure);
  });
}
function armLock() {
  const delay = 300000;
  let last = Date.now();
  const check = (activity = false) => {
    if (leaving) return;
    if (Date.now() - last >= delay) return leave();
    if (activity) last = Date.now();
  };
  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
    document.addEventListener(event, () => check(true), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => check());
  window.addEventListener('pageshow', () => check());
  armLock.timer = setInterval(() => check(), 1000);
  $('lockNow').hidden = false;
  click('lockNow', () => leave(true));
}
function rail(open) {
  $('shell').classList.toggle('expanded', open);
  $('menu').setAttribute('aria-expanded', String(open));
}
click('menu', () => rail(true));
click('veil', () => rail(false));
click('closeRail', () => rail(false));
click('invite', addDevice);
click('settings', settings);
click('info', settings);
const tabs = $('tabs');
tabs.innerHTML = uiNames
  .map((name, i) => '<button>' + icon(['chat', 'star', 'image', 'file'][i]) + name + '</button>')
  .join('');
[...tabs.children].forEach((b, j) => (b.onclick = () => switchTab(j)));
function switchTab(i) {
  const changed = i !== tab;
  tab = i;
  $('title').textContent = uiNames[i];
  resetSearch();
  rail(false);
  tabs.style.setProperty('--tab', i);
  [...tabs.children].forEach((b, j) => {
    b.classList.toggle('active', j === i);
    b.setAttribute('aria-current', String(j === i));
  });
  render(true);
  if (changed) {
    enter($('title'), 4);
    enter($('feed'), 7);
    pop(tabs.children[i].querySelector('svg'));
  }
  if (i === 1 && hasMore) safe(() => sync(true))();
}
function copy(s) {
  return navigator.clipboard.writeText(s).then(() => say('已复制到剪贴板'));
}
const outbox = new Map();
let lastCheck = 0;
let sending = 0,
  notified = false;
function reconcile(revision) {
  if (leaving || document.hidden || revision === lastRev) return;
  if (polling) notified = revision || true;
  else safe(() => sync())();
}
const live = watchChanges(
  (revision) => {
    // Give a simultaneous HTTP acknowledgement a moment to supply the same change.
    if (sending && revision) setTimeout(() => reconcile(revision), 60);
    else reconcile(revision);
  },
  () => drawNetwork(routes.snapshot()),
);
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
async function sync(force = false, accepted) {
  if (leaving) return;
  if (polling) {
    if (force) rerun = true;
    return;
  }
  polling = true;
  try {
    const priorTransfer = state?.transfer;
    const query = new URLSearchParams({ r: force ? '' : lastRev, feed: '1', since: lastRev });
    if (live.needed) query.set('live', '1');
    const s = accepted || (await req('state?' + query));
    if (leaving) return;
    live.connect(s.ticket);
    delete s.ticket;
    lastCheck = Date.now();
    status(false);
    routes.observe(s.routes);
    if (s.same) {
      // A filter can open while the periodic state request is in flight.
      if (hasMore && needsHistory() && !searchFailed) rerun = true;
      return;
    }
    const newRoster = !state || !ring || state.v !== s.v;
    const newProfiles = newRoster || JSON.stringify(s.profiles) !== JSON.stringify(state.profiles);
    if (newRoster) {
      ring = await readRing(me, s);
      me.v = s.v;
      await updateDevice(
        me,
        null,
        me.pending && s.transfer?.tx !== me.pending.tx ? { discard: me.pending.tx } : undefined,
      );

      $('qty').textContent = Object.keys(ring.names).length;
      $('invite').hidden = !ring.members;
    }
    const descend = force || !state || nearEnd(),
      previous = state?.latest;
    if (newProfiles) profiles = await readProfiles(ring, s);
    const { delta, page: firstPage } = s;
    delete s.delta;
    delete s.page;
    state = s;
    if (newProfiles) $('roster').innerHTML = devices();
    if ($('deviceRows') && (newProfiles || priorTransfer?.tx !== s.transfer?.tx)) {
      $('deviceRows').innerHTML = devices(true);
      panel.querySelector('.device-settings p').textContent = deviceHint();
      bindDeviceActions();
    }
    if (priorTransfer && s.transfer?.tx !== priorTransfer.tx)
      await updateDevice(me, null, { discard: priorTransfer.tx });
    handleTransferStatus(priorTransfer, s.transfer);
    $('usage').textContent = formatSize(s.usage) + ' / ' + formatSize(s.quota);
    $('capacity').value = (s.usage / s.quota) * 100;
    // Fetch encrypted records in pages. Search criteria stay on this device.
    const history = () => tab === 1 || needsHistory();
    let fresh = [],
      more = hasMore;
    if (Array.isArray(delta) && !newRoster) {
      // Paging can overlap a send, so merge by ID even for append-only changes.
      const added = await decodeRows(delta);
      const seen = new Set(added.map((row) => row.id));
      fresh = added.concat(all.filter((row) => !seen.has(row.id)));
      if (!history() && fresh.length > loaded) {
        fresh.length = loaded;
        more = true;
      }
    } else {
      const page = firstPage ?? (await req('list'));
      if (leaving) return;
      fresh = await decodeRows(page);
      more = page.length === 40;
    }
    while (!leaving && more && (fresh.length < loaded || history())) {
      const page = await req('list?before=' + fresh.at(-1).seq);
      if (leaving) return;
      fresh.push(...(await decodeRows(page)));
      more = page.length === 40;
    }
    if (leaving) return;
    const confirmed = new Set();
    for (const row of fresh) if (outbox.delete(row.id)) confirmed.add(row.id);
    hasMore = more;
    searchFailed = false;
    const diff =
      all.length !== fresh.length ||
      fresh.some((m, i) => all[i].id !== m.id || all[i].star !== m.star || all[i].box !== m.box);
    all = fresh;
    if ($('filterSender')) updateSenders(senderOptions(), hasMore);
    lastRev = s.r;
    if (diff || force || newProfiles) render(descend && (force || s.latest !== previous));
    if (descend && previous != null && s.latest > previous) {
      const ids = fresh
        .slice(0, 3)
        .filter((m) => m.seq > previous && !confirmed.has(m.id))
        .map((m) => m.id);
      newMessages($('feed'), ids);
    }
    if (!descend && s.latest > previous) say('有新消息，向下滚动查看');
  } catch (e) {
    if (leaving) return;
    if (e.status === 401) return await disconnected(e);
    status(true);
    lastCheck = 0;
    if (!leaving && hasMore && needsHistory()) {
      searchFailed = true;
      if ($('loadSenders')) $('loadSenders').textContent = '连接失败，点击重试';
      render();
    }
    if (force || !state || e.name === 'OperationError') throw e;
  } finally {
    polling = false;
    if (notified === lastRev) notified = false;
    if ((rerun || notified) && !leaving) {
      const reload = rerun;
      rerun = notified = false;
      safe(() => sync(reload))();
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
const pageId = random(16);
const mediaPath = (kind, id) => '/local/' + kind + '/' + id + '?page=' + pageId;
function rate(bytes, start) {
  const seconds = (performance.now() - start) / 1000;
  return bytes > 0 && seconds > 0 ? ' · ' + formatSize(Math.round(bytes / seconds)) + '/s' : '';
}
function downloadMeter(m) {
  const el = document.createElement('div');
  el.className = 'job';
  el.innerHTML =
    icon('download') +
    '<div class="cut">' +
    esc(m.data.file.name) +
    '<progress max="100" value="0"></progress></div><span class="state">准备下载</span>';
  $('downloads').append(el);
  const start = performance.now();
  return ({ bytes, total, done, error, cancelled }) => {
    if (error || cancelled) {
      el.remove();
      if (error) say('下载中断，请检查网络后重试');
      return;
    }
    const percent = done ? 100 : Math.min(99, Math.floor((bytes * 100) / total));
    el.querySelector('progress').value = percent;
    el.querySelector('.state').textContent = percent + '%' + rate(bytes, start);
    if (done) setTimeout(() => el.remove(), 1400);
  };
}
navigator.serviceWorker?.addEventListener('message', async (e) => {
  if (
    e.source !== navigator.serviceWorker.controller ||
    e.data?.kind !== 'transfer' ||
    e.data.page !== pageId ||
    !ring ||
    !me?.token ||
    leaving
  )
    return;
  // Keep the worker's four-second session handshake bounded on slow networks.
  await Promise.race([routes.ready(), new Promise((done) => setTimeout(done, 2750))]);
  if (leaving || !me?.token) return;
  const m = all.find((m) => m.id === e.data.id);
  if (!m?.data.file) return;
  const port = e.ports[0];
  const update = e.data.save ? downloadMeter(m) : null;
  streams.add(port);
  port.onmessage = ({ data }) => {
    if (data.fallback) return routes.fallback(data.fallback);
    if (!leaving) update?.(data);
    if (data.error || data.cancelled || data.done) {
      streams.delete(port);
      port.close();
    }
  };
  port.postMessage({
    id: me.id,
    key: me.key,
    v: me.v,
    token: me.token,
    route: routes.snapshot().plan,
  });
});
function transferChunk(path, cipher, signal, onProgress, required) {
  // XHR supplies upload progress within a 4 MiB chunk. Only ciphertext leaves the page.
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', '/api/' + path);
    xhr.setRequestHeader('Authorization', 'Bearer ' + me.token);
    xhr.setRequestHeader('X-Private-Drop', '1');
    if (required) xhr.setRequestHeader('X-Drop-Route', required);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'json';
    xhr.timeout = 120000;
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    xhr.upload.onprogress = (e) => onProgress(e.loaded / cipher.length);
    xhr.onabort = () => reject(Error('已暂停'));
    xhr.ontimeout = xhr.onerror = () => reject(Error('连接中断，请重试'));
    xhr.onload = () => {
      if (xhr.status === 200 && xhr.response?.ok) return resolve();
      reject(Object.assign(Error(xhr.response?.error || '上传未完成'), { status: xhr.status }));
    };
    xhr.send(cipher);
  });
}

function card(m) {
  const { file: f, text, bad } = m.data;
  const { name, kind: deviceKind } = bad
    ? { name: m.data.name, kind: 'devices' }
    : displayDevice(m.author, m.data.name);
  const kind = f && fileKind(f),
    path = mediaPath('view', m.id);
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
    (profileId(state, m.author) === profileId(state, me.id) ? 'mine' : '') +
    '" data-id="' +
    m.id +
    '" data-seq="' +
    (Number.isSafeInteger(m.seq) ? m.seq : '') +
    '"><div class="meta">' +
    icon(deviceKind) +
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
    (m.pending
      ? '<span role="status">' + m.pending + '</span>'
      : (bad
          ? ''
          : f
            ? action('save', '下载', 'download', '下载') +
              (kind === 'image' ? action('copyImage', '复制图片', 'copy') : '')
            : action('copy', '复制', 'copy', '复制')) +
        action('star', m.star ? '取消收藏' : '收藏', 'star', '', m.star ? 'gold' : '') +
        action('delete', '删除', 'trash')) +
    '</div></article>'
  );
}
let filters = {},
  searchFailed = false,
  resultLimit = 40;
const searching = () =>
  !!($('query').value.trim() || filters.type || filters.sender || filters.from || filters.to);
const needsHistory = () => searching() || (dialog.open && !!$('filterForm') && loadSenders);
let loadSenders = false;
function resetSearch() {
  filters = {};
  $('query').value = '';
  $('filters').classList.remove('active');
  $('results').hidden = true;
  $('criteria').textContent = '';
  $('criteria').removeAttribute('title');
  resultLimit = 40;
}
function senderOptions() {
  const names = new Map(),
    counts = new Map();
  const self = profileId(state, me.id);
  for (const id of Object.keys(ring.names)) {
    names.set(profileId(state, id), displayDevice(id).name);
  }
  const current = new Set(names.keys());
  for (const m of all) {
    const id = profileId(state, m.author);
    if (!m.data.bad && !names.has(id))
      names.set(id, displayDevice(m.author, m.data.name).name || '原发送设备');
  }
  for (const name of names.values()) counts.set(name, (counts.get(name) || 0) + 1);
  for (const [id, name] of names) {
    const suffix = counts.get(name) > 1 ? ' · ' + id.slice(0, 6) : '';
    const label = id === self ? '（本机）' : current.has(id) ? '' : '（历史设备）';
    names.set(id, name + suffix + label);
  }
  return names;
}
function completeHistory() {
  if (!hasMore || !needsHistory()) return;
  searchFailed = false;
  if (!polling) safe(() => sync(true))();
}
function runSearch() {
  resultLimit = 40;
  if (!searching()) $('filters').classList.remove('active');
  completeHistory();
  render(true);
}
function editFilters() {
  loadSenders = false;
  openFilters({
    modal,
    close,
    tab,
    title: uiNames[tab],
    filters: { ...filters, query: $('query').value },
    senders: senderOptions(),
    partial: hasMore,
    apply({ query, ...next }) {
      $('query').value = query;
      filters = next;
      runSearch();
    },
  });
  click('loadSenders', () => {
    loadSenders = true;
    $('loadSenders').textContent = '正在查找更早的记录…';
    completeHistory();
  });
}
click('filters', editFilters);
click('criteria', editFilters);
click('clearSearch', () => {
  resetSearch();
  render(true);
});
click('retrySearch', runSearch);
$('query').oninput = runSearch;

function render(bottom = false) {
  const active = searching();
  const rows = active || tab === 1 ? all : all.slice(0, loaded);
  const hits = findMessages(rows, state, tab, { ...filters, query: $('query').value });
  const matches = (active ? hits.slice(0, resultLimit) : hits).reverse();
  $('results').hidden = !active;
  if (active)
    showResults(
      filters,
      filters.sender ? senderOptions() : null,
      hits.length,
      hasMore,
      searchFailed,
    );
  const older = active ? hits.length > resultLimit : hasMore || rows.length < all.length;
  let html = older
      ? '<button id="older" class="link">' +
        (active ? '显示更早的结果' : '加载更早的消息') +
        '</button>'
      : '',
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
  const pending = !tab && !active && outbox.size;
  if (pending) for (const row of outbox.values()) html += card(row);
  if (!matches.length && !pending) {
    const first = !all.length && !tab && !active;
    const incomplete = active && hasMore;
    html +=
      '<div class="empty"><svg class="flight" aria-hidden="true" viewBox="0 0 420 240" fill="none"><defs><linearGradient id="flEmptyA" x1="0" y1="0" x2=".5" y2="1"><stop style="stop-color:var(--fl-top-a)"/><stop offset="1" style="stop-color:var(--fl-top-b)"/></linearGradient><linearGradient id="flEmptyB" x1="0" y1="0" x2=".6" y2="1"><stop style="stop-color:var(--fl-mid-a)"/><stop offset="1" style="stop-color:var(--fl-mid-b)"/></linearGradient></defs><g style="stroke:var(--fl-line)" opacity=".27"><circle cx="224" cy="120" r="112"/><circle cx="224" cy="120" r="84"/></g><path d="M-2 185C74 225 160 171 121 141 86 116 69 196 133 196 170 196 184 161 199 144" style="stroke:var(--fl-line)" stroke-dasharray="5 7" stroke-linecap="round" stroke-width="2.5"/><path d="M116 89 335 34 201 137Z" fill="url(#flEmptyA)"/><path d="M201 137 335 34 216 194Z" fill="url(#flEmptyB)"/><path d="m216 194 12-52 107-108Z" style="fill:var(--fl-deep)"/><path d="M228 142 335 34 277 193Z" fill="url(#flEmptyA)"/><g style="fill:var(--fl-line)"><path d="m83 56 3 10 10 3-10 3-3 10-3-10-10-3 10-3zM349 145l3 9 9 3-9 3-3 9-3-9-9-3 9-3z"/><circle cx="170" cy="39" r="3"/><circle cx="379" cy="85" r="3"/><circle cx="190" cy="211" r="2"/></g></svg><h2>' +
      (first
        ? '把第一条消息发给自己'
        : incomplete
          ? searchFailed
            ? '搜索未完成'
            : '正在查找更早的消息…'
          : active
            ? '没有匹配的消息'
            : '这里还没有内容') +
      '</h2><p>' +
      (first
        ? '在下方输入文字，或选择一张照片。已配对的设备都可以看到你发来的内容。'
        : incomplete
          ? searchFailed
            ? '请检查网络连接，然后重试。'
            : '正在本机解密并筛选历史记录。'
          : active
            ? '试试其他关键词，或调整筛选条件。'
            : tab === 3
              ? '文档、压缩包等会显示在这里。照片和视频请到「图片与视频」查看。'
              : '发送后，你可以在这里查看相关内容。') +
      '</p>' +
      (first && ring?.members && Object.keys(ring.names).length === 1
        ? '<button id="emptyPair" class="soft">' + icon('plus') + '配对另一台设备</button>'
        : '') +
      '</div>';
  }
  // Keep unchanged cards mounted. Moving a thumbnail to another document
  // or reassigning its src would trigger another download and decryption.
  const feed = $('feed');
  const template = document.createElement('template');
  template.innerHTML = html;
  const nodes = [...template.content.children];
  const cards = new Map(nodes.filter((el) => el.dataset.id).map((el) => [el.dataset.id, el]));
  const retained = new Map();
  for (const old of [...feed.children]) {
    const next = cards.get(old.dataset.id);
    if (next && old.isEqualNode(next)) retained.set(next, old);
    else old.remove();
  }
  let cursor = feed.firstElementChild;
  for (const node of nodes) {
    const card = retained.get(node) || node;
    if (cursor === card) cursor = cursor.nextElementSibling;
    else feed.insertBefore(card, cursor);
  }
  if ($('emptyPair')) click('emptyPair', addDevice);
  if ($('older'))
    click('older', async () => {
      const h = $('scroll').scrollHeight;
      if (active) {
        resultLimit += 40;
        render();
      } else {
        loaded += 40;
        if (all.length >= loaded || !hasMore) render();
        else await sync(true);
      }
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

async function smallBlob(m, update) {
  if (m.size > 96 * 1024 * 1024)
    throw Error('大文件需要浏览器流式下载支持，请在 Chrome 或 Edge 中通过 HTTPS 重新打开');
  await routes.ready();
  const parts = [],
    io = routes.connection(),
    key = await aes(m.data.file.key);
  const controller = new AbortController();
  const stop = () => controller.abort();
  session.signal.throwIfAborted();
  session.signal.addEventListener('abort', stop, { once: true });
  const count = Math.ceil(m.size / CHUNK);
  const read = orderedReader(
    0,
    count - 1,
    () => io.plan.width,
    (i) => chunkData(me, m, key, i, controller.signal, io),
    controller.signal,
  );
  try {
    for (let i = 0; i < count; i++) {
      parts.push(await read());
      const bytes = Math.min((i + 1) * CHUNK, m.size);
      update?.({ bytes, total: m.size, done: bytes === m.size });
    }
  } finally {
    stop();
    session.signal.removeEventListener('abort', stop);
  }
  return new Blob(parts, { type: previewType(m.data.file.type) });
}
async function saveFile(m) {
  const a = document.createElement('a');
  // Let the service worker respond to a navigation with Content-Disposition.
  // Chrome can bypass the worker for links bearing a download attribute.
  if (!streamReady) a.download = m.data.file.name;
  if (streamReady) a.href = mediaPath('save', m.id);
  else {
    const update = downloadMeter(m);
    try {
      a.href = objectUrl(await smallBlob(m, update));
    } catch (e) {
      update({ cancelled: true });
      throw e;
    }
    setTimeout(() => releaseUrl(a.href), 60000);
  }
  document.body.append(a);
  a.click();
  a.remove();
}
// Let scrolling cancel a press. Opening a sheet avoids accidental downloads.
// Some touch browsers synthesize a click at release, now over the sheet.
let heldImage = false;
document.addEventListener(
  'pointerdown',
  () => {
    heldImage = false;
  },
  true,
);
document.addEventListener(
  'click',
  (event) => {
    if (!heldImage || !event.detail) return;
    heldImage = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  true,
);
function enableImageActions(host, find) {
  let timer, press;
  const cancel = () => {
    clearTimeout(timer);
    press = null;
  };
  host.addEventListener('pointerdown', (e) => {
    cancel();
    const img = e.target.closest('img');
    if (!img || !e.isPrimary || e.pointerType === 'mouse') return;
    const m = find(img);
    if (!m) return;
    press = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      cancel();
      if (!img.isConnected || leaving) return;
      heldImage = true;
      modal(
        '<h2>图片操作</h2><p class="image-name">' +
          esc(m.data.file.name) +
          ' · ' +
          formatSize(m.size) +
          '</p><button class="primary" id="saveOriginal">' +
          icon('download') +
          '保存原图</button><button class="soft" id="copyOriginal">' +
          icon('copy') +
          '复制图片</button><button id="cancelImage" class="link">取消</button>',
      );
      click('saveOriginal', async () => {
        await saveFile(m);
        close();
      });
      click('copyOriginal', () => imageCopy(m));
      click('cancelImage', close);
    }, 550);
  });
  host.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(press.x - e.clientX, press.y - e.clientY) > 10) cancel();
  });
  for (const event of ['pointerup', 'pointercancel', 'pointerleave'])
    host.addEventListener(event, cancel);
  host.addEventListener('contextmenu', (e) => {
    if (e.target.closest('img') && (press || e.pointerType === 'touch')) e.preventDefault();
  });
}
enableImageActions($('feed'), (img) => all.find((m) => m.id === img.closest('.post')?.dataset.id));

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
  if (kind === 'image') enableImageActions($('view'), () => m);
  media.src = streamReady ? mediaPath('view', m.id) : objectUrl(await smallBlob(m));
  if (media.src.startsWith('blob:'))
    dialog.addEventListener('close', () => releaseUrl(media.src), { once: true });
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
      await sync();
      pop($('feed').querySelector('[data-id="' + m.id + '"] [data-action="star"] svg'));
      return;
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
  if (leaving) return;
  $('jobs').innerHTML = jobs
    .map(
      (j, i) =>
        '<div class="job">' +
        icon('file') +
        '<div class="cut">' +
        esc(j.file.name) +
        (j.stage === 'uploading' || j.progress
          ? '<progress max="100" value="' + (j.progress || 0) + '"></progress>'
          : '') +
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
  const box = await writeMessage(ring, m, { ...content, name: displayDevice(me.id).name });
  const since = lastRev;
  let ack;
  sending++;
  try {
    ack = await post('send', { id: m.id, v: m.v, size: m.size, box, since });
  } finally {
    sending--;
  }
  if (leaving) return;
  // The write succeeded. Later reconciliation errors must not restore this draft.
  const pending = outbox.get(m.id);
  if (pending) pending.pending = '已发送 · 正在同步';
  if (m.size && (tab || searching() || $('query').value)) switchTab(0);
  if (all.some((row) => row.id === m.id)) return;
  if (polling) notified = ack.r || true;
  else await safe(() => sync(false, since === lastRev && ack.r ? ack : undefined))();
  if (outbox.has(m.id) && !leaving) render();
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
  const resume = { id: j.id, box: await pack(me.key, obj, 'resume/' + j.id) };
  session.signal.throwIfAborted();
  await updateDevice(me, null, { resume });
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
  if (routes.snapshot().plan.active === 'blocked')
    throw Error('当前入口不符合线路限制，请切换网络或连接模式');
  const have = new Set((await post('start', meta)).parts);
  await routes.ready();
  const io = routes.connection();
  const key = await aes(j.raw);
  const n = Math.ceil(file.size / CHUNK);
  const started = performance.now();
  let sent = 0,
    reused = 0;
  const inflight = new Map();
  let persist = Promise.resolve();
  let width = io.plan.width;
  const controller = (j.controller = new AbortController());
  const signal = controller.signal;
  const progress = (total, transferred) => {
    if (leaving || j.stop) return;
    j.progress = Math.min(99, Math.floor((100 * total) / file.size));
    j.status = j.progress + '%' + rate(transferred, started);
    const row = $('jobs').children[jobs.indexOf(j)];
    if (!row) return;
    row.querySelector('progress').value = j.progress;
    row.querySelector('.state').textContent = j.status;
  };
  const report = () => {
    const current = sent + [...inflight.values()].reduce((sum, bytes) => sum + bytes, 0);
    progress(current + reused, current);
  };
  await uploadPool(
    n,
    () => Math.min(width, io.plan.width),
    controller,
    async (i) => {
      if (j.stop) throw Error('已暂停');
      const data = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
      const sum = b64(await digest(data));
      if (have.has(i)) {
        reused += data.byteLength;
        if (j.hashes[i] !== sum) throw Error('分块与原文件不一致，请移除后重新发送');
      } else {
        signal.throwIfAborted();
        j.hashes[i] = sum;
        // Persist each digest before submitting that part. Never race older snapshots.
        persist = persist.then(() => saveResume(j));
        await persist;
        signal.throwIfAborted();
        const cipher = await seal(key, data, partLabel(meta, i));
        for (let trial = 0; trial < 3; trial++) {
          if (j.stop) throw Error('已暂停');
          signal.throwIfAborted();
          try {
            await routedChunk(
              io,
              me.token,
              j.id,
              i,
              signal,
              (path, required) =>
                transferChunk(
                  path,
                  cipher,
                  signal,
                  (fraction) => {
                    inflight.set(i, fraction * data.byteLength);
                    report();
                  },
                  required,
                ),
              null,
              cipher,
            );
            inflight.delete(i);
            sent += data.byteLength;
            break;
          } catch (e) {
            inflight.delete(i);
            width = 1;
            if (signal.aborted || j.stop || trial === 2 || (e.status && e.status < 500)) throw e;
            j.status = '连接中断，正在重试';
            drawJobs();
            await new Promise((r) => setTimeout(r, 1000 * (trial + 1)));
          }
        }
      }
      report();
    },
  );
  if (j.stop) throw Error('已暂停');
  j.status = '正在发送';
  drawJobs();
  const name = file.name
    .replace(/[\u0000-\u001f\u007f\\/\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(0, 240);
  const mediaKind = attachmentKind(file);
  await deliver(meta, {
    file: {
      key: j.raw,
      name: name || 'file',
      type: previewType(file.type),
      ...(mediaKind !== 'file' ? { visual: true, mediaKind } : {}),
    },
  });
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
  if (text.trim() || jobs.some((j) => j.stage === 'ready')) sent($('send').querySelector('svg'));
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
    const row = rowFor(random(16), 0);
    outbox.set(row.id, { ...row, time: Date.now(), data: { text }, pending: '发送中…' });
    switchTab(0);
    try {
      await deliver(row, { text });
    } catch (e) {
      if (leaving || !outbox.delete(row.id)) return;
      render();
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
          new File([await i.getType(type)], '截图-' + Date.now() + '.' + type.split('/')[1], {
            type,
          }),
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
      await navigator.serviceWorker.register('/sw.js?v=6', {
        type: 'module',
        updateViaCache: 'none',
      });
      await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 2500))]);
      streamReady = !!navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js?v=6');
      navigator.serviceWorker.oncontrollerchange = () => {
        streamReady = !!navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js?v=6');
        if (ring) render(false);
      };
    } catch {}
  }
  const saved = await store('me');
  if (saved?.guard) return pinScreen(saved);
  const info = await api('info');
  me = saved;
  if (!info.ready) return setup();
  const waiting = await store('waiting');
  if (!me && waiting && !codeInLink) return waitApproval(waiting);
  if (!me) return join(false, codeInLink);
  return openSpace();
}
async function openSpace() {
  if (me.guard) armLock();
  $('gate').hidden = true;
  $('splash').hidden = false;
  await sync(true);
  if (!ring) return;
  $('splash').hidden = true;
  $('shell').hidden = false;
  switchTab(0);
  sizes();
  await resumeHint();
  sync.timer = setInterval(() => {
    if (ring && !document.hidden && (!live.active || Date.now() - lastCheck >= 20000))
      safe(() => sync())();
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
function startFailure(e) {
  show(
    head('暂时无法打开', esc(explain(e))) + '<button class="primary" id="reload">重新连接</button>',
  );
  click('reload', () => location.reload());
}
start().catch(startFailure);
