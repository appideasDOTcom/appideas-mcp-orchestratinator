// N7: a TCP hop that limits the owner's upload (app -> service) to RATE bytes/s, as an owner's line would.
import net from 'node:net';
const PORT = Number(process.env.PORT ?? 8982), TO = Number(process.env.TO ?? 8981), RATE = Number(process.env.RATE ?? 1048576);
net.createServer((app) => {
  const svc = net.connect(TO, '127.0.0.1');
  app.setNoDelay(true); svc.setNoDelay(true);
  svc.pipe(app);
  // A token bucket in 10 ms steps, the app's socket paused while it is empty.
  let tokens = 0, queue = [];
  const step = RATE / 100;
  const tick = setInterval(() => {
    tokens = Math.min(tokens + step, step * 2);
    while (queue.length && tokens > 0) {
      const c = queue[0];
      const n = Math.min(c.length, Math.floor(tokens));
      if (n <= 0) break;
      svc.write(c.subarray(0, n));
      tokens -= n;
      if (n === c.length) queue.shift(); else queue[0] = c.subarray(n);
    }
    if (queue.length < 4) app.resume();
  }, 10);
  app.on('data', (c) => { queue.push(c); if (queue.length >= 4) app.pause(); });
  const end = () => { clearInterval(tick); app.destroy(); svc.destroy(); };
  app.on('close', end); svc.on('close', end); app.on('error', end); svc.on('error', end);
}).listen(PORT, '127.0.0.1', () => console.error('throttle ready', PORT, RATE));
