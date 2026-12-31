import { windowSize } from './parallel.js';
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
  const samples = { primary: [], direct: [] };
  function reset() {
    samples.primary.length = samples.direct.length = 0;
  }
  function record(list, ms) {
    if (ms == null) {
      list.length = 0;
      return ms;
    }
    list.push(ms);
    if (list.length > 3) list.shift();
    return Math.max(1, Math.round(list.reduce((sum, n) => sum + n, 0) / list.length));
  }
  function snapshot() {
    const primary = config?.primary || 'origin';
    const plan = planFor(mode, primary, directMs != null ? config.direct : '');
    plan.width = windowSize(
      plan.direct ? directMs : primaryMs,
      navigator.connection,
      navigator.deviceMemory,
    );
    return {
      primaryCount: samples.primary.length,
      directCount: samples.direct.length,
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
    reset();
    primaryMs = directMs = undefined;
    checkedAt = 0;
    failed = false;
    update();
    return true;
  }
  async function probe(target, instance) {
    const start = performance.now();
    try {
      const res = await fetch(target + '/probe', {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(2600),
      });
      if (!res.ok || (await res.json()).instance !== instance) throw Error();
      return performance.now() - start;
    } catch {
      return null;
    }
  }
  async function check(manual, repeat, release) {
    const id = ++generation;
    checking = true;
    checkedAt = Date.now();
    if (repeat) reset();
    update();
    for (let i = 0; i < (repeat ? 3 : 1); i++) {
      const target = config.direct;
      const testDirect =
        target &&
        (manual || mode === 'prefer' || (mode === 'auto' && config.primary !== 'lan')) &&
        (!i || !failed);
      const start = performance.now();
      const [main, latency] = await Promise.all([
        api('route', { token: getToken(), signal: AbortSignal.timeout(4000) }).then(
          (next) => ({ next, ms: performance.now() - start }),
          () => null,
        ),
        testDirect ? probe(target, config.instance) : undefined,
      ]);
      if (id !== generation || !getToken()) return;
      if (main && adopt(main.next)) {
        refresh();
        return;
      }
      primaryMs = record(samples.primary, main?.ms ?? null);
      if (testDirect || !i) {
        directMs = record(samples.direct, latency);
        failed = latency === null;
      }
      release(); // Transfers only wait for the first routing decision.
      update();
      if (!main) break;
    }
    checking = false;
    update();
  }
  function refresh(manual = false, repeat = manual) {
    if (!getToken() || !config) return;
    let release;
    pending = new Promise((done) => {
      release = done;
    });
    return check(manual, repeat, release).finally(release);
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
    samples.direct.length = 0;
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
    reset();
    primaryMs = directMs = undefined;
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
