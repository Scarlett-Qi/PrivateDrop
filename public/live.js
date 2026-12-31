// HTTP remains authoritative. Reconcile after connecting, on socket loss and
// periodically even on a quiet connection (e.g. a proxy silently drops it).
export function watchChanges(wake, update) {
  let socket,
    timeout,
    retryAt = 0,
    ready = false;
  function stop() {
    const current = socket;
    socket = undefined;
    clearTimeout(timeout);
    ready = false;
    current?.close();
    update();
  }
  function connect(ticket) {
    if (!ticket || socket || document.hidden) return;
    retryAt = Date.now() + 30000;
    const url = new URL('/api/live', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try {
      socket = ws = new WebSocket(url);
    } catch {
      return;
    }
    timeout = setTimeout(stop, 8000);
    ws.onopen = () => {
      if (socket === ws) ws.send(ticket);
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws || !/^[\w-]{43}$/.test(data)) return;
      clearTimeout(timeout);
      if (!ready) {
        ready = true;
        update();
      }
      wake(data);
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      const reconcile = ready;
      retryAt = Date.now() + (ready ? 3000 : 30000);
      stop();
      if (reconcile) wake();
    };
  }
  window.addEventListener('pagehide', stop);
  return {
    stop,
    connect,
    get active() {
      return ready;
    },
    get needed() {
      return !document.hidden && !socket && Date.now() >= retryAt;
    },
  };
}
