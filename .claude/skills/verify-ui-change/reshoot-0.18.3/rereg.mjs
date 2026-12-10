import { execFileSync } from 'node:child_process';
const db = process.argv[2];
const rows = execFileSync('sqlite3', ['-json', db, "select channel, agent, cwd, window_id as window, scope, sdk_session_id as session_id from hosted_desks where host_id='h1' and state != 'offline'"], { encoding: 'utf8' });
const desks = JSON.parse(rows).map((d) => ({ ...d, window: d.window || undefined }));
const H = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const folders = [
  ['bookinator/bookinator-plugin', 31, 'bookinator-wp', 'wp-developer'], ['bookinator/bookinator-pm', 31.1, 'bookinator-wp', 'project-manager'],
  ['bookinator/bookinator-qa', 31.2, 'bookinator-wp', 'qa-engineer'], ['fieldnotes', 31.3], ['ledgerino/ledgerino-app', 31.4, 'ledgerino-desktop', 'desktop-dev'],
  ['trailtracker/trailtracker-pm', 40, 'trailtracker-mobile', 'project-manager'], ['trailtracker/trailtracker-app', 40.1, 'trailtracker-mobile', 'app-developer'],
].map(([p, h, channel, agent]) => ({ path: `/Users/sam/dev/${p}`, name: p.split('/').pop(), git: true, trusted: true, last_active: H(h), ...(channel ? { bound: { channel, agent, scope: 'project' } } : {}) }));
const r = await fetch('http://localhost:8916/api/host/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'h1', name: 'studio-mac', protocol: 2, tmux: 'orch', seats: true, uploads: true, turns: true, dialog: true, signin: true, signed_out: process.env.SO === '1', roots: ['/Users/sam/dev'], home: '/Users/sam', folders, desks }) });
console.log(r.status, (await r.text()).slice(0, 200), desks.length);
