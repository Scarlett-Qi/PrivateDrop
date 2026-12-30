import { api } from './core.js';

export const labels = {
  origin: '主站',
  lan: '局域网',
  tunnel: 'Tunnel',
  ipv6: 'IPv6 直连',
  blocked: '等待线路',
};
export const modes = {
  auto: ['智能选择', '局域网优先，外网尝试 IPv6，失败后回到主站。'],
  prefer: ['优先 IPv6', '即使在家也先尝试 IPv6，失败后回到主站。'],
  origin: ['只用主站', '沿用当前网址，不使用单独的 IPv6 入口。'],
  lan: ['仅局域网', '主站经内网入口连接时才允许传输附件。'],
  tunnel: ['仅 Tunnel', '主站经 Tunnel 连接时才允许传输附件。'],
};
export function planFor(mode, primary, direct) {
  const required = ['lan', 'tunnel'].includes(mode) ? mode : '';
  const useDirect = mode === 'prefer' || (mode === 'auto' && primary !== 'lan');
  const target = useDirect ? direct : '';
  const active = required && required !== primary ? 'blocked' : target ? 'ipv6' : primary;
  return { active, required, direct: target };
}

const preference = 'privatedrop.route';
export function network(getToken, render) {
  let mode = 'auto';
  try {
    const saved = localStorage.getItem(preference);
    if (Object.hasOwn(modes, saved)) mode = saved;
  } catch {}
  let config,
    primaryMs,
    directMs,
    checking = false,
    generation = 0,
    checkedAt = 0;
  let failed = false,
    pending;
  function snapshot() {
    const primary = config?.primary || 'origin';
    const plan = planFor(mode, primary, directMs != null ? config.direct : '');
    return {
      mode,
      plan,
      primary,
      primaryMs,
      directMs,
      enabled: !!config?.direct,
      checking,
      failed,
    };
  }
  const update = () => render(snapshot());
  function adopt(next) {
    const changed =
      !config ||
      next.instance !== config.instance ||
      next.primary !== config.primary ||
      next.direct !== config.direct;
    if (!changed) return false;
    generation++;
    checking = false;
    config = next;
    primaryMs = directMs = undefined;
    checkedAt = 0;
    failed = false;
    update();
    return true;
  }
  async function check(manual = false) {
    if (!getToken() || !config) return;
    const id = ++generation;
    checking = true;
    checkedAt = Date.now();
    update();
    const start = performance.now();
    const next = await api('route', { token: getToken(), signal: AbortSignal.timeout(4000) }).catch(
      () => null,
    );
    if (id !== generation || !getToken()) return;
    primaryMs = next ? Math.max(1, Math.round(performance.now() - start)) : null;
    if (next) {
      if (
        next.primary !== config.primary ||
        next.instance !== config.instance ||
        next.direct !== config.direct
      ) {
        directMs = undefined;
        config = next;
        update();
      }
    }
    const target = config.direct;
    let latency;
    if (target && (manual || mode === 'prefer' || (mode === 'auto' && config.primary !== 'lan'))) {
      const t = performance.now();
      try {
        const res = await fetch(target + '/probe', {
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(2600),
        });
        if (!res.ok || (await res.json()).instance !== config.instance) throw Error();
        latency = Math.max(1, Math.round(performance.now() - t));
      } catch {
        latency = null;
      }
    }
    if (id !== generation || !getToken()) return;
    directMs = latency;
    failed = latency === null;
    checking = false;
    update();
  }
  function refresh(manual = false) {
    pending = check(manual);
    return pending;
  }
  function observe(next) {
    if (!next) return;
    if (
      adopt(next) ||
      (!checking &&
        Date.now() - checkedAt > 60000 &&
        next.direct &&
        (mode === 'prefer' || (mode === 'auto' && next.primary !== 'lan')))
    )
      refresh();
  }
  function fallback(target) {
    if (!target || target !== config?.direct) return;
    generation++;
    checkedAt = Date.now();
    checking = false;
    directMs = null;
    failed = true;
    update();
  }
  function choose(value) {
    if (!Object.hasOwn(modes, value)) return;
    mode = value;
    try {
      localStorage.setItem(preference, value);
    } catch {}
    update();
    refresh();
  }
  function changed() {
    if (!getToken() || !config) return;
    directMs = undefined;
    update();
    refresh();
  }
  window.addEventListener('online', changed);
  navigator.connection?.addEventListener('change', changed);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - checkedAt > 15000) changed();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === preference && mode !== e.newValue && Object.hasOwn(modes, e.newValue)) {
      mode = e.newValue;
      changed();
    }
  });
  return {
    observe,
    snapshot,
    refresh,
    choose,
    fallback,
    async ready() {
      if (
        checking &&
        directMs === undefined &&
        config?.direct &&
        (mode === 'prefer' || (mode === 'auto' && config.primary !== 'lan'))
      )
        await pending;
    },
    connection() {
      return {
        get plan() {
          return snapshot().plan;
        },
        fallback,
      };
    },
  };
}
