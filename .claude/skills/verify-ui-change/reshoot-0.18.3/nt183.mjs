import { open } from '../drive.mjs';
const OUT = process.argv[2];
const p = await open({ base: 'http://localhost:8916', view: 'floor', floor: 'trailtracker-mobile' });
const pause = (ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await p.resize(1400, 1200, { dpr: 2 });
await pause(1500);
await p.evalJs(`window.teamWizard(), 1`);
await pause(1500);
console.log(await p.evalJs(`(() => { const d = [...document.querySelectorAll('dialog[open], .modal, #dlg, [role="dialog"]')].filter(e => e.getBoundingClientRect().width > 0); return JSON.stringify(d.map(e => e.tagName + '#' + e.id + '.' + [...e.classList].join('.') + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height) + ' :: ' + e.textContent.replace(/\\s+/g, ' ').slice(0, 300))); })()`));
const hit = await p.evalJs(`(() => { const els = [...document.querySelectorAll('button, label, [role="radio"], li, .card, [data-template]')].filter(e => /^\\s*Software Development/.test(e.textContent) && e.getBoundingClientRect().width > 0); const e = els.sort((a, b) => a.textContent.length - b.textContent.length)[0]; if (!e) return 'none'; e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return e.tagName + '.' + [...e.classList].join('.'); })()`);
console.log('clicked', hit);
await pause(1200);
console.log('back', await p.evalJs(`(() => { const b = [...document.querySelectorAll('#dlg button')].find(b => b.textContent.trim() === 'Back'); b?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return !!b; })()`));
await pause(1000);
for (let w = 640; w >= 560; w -= 1) { await p.resize(w, 1200, { dpr: 2 }); await pause(120); const dw = Number(await p.evalJs(`document.querySelector('#dlg').getBoundingClientRect().width`)); if (dw <= 560) { console.log('vw', w, 'dw', dw); break; } }
console.log(await p.evalJs(`JSON.stringify([...document.querySelectorAll('#dlg .tw-card')].map(c => c.className + ' ' + c.getAttribute('aria-pressed') + ' ' + c.textContent.slice(0, 20)))`));
console.log(await p.evalJs(`(() => { const d = [...document.querySelectorAll('dialog[open], #dlg, [role="dialog"]')].filter(e => e.getBoundingClientRect().width > 0)[0]; return d ? d.textContent.replace(/\\s+/g, ' ').slice(0, 400) : 'no dlg'; })()`));
for (let i = 0; i < 12; i++) { if (await p.evalJs(`/^\\s*Software Development/.test(document.activeElement?.textContent ?? '') && document.activeElement.classList.contains('tw-card')`)) break; await p.key('Tab'); await pause(150); }
console.log('focus', await p.evalJs(`document.activeElement.className + ' ' + document.activeElement.matches(':focus-visible')`));
await pause(400);
const sel = await p.evalJs(`(() => { const d = [...document.querySelectorAll('dialog[open], #dlg, [role="dialog"]')].filter(e => e.getBoundingClientRect().width > 0)[0]; if (!d.id) d.id = 'nt-shot'; return '#' + d.id; })()`);
await p.shot(`${OUT}/new-team.png`, sel, { pad: 0, scale: 1 });
await p.close(); process.exit(0);
