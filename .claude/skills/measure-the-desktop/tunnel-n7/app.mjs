// N7: desktop's Tunnel (src/main/tunnel.ts at 4edbf91, or the drained copy) dialling the stand-in service.
// node app.mjs <tunnel.ts|tunnel-drain.ts>
const file = process.argv[2] ?? 'tunnel.ts';
const { Tunnel } = await import(`./app/${file}`);
const t = new Tunnel((s) => console.error('tunnel', s.kind));
t.start({ service: `http://127.0.0.1:${process.env.SVC ?? 8982}`, key: 'k', boardId: 'b1', sharing: true, board: { port: Number(process.env.BOARD ?? 8979), key: 'k', secret: 'a'.repeat(64) } });
setTimeout(() => { t.stop(); process.exit(0); }, Number(process.env.LIFE_MS ?? 300000));
