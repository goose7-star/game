// Vega v3 — verificarea versiunii „prima oră”. Input real (mouse/tastatură/clic pe butoane); __game doar pentru observare
// (+ înregistrator pasiv de evenimente peste drainEvents, care le returnează neschimbate) și scurtături debug (skipTo/god/clear/spawn)
// DOAR ca să ajungă într-o situație. Profilele de pornire (nivel, magii, măiestrie) se scriu pe disc în CDF_DATA_DIR înainte de pornire.
// Rulează: NODE_PATH=/opt/node-tools/node_modules node tests/e2e/vega-v3.cjs     (ONLY=timing,demo1,demo2,regr ; PORT=8791)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(__dirname, 'shots');
const PORT = Number(process.env.PORT || 8791);
const URL0 = `http://localhost:${PORT}/`;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const want = k => !ONLY.length || ONLY.includes(k);
const results = []; let failures = 0;
const check = (name, ok, detail = '') => { const l = `${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`; results.push(l); console.log(l); if (!ok) failures++; };
const note = s => { results.push('NOTA    ' + s); console.log('NOTA    ' + s); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const errs = [];
const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `vega-v3-${n}.png`) }).catch(() => {});
const track = (page, label) => {
  page.on('pageerror', e => errs.push(`[${label}] pageerror: ${e}`));
  page.on('console', m => { if (m.type() === 'error') errs.push(`[${label}] console.error: ${m.text()}`); });
  return page;
};

let server = null, serverLog = '', DATA = null;
async function startServer() {
  DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cdf-vega3-'));
  fs.mkdirSync(path.join(DATA, 'profiles'), { recursive: true });
  return DATA;
}
async function bootServer() {
  server = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server/index.ts'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CDF_DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', d => { serverLog += d; }); server.stderr.on('data', d => { serverLog += d; });
  for (let i = 0; i < 150 && !/localhost/.test(serverLog); i++) await sleep(100);
}

/** Profil v2 construit manual (formă identică cu newProfile) și scris în CDF_DATA_DIR/profiles. */
function writeProfile(charId, o = {}) {
  const base = {
    version: 2, charId, name: o.name || 'Test', level: 1, xp: 0, rebirths: 0, ascensionBossWins: 0, totalBossWins: 0,
    permanentRunes: [], inventory: [], equipped: {}, claimed: [], rebornRequests: [],
    botPrefs: { target: 'nearest', spell: 'both', rune: 'chain_bolt', mod: 'split_hook', novaReserve: true, storm: 'groups' }, fastXp: false, updatedAt: 1700000000000,
    bronze: 0, shopSeq: 0, unlockedSkills: ['bolt', 'seal'], skills: { q: 'bolt', e: 'seal' }, mastery: {}, evolutionsUnlocked: {}, evolutions: {},
    unlocks: { nova: false, crypt: false, veteran: {}, branch: {} }, dungeonVictories: {}, pursuit: null, choices: [],
    stats: { expeditions: 0, victories: 0, defeats: 0, kills: 0, timePlayed: 0, bestTime: {}, bronzeEarned: 0 },
  };
  const p = { ...base, ...o, charId };
  fs.writeFileSync(path.join(DATA, 'profiles', charId + '.json'), JSON.stringify(p, null, 1));
  return p;
}
const veteranBase = (extra = {}) => ({
  level: 10, totalBossWins: 1, ascensionBossWins: 1, unlockedSkills: ['bolt', 'seal', 'nova'], unlocks: { nova: true, crypt: true, veteran: { foundry: true }, branch: { foundry: true } },
  dungeonVictories: { foundry: { normal: 1 } }, stats: { expeditions: 1, victories: 1, defeats: 0, kills: 20, timePlayed: 600, bestTime: {}, bronzeEarned: 50 }, ...extra,
});

