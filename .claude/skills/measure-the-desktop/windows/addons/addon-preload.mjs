// host-preload.mjs, and then the add-on suites' own HOME as USERPROFILE.
// host-preload takes HOME only when it names "host-fixture"; test:addon-both's
// fixture is data/addon-both-<pid>, so its hosts would read WIN_SUITE_HOME's
// ~/.claude.json and not the one the suite wrote. Either is safe; this is right.
// core-windows, 0.20 add-ons round.
const kit = process.env.WIN_KIT;
if (!kit) throw new Error('WIN_KIT is not set: start this through run-host-suite.mjs');
await import(new URL(`file:///${kit.replace(/\\/g, '/')}/host-preload.mjs`).href);
if (/[\\/]addon-both-\d+[\\/]home$/.test(process.env.HOME ?? '')) process.env.USERPROFILE = process.env.HOME;
