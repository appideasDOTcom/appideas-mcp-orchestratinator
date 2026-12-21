// N7: a TCP hop that limits the owner's upload (app -> service) to RATE bytes/s, as an owner's line would.
import net from 'node:net';
const PORT = Number(process.env.PORT ?? 8982), TO = Number(process.env.TO ?? 8981), RATE = Number(process.env.RATE ?? 1048576), HALF = Number(process.env.RTT ?? 0) / 2;
// S1: each direction held RTT/2 ms, order kept, so a stream's speed shows window / RTT.
const late = (to) => { const q = []; let t = null; const pump = () => { t = null; const now = Date.now(); while (q.length && q[0][0] <= now) to.write(q.shift()[1]); if (q.length) t = setTimeout(pump, Math.max(1, q[0][0] - now)); }; return (c) => { if (!HALF) return to.write(c); q.push([Date.now() + HALF, c]); if (!t) t = setTimeout(pump, HALF); }; };
net.createServer((app) => {
  const svc = net.connect(TO, '127.0.0.1');
  app.setNoDelay(true); svc.setNoDelay(true);
  const toApp = late(app), toSvc = late(svc);
  svc.on('data', toApp);
  // A token bucket in 10 ms steps, the app's socket paused while it is empty.
  let tokens = 0, queue = [];
  const step = RATE / 100;
  const tick = setInterval(() => {
    tokens = Math.min(tokens + step, step * 2);
    while (queue.length && tokens > 0) {
      const c = queue[0];
      const n = Math.min(c.length, Math.floor(tokens));
      if (n <= 0) break;
      toSvc(c.subarray(0, n));
      tokens -= n;
      if (n === c.length) queue.shift(); else queue[0] = c.subarray(n);
    }
    if (queue.length < 4) app.resume();
  }, 10);
  app.on('data', (c) => { queue.push(c); if (queue.length >= 4) app.pause(); });
  const end = () => { clearInterval(tick); app.destroy(); svc.destroy(); };
  app.on('close', end); svc.on('close', end); app.on('error', end); svc.on('error', end);
}).listen(PORT, '127.0.0.1', () => console.error('throttle ready', PORT, RATE));