async function newPage(browser, charId, url = URL0, vp = { width: 1280, height: 720 }) {
  const ctx = await browser.newContext({ viewport: vp });
  if (charId) await ctx.addInitScript(id => { try { localStorage.setItem('cdf_charId', id); } catch {} }, charId);
  const page = track(await ctx.newPage(), charId || 'p');
  await page.goto(url);
  await waitFor(page, () => !!window.__game && !!window.__game.session && !!window.__game.profileService && !!window.__game.profileService.profile, null, 30000);
  return page;
}
async function solo(page, name = 'Vega') {
  await page.click('#b-start');
  await page.waitForSelector('#lb-name', { state: 'visible' });
  await page.fill('#lb-name', name);
  await page.click('#lb-solo');
  await waitFor(page, () => window.__game.started === true);
  await sleep(700);
}
const rec = page => page.evaluate(() => {
  const v = window.__game.world; if (v.__rec) return;
  v.__rec = []; const o = v.drainEvents.bind(v);
  v.drainEvents = () => { const e = o(); for (const x of e) v.__rec.push({ ...x, _t: Date.now() }); return e; };
});
const evs = (page, type, since = 0) => page.evaluate(([t, s]) => (window.__game.world.__rec || []).filter(e => e.type === t && e._t >= s).map(e => ({ ...e })), [type, since]);
const prof = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__game.profileService.profile)));
const me = page => page.evaluate(() => { const g = window.__game, p = g.world.players.find(q => q.isLocal); return JSON.parse(JSON.stringify({ id: p.id, mode: p.mode, skills: p.skills, unlocked: p.unlockedSkills, build: p.build, gear: p.loadout && p.loadout.gear, hp: p.hero.hp, pos: p.hero.pos, spear: p.spear })); });

async function walkTo(page, x, y, stop = 60) {
  let held = [];
  const set = async keys => { for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k); for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k); held = keys; };
  const probe = () => page.evaluate(([tx, ty]) => { const g = window.__game, h = g.world.hero.pos; return { d: Math.hypot(tx - h.x, ty - h.y), hc: g.toCanvas(h.x, h.y), tc: g.toCanvas(tx, ty) }; }, [x, y]);
  const dirKeys = s => { const dx = s.tc.x - s.hc.x, dy = s.tc.y - s.hc.y, keys = []; if (dx > 14) keys.push('d'); else if (dx < -14) keys.push('a'); if (dy > 9) keys.push('s'); else if (dy < -9) keys.push('w'); return keys; };
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { const s = await probe(); if (s.d < Math.max(170, stop + 60)) break; await set(dirKeys(s)); await sleep(50); }
  await set([]); await sleep(700);
  for (let i = 0; i < 30; i++) { const s = await probe(); if (s.d < stop) break; await set(dirKeys(s)); await sleep(110); await set([]); await sleep(450); }
  const d = (await probe()).d; await sleep(300); return d;
}
async function interactE(page, selector) {
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down('e'); await sleep(120); await page.keyboard.up('e');
    try { await page.waitForSelector(selector, { timeout: 2500 }); return true; } catch {}
  }
  return false;
}
const aimAt = async (page, x, y, settle = 700) => { for (let i = 0; i < 2; i++) { const c = await page.evaluate(a => window.__game.toCanvas(a.x, a.y), { x, y }); await page.mouse.move(c.x, c.y); await sleep(settle / 2); } };
const rclick = async (page, x, y) => { const c = await page.evaluate(a => window.__game.toCanvas(a.x, a.y), { x, y }); await page.mouse.click(c.x, c.y, { button: 'right' }); };
const hz = (page, kind) => page.evaluate(k => window.__game.world.hazards.filter(z => z.kind === k).map(z => JSON.parse(JSON.stringify(z))), kind);
const sp = page => page.evaluate(() => { const s = window.__game.world.spear, h = window.__game.world.hero; return { state: s.state, ignited: !!s.ignited, x: s.pos.x, y: s.pos.y, hx: h.pos.x, hy: h.pos.y }; });
const fmtMs = ms => `${Math.floor(ms / 60000)}m${String(Math.round(ms / 1000) % 60).padStart(2, '0')}s`;

module.exports = { };
const SECTIONS = {};

