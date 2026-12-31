// Same-origin revision notifications only. Authentication and data stay on the HTTP API.
import { WebSocketServer, WebSocket } from 'ws';
import { randomBytes } from 'node:crypto';

export function notifications(origin, revision, authorized) {
  const hub = new WebSocketServer({ noServer: true, maxPayload: 128, perMessageDeflate: false });
  const tickets = new Map();
  function issue(device) {
    const now = Date.now();
    for (const [key, value] of tickets) if (value.until <= now) tickets.delete(key);
    if (tickets.size >= 256) tickets.delete(tickets.keys().next().value);
    const key = randomBytes(32).toString('base64url');
    tickets.set(key, { device, until: now + 15000 });
    return key;
  }
  function matches(req) {
    try {
      const from = new URL(req.headers.origin);
      if (origin) return from.origin === origin;
      return (
        from.host === req.headers.host &&
        (from.protocol === 'https:' ||
          (from.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(from.hostname)))
      );
    } catch {
      return false;
    }
  }
  function notify(ws) {
    if (!ws.device || ws.readyState !== WebSocket.OPEN) return;
    if (!authorized(ws.device)) return ws.close(4001);
    if (ws.bufferedAmount > 4096) return ws.terminate();
    ws.send(revision());
  }
  function upgrade(req, socket, head) {
    if (req.url !== '/api/live' || !matches(req) || hub.clients.size >= 128)
      return socket.destroy();
    hub.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      ws.alive = true;
      ws.on('pong', () => {
        ws.alive = true;
      });
      const timeout = setTimeout(() => ws.terminate(), 5000);
      ws.on('close', () => clearTimeout(timeout));
      ws.on('message', (data, binary) => {
        if (ws.device || binary) return ws.terminate();
        const key = data.toString();
        const ticket = tickets.get(key);
        tickets.delete(key);
        if (!ticket || ticket.until <= Date.now()) return ws.terminate();
        clearTimeout(timeout);
        ws.device = ticket.device;
        notify(ws); // Covers changes between the state snapshot and the handshake.
      });
    });
  }
  const heartbeat = setInterval(() => {
    for (const ws of hub.clients) {
      if (!ws.alive) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 20000);
  heartbeat.unref();
  return {
    issue,
    upgrade,
    broadcast() {
      for (const ws of hub.clients) notify(ws);
    },
    close() {
      clearInterval(heartbeat);
      for (const ws of hub.clients) ws.terminate();
      hub.close();
    },
  };
}