// ═════════════════════════ TIMPI (Auto-dungeon, fără debug) ═════════════════════════
SECTIONS.timing = async browser => {
  const charId = 'vega3-timing';
  const page = await newPage(browser, charId);
  await page.evaluate(() => { window.__fps = { n: 0, t0: performance.now() }; const f = () => { window.__fps.n++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  const fps = () => page.evaluate(() => { const f = window.__fps, now = performance.now(); const r = f.n / ((now - f.t0) / 1000); f.n = 0; f.t0 = now; return r; });
  const T = {};
  const tStart = Date.now();
  await page.click('#b-start'); await page.waitForSelector('#lb-name', { state: 'visible' }); await page.fill('#lb-name', 'Timp');
  await page.click('#lb-solo');
  await waitFor(page, () => window.__game.started === true);
  const t0 = Date.now(); T.start = t0;
  await sleep(500);
  const click = async () => { await page.click('.mbtn[data-m="auto_dungeon"]'); };
  const runAuto = async (label, maxMs) => {
    const log = []; const tA = Date.now(); let firstItem = null, choiceT = null, simStart = null, lastRoom = '', rooms = {}, outcome = 'timeout', fpsS = [];
    const w0 = await page.evaluate(() => window.__game.world.time);
    simStart = { w: w0, wall: Date.now() };
    await click();
    for (;;) {
      await sleep(2000);
      const s = await page.evaluate(() => { const g = window.__game, w = g.world, p = w.players.find(q => q.isLocal); return { phase: w.phase, over: w.over, time: w.time, room: document.getElementById('room-name')?.textContent, mode: p.mode, st: p.botStatus, hp: p.hero.hp, inv: g.profileService.profile.inventory.length, choice: !!document.querySelector('[data-choice]'), hubBtn: !!document.getElementById('b-hub'), title: document.querySelector('#screen h1,#screen h2')?.textContent || '' }; });
      fpsS.push(await fps());
      if (s.room && s.room !== lastRoom) { lastRoom = s.room; rooms[s.room] = Date.now() - tA; }
      if (s.inv > 0 && firstItem === null) firstItem = Date.now() - T.start;
      if (s.choice && choiceT === null) { choiceT = Date.now() - T.start; outcome = 'victory'; break; }
      if (s.over || s.hubBtn) { outcome = s.choice ? 'victory' : (/cădut|înfrânt|Căzut/i.test(s.title) ? 'defeat:' + s.title : 'over:' + s.title); if (!s.choice) break; }
      if (Date.now() - tA > maxMs) break;
      if (log.length % 15 === 0) log.push(`${fmtMs(Date.now() - tA)} ${s.room} mode=${s.mode} hp=${Math.round(s.hp)} ${s.st}`);
    }
    const w1 = await page.evaluate(() => window.__game.world.time);
    const wall = Date.now() - tA;
    const simDelta = w1 - simStart.w;
    return { label, outcome, wall, simDelta, ratio: simDelta / (wall / 1000), firstItem, choiceT, rooms, fps: fpsS.reduce((a, b) => a + b, 0) / fpsS.length, fpsMin: Math.min(...fpsS), log };
  };
  // Turnătoria
  let r1 = await runAuto('foundry', 18 * 60000);
  await shot(page, 'timing-foundry-end');
  note(`TIMP[browser] Turnătoria Auto-dungeon (personaj nou, nivel 1, fără echipament): rezultat=${r1.outcome}, ceas de perete ${fmtMs(r1.wall)}, timp simulat ${r1.simDelta.toFixed(0)} s (raport sim/perete ${r1.ratio.toFixed(2)}), FPS mediu ${r1.fps.toFixed(1)} (min ${r1.fpsMin.toFixed(1)}), camere la: ${Object.entries(r1.rooms).map(([k, v]) => k + '@' + fmtMs(v)).join(' ')}`);
  const pAfter = await prof(page);
  if (r1.outcome !== 'victory') {
    // al doilea și al treilea încercare (R = reia)
    for (let i = 2; i <= 3 && r1.outcome !== 'victory'; i++) {
      await page.click('#b-r').catch(() => {}); await sleep(1500);
      r1 = await runAuto('foundry#' + i, 18 * 60000);
      note(`TIMP[browser] Turnătoria încercarea ${i}: ${r1.outcome}, ${fmtMs(r1.wall)}, sim/perete ${r1.ratio.toFixed(2)}`);
    }
  }
  check('timp: Turnătoria terminată cu victorie de Auto-dungeon în browser, fără debug', r1.outcome === 'victory', `${r1.outcome} în ${fmtMs(r1.wall)}`);
  if (r1.outcome !== 'victory') return;
  const tFirstItem = r1.firstItem, tChoice = r1.choiceT;
  note(`TIMP[browser] de la „Joacă solo” până la prima piesă în inventar (profil): ${tFirstItem === null ? 'nu a apărut înainte de alegere' : fmtMs(tFirstItem)}; până la ecranul alegerii 1-din-2: ${fmtMs(tChoice)}`);
  const cards = await page.$$eval('[data-choice]', els => els.map(e => e.getAttribute('data-item')));
  await shot(page, 'timing-choice');
  await page.click('[data-choice]');
  await waitFor(page, () => window.__game.profileService.profile.choices.every(c => c.picked));
  const p1 = await prof(page);
  note(`TIMP profil după prima victorie: nivel ${p1.level} (xp ${p1.xp}), măiestrie ${JSON.stringify(p1.mastery)}, evoluții deblocate ${JSON.stringify(p1.evolutionsUnlocked)}, inventar ${p1.inventory.length} piese; piese alese: ${cards.join(' | ')}`);
  // Cripta
  await page.click('#b-hub'); await waitFor(page, () => window.__game.world.phase === 'hub'); await sleep(700);
  const d = await walkTo(page, 520, 260, 75);
  const okE = await interactE(page, '#wnd [data-dg="crypt"]');
  await page.click('#wnd [data-dg="crypt"]'); await sleep(200);
  await page.click('#wnd [data-a="go"]');
  await waitFor(page, () => window.__game.world.dungeon && window.__game.world.dungeon.id === 'crypt' && window.__game.world.phase !== 'hub');
  await sleep(1200);
  let r2 = await runAuto('crypt', 20 * 60000);
  await shot(page, 'timing-crypt-end');
  note(`TIMP[browser] Cripta Auto-dungeon (nivel ${p1.level}, o piesă aleasă): rezultat=${r2.outcome}, ceas de perete ${fmtMs(r2.wall)}, timp simulat ${r2.simDelta.toFixed(0)} s (sim/perete ${r2.ratio.toFixed(2)}), FPS mediu ${r2.fps.toFixed(1)} (min ${r2.fpsMin.toFixed(1)}), camere la: ${Object.entries(r2.rooms).map(([k, v]) => k + '@' + fmtMs(v)).join(' ')}`);
  check('timp: Cripta terminată cu victorie de Auto-dungeon în browser, fără debug', r2.outcome === 'victory', `${r2.outcome} în ${fmtMs(r2.wall)}`);
  if (r2.outcome === 'victory') { await page.click('[data-choice]').catch(() => {}); await sleep(500); }
  const p2 = await prof(page);
  note(`TIMP profil după Criptă: nivel ${p2.level}, măiestrie ${JSON.stringify(p2.mastery)}, magii ${p2.unlockedSkills}, evoluții deblocate ${JSON.stringify(p2.evolutionsUnlocked)}, inventar ${p2.inventory.length}. Praguri evoluție ${150}/${400} (măsurat din profil); estimare: măiestrie/expediție ${JSON.stringify(Object.fromEntries(Object.keys(p2.mastery).map(k => [k, ((p2.mastery[k] - (p1.mastery[k] || 0)))])))} (Cripta) → expediții până la prima evoluție = prag/câștig (ESTIMARE)`);
};

// ==MAIN==
(async () => {
  await startServer();
  const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/profile/fixtures/v1-profile.json'), 'utf8'));
  SECTIONS.__fix = FIX;
  await bootServer();
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    for (const k of Object.keys(SECTIONS)) {
      if (k.startsWith('__') || !want(k)) continue;
      console.log(`\n=== ${k} ===`);
      try { await SECTIONS[k](browser); } catch (e) { check(`${k}: secțiunea a rulat fără excepție`, false, String(e).split('\n')[0]); }
    }
    const uniq = [...new Set(errs)];
    check('erori JS (pageerror + console.error) pe toată rularea', uniq.length === 0, uniq.slice(0, 4).join(' || '));
  } finally {
    await browser.close(); if (server) server.kill();
    if (!process.env.KEEP) fs.rmSync(DATA, { recursive: true, force: true });
  }
  console.log('\n' + results.join('\n'));
  console.log(failures ? `\nVega v3: ${failures} verificări picate.` : '\nVega v3: toate verificările au trecut.');
  process.exit(failures ? 1 : 0);
})();
