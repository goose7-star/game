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
const errs = []; let lastPage = null;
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
  lastPage = page;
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
      if (s.over || s.hubBtn) { outcome = (s.choice || /Victorie/i.test(s.title)) ? 'victory' : 'defeat/over:' + s.title; if (choiceT === null && outcome === 'victory') choiceT = Date.now() - T.start; break; }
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
  if (r2.outcome === 'victory') { await page.click('[data-choice]', { timeout: 3000 }).catch(() => {}); await sleep(500); }
  const p2 = await prof(page);
  note(`TIMP profil după Criptă: nivel ${p2.level}, măiestrie ${JSON.stringify(p2.mastery)}, magii ${p2.unlockedSkills}, evoluții deblocate ${JSON.stringify(p2.evolutionsUnlocked)}, inventar ${p2.inventory.length}. Praguri evoluție ${150}/${400} (măsurat din profil); estimare: măiestrie/expediție ${JSON.stringify(Object.fromEntries(Object.keys(p2.mastery).map(k => [k, ((p2.mastery[k] - (p1.mastery[k] || 0)))])))} (Cripta) → expediții până la prima evoluție = prag/câștig (ESTIMARE)`);
};


// ═════════════════════════ DEMONSTRAȚIA 1 ═════════════════════════
SECTIONS.demo1 = async browser => {
  const page = await newPage(browser, null);
  await solo(page, 'Demonstrant');
  check('d1: personaj nou intră direct în Turnătorie', await page.evaluate(() => window.__game.world.phase !== 'hub'));
  await rec(page);
  await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
  await waitFor(page, () => window.__game.world.phase === 'victory');
  await page.waitForSelector('[data-choice]', { timeout: 15000 });
  await shot(page, 'd1-1-prada');
  const cards = await page.$$eval('[data-choice]', els => els.map(e => e.getAttribute('data-item')));
  check('d1: Turnătorul învins → pradă cu 2 piese, una e Inelul de jar', cards.length === 2 && cards.some(c => /ember_ring/.test(c)), cards.join(' | '));
  await page.click('[data-choice][data-item*="ember_ring"]');
  await waitFor(page, () => window.__game.profileService.profile.inventory.some(i => i.base === 'ember_ring'));
  await sleep(500);
  await page.click('#b-hub');
  await waitFor(page, () => window.__game.world.phase === 'hub'); await sleep(900);
  await rec(page);
  const hubPos = await page.evaluate(() => window.__game.world.hero.pos);
  check('d1: „Întoarce-te în piață” → fizic în piață (faza hub, aproape de punctul de apariție 150,170)', Math.hypot(hubPos.x - 150, hubPos.y - 170) < 120, `poziție ${Math.round(hubPos.x)},${Math.round(hubPos.y)}`);
  await shot(page, 'd1-2-piata');
  // fierar
  const d1 = await walkTo(page, -400, 40, 70);
  const okS = await interactE(page, '#wnd [data-a="close"]');
  check('d1: WASD la fierar + E deschide Fierăria', okS && d1 < 95, `distanță ${d1.toFixed(0)}`);
  const ringId = await page.evaluate(() => window.__game.profileService.profile.inventory.find(i => i.base === 'ember_ring').id);
  await page.click(`#wnd [data-inv="${ringId}"]`);
  await page.waitForSelector('#wnd [data-a="equip"]');
  const cmp = await page.evaluate(() => { const s = [...document.querySelectorAll('#wnd .sec')].find(x => /Din rucsac/.test(x.textContent)); return s ? s.innerText.replace(/\s+/g, ' ').slice(0, 300) : ''; });
  await shot(page, 'd1-3-compara-inel');
  check('d1: compararea inelului e afișată (efect Suliță aprinsă / diferențe)', /aprins|Ring|Inel|Daune|efect/i.test(cmp) && cmp.length > 20, cmp);
  await page.click('#wnd [data-a="equip"]');
  await waitFor(page, id => window.__game.profileService.profile.equipped.ring === id, ringId);
  await sleep(400);
  const m1 = await me(page);
  check('d1: inelul echipat, ember_return activ în partidă', (m1.gear.effects || []).includes('ember_return'), JSON.stringify(m1.gear.effects));
  await page.keyboard.press('Escape'); await sleep(300);
  // atelier
  const d2 = await walkTo(page, 40, -330, 70);
  const okR = await interactE(page, '#wnd [data-skill="nova"]');
  await page.click('#wnd [data-skill="nova"]'); await sleep(200);
  await page.click('#wnd [data-a="slot"][data-slot="q"][data-skill="nova"]');
  await waitFor(page, () => window.__game.profileService.profile.skills.q === 'nova');
  await sleep(500);
  await shot(page, 'd1-4-atelier-nova');
  const m2 = await me(page);
  check('d1: WASD la atelier + E, Nova pe Q (salvată și live)', okR && d2 < 95 && m2.skills.q === 'nova' && m2.skills.e === 'seal', JSON.stringify(m2.skills));
  await page.click('#wnd [data-a="yard"]'); await sleep(500);
  // curte: sigiliu + suliță
  await walkTo(page, 600, -130, 35);
  const geo = await page.evaluate(() => { const w = window.__game.world, h = w.hero.pos; const ts = w.enemies.filter(e => e.alive && e.maxHp >= 99999).map(e => ({ id: e.id, x: e.pos.x, y: e.pos.y })); return { h: { x: h.x, y: h.y }, ts }; });
  note(`d1: curtea — erou ${Math.round(geo.h.x)},${Math.round(geo.h.y)}, ținte ${geo.ts.map(t => `${Math.round(t.x)},${Math.round(t.y)}`).join(' ')}`);
  let ign = { spearIgnite: 0, ignitedFlag: false, hpDrop: 0, seal: false, ev: 0 };
  if (geo.ts.length) {
    const T = geo.ts.sort((a, b) => Math.hypot(a.x - geo.h.x, a.y - geo.h.y) - Math.hypot(b.x - geo.h.x, b.y - geo.h.y))[0];
    const dH = Math.hypot(T.x - geo.h.x, T.y - geo.h.y), u = { x: (T.x - geo.h.x) / dH, y: (T.y - geo.h.y) / dH };
    const S = { x: T.x + u.x * 90, y: T.y + u.y * 90 }, P = { x: S.x + u.x * 110, y: S.y + u.y * 110 };
    note(`d1: țintă ${T.id} la distanță ${dH.toFixed(0)}; sigiliu planificat la ${S.x.toFixed(0)},${S.y.toFixed(0)}; suliță spre ${P.x.toFixed(0)},${P.y.toFixed(0)}`);
    const t0 = Date.now();
    const hp0 = await page.evaluate(id => { const e = window.__game.world.enemyById(id); return e && e.hp; }, T.id);
    // E = Sigiliu (E pe sloturi: q=nova, e=seal)
    await aimAt(page, S.x, S.y, 500);
    await page.keyboard.press('e'); await sleep(300);
    const seals = await hz(page, 'seal');
    ign.seal = seals.length > 0;
    await aimAt(page, P.x, P.y, 350);
    await page.mouse.click(...Object.values(await page.evaluate(a => window.__game.toCanvas(a.x, a.y), P)), { button: 'right' });
    await waitFor(page, () => window.__game.world.spear.state === 'embedded', null, 5000).catch(() => {});
    const sThrow = await sp(page);
    await shot(page, 'd1-5-sigiliu-sulita-aruncata');
    const hp1 = await page.evaluate(id => { const e = window.__game.world.enemyById(id); return e && e.hp; }, T.id);
    // recheamă PRIN sigiliu (hero stă pe loc → traseul trece prin S și T)
    const tr = [];
    await rclick(page, P.x, P.y);
    for (let i = 0; i < 40; i++) {
      const s = await sp(page); const hpn = await page.evaluate(id => { const e = window.__game.world.enemyById(id); return e && e.hp; }, T.id);
      tr.push(`${s.state}${s.ignited ? '*' : ''}:${hpn}`);
      if (s.ignited) { ign.ignitedFlag = true; if (!ign._shot) { ign._shot = 1; shot(page, 'd1-6-sulita-aprinsa'); } }
      if (s.state === 'held') break; await sleep(40);
    }
    await sleep(600);
    const hp2 = await page.evaluate(id => { const e = window.__game.world.enemyById(id); return e ? e.hp : 'mort'; }, T.id);
    const m3 = await me(page);
    ign.spearIgnite = m3.build.spearIgnite || 0;
    ign.ev = (await evs(page, 'spearIgnite', t0)).length;
    ign.hits = (await page.evaluate(s => window.__game.world.__rec.filter(e => e.type === 'hit' && e._t >= s).map(e => e.source + ':' + e.amount), t0));
    ign.hpDrop = hp0 - (typeof hp2 === 'number' ? hp2 : 0);
    check('d1: sigiliul pus pe E (seal vizibil în hazards)', ign.seal, `seals=${seals.length}, sulița înfiptă: ${sThrow.state} la ${sThrow.x.toFixed(0)},${sThrow.y.toFixed(0)}; hp țintă după aruncare ${hp0}→${hp1} (aruncarea poate face ~10)`);
    check('d1: sulița chemată prin sigiliu se aprinde (eveniment spearIgnite + p.build.spearIgnite≥1 + spear.ignited)', ign.ev >= 1 && ign.spearIgnite >= 1, `evenimente=${ign.ev}, build.spearIgnite=${ign.spearIgnite}, flag ignited văzut=${ign.ignitedFlag}; hp ținta ${hp0}→${hp1}→${hp2}; lovituri pe țintă (sursă:daune): ${(ign.hits || []).join(' ')}; traseu: ${tr.slice(0, 14).join(' ')}`);
  } else check('d1: ținte în curte', false, 'nicio țintă cu ai.target');
  await shot(page, 'd1-7-dupa-retur');
  // poarta (cu punct intermediar: din curte direct spre poartă eroul se oprește lângă un obstacol)
  await walkTo(page, 380, 40, 90);
  const d3 = await walkTo(page, 520, 260, 75);
  const okG = await interactE(page, '#wnd [data-dg="crypt"]');
  await page.click('#wnd [data-dg="crypt"]'); await sleep(300);
  await shot(page, 'd1-8-poarta');
  check('d1: la poartă E → Cripta deblocată', okG && d3 < 120 && !(await page.getAttribute('#wnd [data-dg="crypt"]', 'disabled')));
  await page.click('#wnd [data-a="go"]');
  await waitFor(page, () => window.__game.world.dungeon && window.__game.world.dungeon.id === 'crypt' && window.__game.world.phase !== 'hub');
  await sleep(1200); await shot(page, 'd1-9-cripta-camera-1');
  check('d1: expediția pornește în Cripta, camera 1', await page.evaluate(() => window.__game.world.dungeon.roomIndex === 0), await page.evaluate(() => window.__game.world.dungeon.roomName));
};


// ═════════════════════════ DEMONSTRAȚIA 2 (Furtuna) ═════════════════════════
const stormCd = page => page.evaluate(() => window.__game.world.hero.stormCd || 0);
async function holdSpear(page) {
  for (let i = 0; i < 6; i++) {
    const s = await sp(page);
    if (s.state === 'held') return true;
    await rclick(page, s.x, s.y); await sleep(700);
  }
  return (await sp(page)).state === 'held';
}
/** Un probă de Furtună: sulița aruncată (mouse real, clic dreapta), apoi tasta de magie; kind = exterior | interior | recalled. */
async function stormTrial(page, kind, key = 'q') {
  while ((await stormCd(page)) > 0.05) await sleep(400);
  await holdSpear(page);
  const h = await sp(page);
  if (Math.hypot(h.hx - 0, h.hy - 200) > 40) await walkTo(page, 0, 200, 30);
  await aimAt(page, 0, 10, 500); await rclick(page, 0, 10);
  await waitFor(page, () => window.__game.world.spear.state === 'embedded', null, 5000).catch(() => {});
  await sleep(250);
  const S = await sp(page);
  const aim = kind === 'exterior' ? { x: 0, y: 225 } : { x: S.x, y: S.y };
  await aimAt(page, aim.x, aim.y, 600);
  const b0 = (await me(page)).build.stormCenter || 0;
  const t0 = Date.now();
  await page.keyboard.press(key);
  await sleep(200);
  if (kind === 'recalled') await rclick(page, S.x, S.y);
  const samples = []; let placed = null;
  for (let i = 0; i < 38; i++) {
    const z = await hz(page, 'storm');
    const s2 = await sp(page);
    if (z.length) { if (!placed) placed = z[0]; samples.push(`${z[0].stage[0]}${z[0].spearReady ? 'R' : '-'}${z[0].centerActive ? 'C' : '-'}/${s2.state[0]}`); }
    await sleep(50);
  }
  await sleep(300);
  const centers = await evs(page, 'stormCenter', t0);
  const places = await evs(page, 'stormPlace', t0);
  const b1 = (await me(page)).build.stormCenter || 0;
  const fronts = await evs(page, 'stormFront', t0);
  const hits = await page.evaluate(s => window.__game.world.__rec.filter(e => e.type === 'hit' && e.source === 'storm' && e._t >= s).map(e => `${e.enemyId}:${e.amount}`), t0);
  const tri = placed && placed.rods ? placed.rods.map(r => `${Math.round(r.x)},${Math.round(r.y)}`).join(' ') : '-';
  return { kind, S, stormAim: aim, placed: !!places.length, centers, nCenter: centers.length, dBuild: b1 - b0, fronts: fronts.length, hits, trace: [...new Set(samples)].join(' '), tri, t0 };
}
const trialStr = r => `suliță la ${r.S.x.toFixed(0)},${r.S.y.toFixed(0)}, centru țintit ${r.stormAim.x.toFixed(0)},${r.stormAim.y.toFixed(0)}, triunghi ${r.tri}; stormPlace=${r.placed}; stormCenter=${r.nCenter}${r.centers.length ? '[' + r.centers.map(c => c.second ? 'a doua' : 'prima').join(',') + ']' : ''}, build.stormCenter +${r.dBuild}, stormFront=${r.fronts}, lovituri storm: ${r.hits.join(' ') || '-'}; hazard (stage/R=spearReady/C=centerActive / spear): ${r.trace}`;

SECTIONS.demo2 = async browser => {
  writeProfile('vega3-d2', { name: 'Furtuna', ...veteranBase(), totalBossWins: 0, ascensionBossWins: 0, stats: { expeditions: 0, victories: 0, defeats: 0, kills: 0, timePlayed: 0, bestTime: {}, bronzeEarned: 0 }, dungeonVictories: {} });
  const page = await newPage(browser, 'vega3-d2');
  await solo(page, 'Furtuna');
  await page.evaluate(() => window.__game.debug.god('all'));
  await page.evaluate(() => window.__game.debug.skipTo('crypt_conductors'));
  await waitFor(page, () => window.__game.world.dungeon && window.__game.world.dungeon.id === 'crypt' && window.__game.world.dungeon.roomIndex === 2, null, 10000);
  await sleep(1200);
  await rec(page);
  await page.evaluate(() => window.__game.debug.clear());
  const d0 = await me(page);
  check('d2: Furtuna încă nedescoperită înainte de cameră', !d0.unlocked.includes('storm'), JSON.stringify(d0.unlocked));
  await shot(page, 'd2-1-camera-conductoarelor');
  const dd = await walkTo(page, 0, 0, 40);
  await waitFor(page, () => window.__game.world.players.find(p => p.isLocal).unlockedSkills.includes('storm'), null, 8000).catch(() => {});
  const d1 = await me(page);
  const ue = await evs(page, 'skillUnlocked');
  check('d2: atingând mijlocul triunghiului se descoperă Furtuna (skillUnlocked + unlockedSkills)', d1.unlocked.includes('storm') && ue.length >= 1, `evenimente=${ue.length}, magii=${d1.unlocked}, distanță rămasă ${dd.toFixed(0)}`);
  await sleep(500);
  await waitFor(page, () => window.__game.profileService.profile.unlockedSkills.includes('storm'), null, 8000).catch(() => {});
  check('d2: descoperirea e persistată în profil', await page.evaluate(() => window.__game.profileService.profile.unlockedSkills.includes('storm')));
  await shot(page, 'd2-2-descoperita');
  // echipare chiar acolo: fereastra personajului (C)
  await page.keyboard.press('c'); await sleep(600);
  const wnd = await page.evaluate(() => { const w = document.getElementById('wnd'); return { open: w.style.display !== 'none' && w.innerText.length > 20, slotBtn: !!w.querySelector('[data-a="slot"]'), txt: w.innerText.replace(/\s+/g, ' ').slice(0, 200) }; });
  await shot(page, 'd2-3-fereastra-C');
  const slotBtns = await page.$$('#wnd [data-a="slot"][data-skill="storm"]');
  if (slotBtns.length) {
    await page.click('#wnd [data-a="slot"][data-slot="q"][data-skill="storm"]');
    await waitFor(page, () => window.__game.world.players.find(p => p.isLocal).skills.q === 'storm', null, 5000).catch(() => {});
  }
  await page.keyboard.press('Escape'); await sleep(300);
  let d2m = await me(page);
  check('d2: Furtuna se poate echipa în Criptă din fereastra personajului (C) — fără scurtături', d2m.skills.q === 'storm' || d2m.skills.e === 'storm', `fereastra C: deschisă=${wnd.open}, butoane Q/E pentru magii=${wnd.slotBtn}; sloturi=${JSON.stringify(d2m.skills)}`);
  if (!(d2m.skills.q === 'storm' || d2m.skills.e === 'storm')) {
    note('d2: LIPSĂ UI — în expediție fereastra C nu are Cartea de skilluri (echiparea se face doar în atelier, în piață), deși mesajul din cameră spune „Echipeaz-o pe Q sau E”. Continui cu __game.equipSkill (comandă de sesiune din hook).');
    await page.evaluate(() => window.__game.equipSkill('q', 'storm')); await sleep(600);
    d2m = await me(page);
  }
  const key = d2m.skills.q === 'storm' ? 'q' : 'e';
  await page.evaluate(() => window.__game.debug.clear());
  await walkTo(page, 0, 200, 30);
  // trei situații
  const A = await stormTrial(page, 'exterior', key);
  await shot(page, 'd2-4-exterior');
  check('d2 (a): sulița înfiptă în EXTERIORUL triunghiului → fără stormCenter', A.placed && A.nCenter === 0 && A.dBuild === 0 && !/R/.test(A.trace), trialStr(A));
  const B = await stormTrial(page, 'interior', key);
  check('d2 (b): sulița înfiptă în INTERIOR → stormCenter apare, vârful se aprinde (hazard.spearReady)', B.placed && B.nCenter === 1 && B.dBuild === 1 && /R/.test(B.trace), trialStr(B));
  const C = await stormTrial(page, 'recalled', key);
  check('d2 (c): sulița în interior apoi rechemată înainte de descărcare → fără stormCenter', C.placed && C.nCenter === 0 && C.dBuild === 0 && /R/.test(C.trace.split(' ')[0] || ''), trialStr(C));
  await shot(page, 'd2-5-rechemata');

  // Cantor: aceeași mecanică pe boss
  await page.evaluate(() => { window.__game.debug.skipTo('cantor'); });
  await waitFor(page, () => window.__game.world.enemies.some(e => e.kind === 'boss' && e.alive), null, 10000);
  await sleep(3500);
  await shot(page, 'd2-6-cantor');
  let cantorOk = null;
  for (let att = 0; att < 4 && !cantorOk; att++) {
    while ((await stormCd(page)) > 0.05) await sleep(400);
    await holdSpear(page);
    const bs = await page.evaluate(() => { const b = window.__game.world.enemies.find(e => e.kind === 'boss' && e.alive), h = window.__game.world.hero.pos; return b && { x: b.pos.x, y: b.pos.y, id: b.id, hp: b.hp, d: Math.hypot(b.pos.x - h.x, b.pos.y - h.y), r: b.radius }; });
    if (!bs) break;
    if (bs.d < 150 || bs.d > 420) { // apropie/depărtează eroul (WASD) până la ~250 de boss
      const hp = await page.evaluate(() => window.__game.world.hero.pos);
      const k = (bs.d - 250) / bs.d; await walkTo(page, hp.x + (bs.x - hp.x) * k, hp.y + (bs.y - hp.y) * k, 40);
    }
    const b1 = await page.evaluate(() => { const b = window.__game.world.enemies.find(e => e.kind === 'boss' && e.alive); return b && { x: b.pos.x, y: b.pos.y }; });
    await aimAt(page, b1.x, b1.y, 350); await rclick(page, b1.x, b1.y);
    await waitFor(page, () => window.__game.world.spear.state === 'embedded', null, 4000).catch(() => {});
    const S = await sp(page);
    await aimAt(page, S.x, S.y, 350);
    const t0 = Date.now();
    await page.keyboard.press(key);
    await sleep(1800);
    const bAfter = await page.evaluate(() => { const b = window.__game.world.enemies.find(e => e.kind === 'boss'); return b && { x: b.pos.x, y: b.pos.y, hp: b.hp, id: b.id }; });
    const ce = await evs(page, 'stormCenter', t0);
    const bh = await page.evaluate(([s, id]) => window.__game.world.__rec.filter(e => e.type === 'hit' && e.source === 'storm' && e.enemyId === id && e._t >= s).map(e => e.amount), [t0, bs.id]);
    note(`d2 cantor încercarea ${att + 1}: boss la ${bs.x.toFixed(0)},${bs.y.toFixed(0)} → ${bAfter ? bAfter.x.toFixed(0) + ',' + bAfter.y.toFixed(0) : '?'}, suliță ${S.x.toFixed(0)},${S.y.toFixed(0)}, stormCenter=${ce.length}, lovituri storm pe boss: ${bh.join(',') || '-'}`);
    if (ce.length && bh.length) cantorOk = { ce: ce.length, bh };
  }
  await shot(page, 'd2-7-cantor-furtuna');
  check('d2 Cantor: stormCenter lovește bossul (eveniment stormCenter + lovitură „storm” pe boss)', !!cantorOk, cantorOk ? JSON.stringify(cantorOk) : 'nicio încercare nu a nimerit bossul');
  const rec1 = await page.evaluate(() => window.__game.world.__rec.filter(e => e.type === 'stormCenter').length);
  note(`d2: total evenimente stormCenter în sesiune: ${rec1}`);
};

SECTIONS.d2evo = async browser => {
  const ev = { storm: 400, bolt: 10 };
  writeProfile('vega3-d2b', { name: 'Evolutii', ...veteranBase({ unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], mastery: ev, skills: { q: 'storm', e: 'seal' } }) });
  const page = await newPage(browser, 'vega3-d2b');
  const p0 = await prof(page);
  check('d2 evo: profil cu Furtuna și măiestrie 400 → ambele evoluții deblocate, storm_eye activă implicit', (p0.evolutionsUnlocked.storm || []).length === 2 && p0.evolutions.storm === 'storm_eye', JSON.stringify([p0.evolutionsUnlocked, p0.evolutions]));
  await solo(page, 'Evolutii');
  await rec(page);
  const phase = await page.evaluate(() => window.__game.world.phase);
  check('d2 evo: personaj cu istoric intră în piață', phase === 'hub', phase);
  // atelier: verific evoluțiile în UI (eye activă)
  const goExp = async dungeon => {
    await walkTo(page, 520, 260, 75);
    await interactE(page, `#wnd [data-dg="${dungeon}"]`);
    await page.click(`#wnd [data-dg="${dungeon}"]`); await sleep(200);
    await page.click('#wnd [data-a="go"]');
    await waitFor(page, d => window.__game.world.dungeon && window.__game.world.dungeon.id === d && window.__game.world.phase !== 'hub', dungeon);
    await sleep(1000);
  };
  await walkTo(page, 40, -330, 70);
  await interactE(page, '#wnd [data-skill="storm"]');
  await page.click('#wnd [data-skill="storm"]'); await sleep(300);
  await shot(page, 'd2e-1-atelier-furtuna');
  const evoTxt = await page.evaluate(() => [...document.querySelectorAll('#wnd .evo')].map(e => e.innerText.replace(/\s+/g, ' ').slice(0, 60)));
  check('d2 evo: atelierul arată ambele evoluții ale Furtunii deblocate', evoTxt.length === 2 && evoTxt.every(t => !/Cere măiestrie/.test(t)), evoTxt.join(' | '));
  await page.keyboard.press('Escape'); await sleep(200);
  await goExp('crypt');
  await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('crypt_conductors'); });
  await waitFor(page, () => window.__game.world.dungeon.roomIndex === 2); await sleep(1000);
  await page.evaluate(() => window.__game.debug.clear());
  await walkTo(page, 0, 200, 30);
  const E1 = await stormTrial(page, 'interior', 'q');
  await shot(page, 'd2e-2-storm-eye');
  const secs = E1.centers.map(c => c.second);
  check('d2 evo storm_eye: centrul lovește de două ori (prima + a doua descărcare)', E1.nCenter === 2 && secs[0] === false && secs[1] === true, trialStr(E1));
  const E1x = await stormTrial(page, 'exterior', 'q');
  check('d2 evo storm_eye: exterior → fără centru și fără a doua descărcare', E1x.nCenter === 0, trialStr(E1x));
  // revenire în piață (victorie scurtă) → atelier: storm_front
  await page.evaluate(() => window.__game.debug.skipTo('victory'));
  await waitFor(page, () => window.__game.world.phase === 'victory');
  await sleep(1500);
  if (await page.$('[data-choice]')) { await page.click('[data-choice]'); await sleep(600); }
  await page.click('#b-hub'); await waitFor(page, () => window.__game.world.phase === 'hub'); await sleep(900);
  await walkTo(page, 40, -330, 70);
  await interactE(page, '#wnd [data-skill="storm"]');
  await page.click('#wnd [data-skill="storm"]'); await sleep(300);
  await page.click('#wnd [data-a="evo"][data-skill="storm"][data-eff="storm_front"]');
  await waitFor(page, () => window.__game.profileService.profile.evolutions.storm === 'storm_front', null, 6000).catch(() => {});
  await shot(page, 'd2e-3-front-activ');
  check('d2 evo: storm_front activată din atelier (profil)', (await prof(page)).evolutions.storm === 'storm_front', JSON.stringify((await prof(page)).evolutions));
  await page.keyboard.press('Escape'); await sleep(200);
  await goExp('crypt');
  await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('crypt_conductors'); });
  await waitFor(page, () => window.__game.world.dungeon.roomIndex === 2); await sleep(1000);
  await page.evaluate(() => window.__game.debug.clear());
  await walkTo(page, 0, 200, 30);
  // țintă pasivă în exterior, lângă un paratrăsnet (centru 0,~20 → paratrăsnete la (0,-90),(95,75),(-95,75); țintă la 0,-150)
  const ex = await page.evaluate(() => window.__game.world.hero.pos);
  await page.evaluate(() => window.__game.debug.spawn('grunt', 160, 20, true));
  await sleep(600);
  const F = await stormTrial(page, 'interior', 'q');
  await shot(page, 'd2e-4-storm-front');
  check('d2 evo storm_front: după închiderea triunghiului apar arce spre exterior (stormFront ≥1)', F.fronts >= 1 && F.nCenter >= 1, trialStr(F));
  check('d2 evo storm_front: nu mai e a doua descărcare (eye inactivă)', !F.centers.some(c => c.second), JSON.stringify(F.centers.map(c => c.second)));
};

SECTIONS.d2auto = async browser => {
  writeProfile('vega3-d2c', { name: 'AutoFurtuna', ...veteranBase({ unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], skills: { q: 'bolt', e: 'storm' } }), stats: { expeditions: 0, victories: 0, defeats: 0, kills: 0, timePlayed: 0, bestTime: {}, bronzeEarned: 0 }, totalBossWins: 0 });
  const page = await newPage(browser, 'vega3-d2c');
  await solo(page, 'AutoFurtuna');
  await rec(page);
  await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('crypt_ossuary'); });
  await waitFor(page, () => window.__game.world.dungeon && window.__game.world.dungeon.id === 'crypt');
  await sleep(800);
  const sk = await me(page);
  check('d2 auto: profil cu (Fulger, Furtună) pe (Q, E)', sk.skills.q === 'bolt' && sk.skills.e === 'storm', JSON.stringify(sk.skills));
  await page.click('.mbtn[data-m="auto_dungeon"]');
  const t0 = Date.now(); let res = null;
  for (let i = 0; i < 120; i++) {
    await sleep(2000);
    res = await page.evaluate(() => { const g = window.__game, p = g.world.players.find(q => q.isLocal), r = g.world.__rec; return { mode: p.mode, st: p.botStatus, build: p.build, place: r.filter(e => e.type === 'stormPlace').length, center: r.filter(e => e.type === 'stormCenter').length, room: document.getElementById('room-name')?.textContent }; });
    if ((res.build.stormCenter || 0) > 0) break;
  }
  await shot(page, 'd2a-auto-furtuna');
  check('d2 auto: botul folosește Furtuna (stormPlace>0) și centrul (build.stormCenter>0)', res.place > 0 && (res.build.stormCenter || 0) > 0, `după ${fmtMs(Date.now() - t0)}: stormPlace=${res.place}, stormCenter(evenimente)=${res.center}, build.stormCenter=${res.build.stormCenter || 0}, camera=${res.room}, mod=${res.mode}, stare=${res.st}`);
};


// ═════════════════════════ REGRESII ═════════════════════════
SECTIONS.r1spear = async browser => {
  const page = await newPage(browser, null);
  await solo(page, 'Sulita');
  await rec(page);
  await page.evaluate(() => { const d = window.__game.debug; d.god('all'); d.skipTo('chains'); });
  await sleep(1500);
  // Proba originală: manechinele returnOnly din Sala Lanțurilor (hp 26) — la dus „immune”, la retur 24.
  const getD = () => page.evaluate(() => { const w = window.__game.world; const ds = w.enemies.filter(e => e.kind === 'dummy' && e.alive && e.maxHp <= 30); return ds.map(e => ({ id: e.id, hp: e.hp, maxHp: e.maxHp, x: e.pos.x, y: e.pos.y })); });
  const hitsBy = (id, since) => page.evaluate(([i, s]) => window.__game.world.__rec.filter(e => (e.type === 'hit' || e.type === 'immune') && e.enemyId === i && e._t >= s).map(e => (e.type === 'immune' ? 'immune' : e.source + ':' + e.amount)), [id, since]);
  const ds = await getD();
  const h0 = await sp(page);
  const pick = ds.map(d => ({ ...d, dist: Math.hypot(d.x - h0.hx, d.y - h0.hy) })).filter(d => d.dist >= 170 && d.dist <= 440).sort((a, b) => a.dist - b.dist)[0] || ds[0];
  check('r1: manechine returnOnly (hp 26) în prima cameră', ds.length >= 1, `${ds.length} manechine; erou ${h0.hx.toFixed(0)},${h0.hy.toFixed(0)}; ales ${pick && pick.id} la ${pick && pick.x.toFixed(0)},${pick && pick.y.toFixed(0)} (dist ${pick && pick.dist.toFixed(0)})`);
  const t0 = Date.now();
  await aimAt(page, pick.x, pick.y, 900); await rclick(page, pick.x, pick.y);
  await waitFor(page, () => window.__game.world.spear.state === 'embedded', null, 8000).catch(() => {});
  await sleep(600);
  const S = await sp(page); const d1 = (await getD()).find(d => d.id === pick.id);
  const hT = await hitsBy(pick.id, t0);
  await shot(page, 'r1-1-aruncat-prin-tinta');
  check('r1: aruncarea PRIN țintă nu rănește (hp neschimbat, fără lovitură „throw”; eveniment „immune”)', S.state === 'embedded' && d1 && d1.hp === pick.maxHp && !hT.some(x => x.startsWith('throw')), `suliță la ${S.x.toFixed(0)},${S.y.toFixed(0)}, hp ${d1 && d1.hp}/${pick.maxHp}, evenimente: ${hT.join(' ') || '-'}`);
  const t1 = Date.now();
  await rclick(page, S.x, S.y);
  for (let i = 0; i < 30; i++) { await sleep(100); if ((await sp(page)).state === 'held') break; }
  await sleep(500);
  const hR = await hitsBy(pick.id, t1); const d2 = (await getD()).find(d => d.id === pick.id);
  await shot(page, 'r1-2-retur');
  check('r1: rechemarea lovește ținta exclusiv la retur (return:24, hp 26→2)', hR.some(x => x.startsWith('return')) && !hR.some(x => x.startsWith('throw')) && (!d2 || d2.hp < pick.maxHp), `evenimente: ${hR.join(' ')}; hp ${pick.maxHp}→${d2 ? d2.hp : 'mort'}`);
  // Observație: un inamic obișnuit (nu returnOnly) CU aruncare directă
  await page.evaluate(() => { const d = window.__game.debug; d.clear(); });
  await sleep(500);
  const H1 = await sp(page);
  await page.evaluate(t => window.__game.debug.spawn('grunt', t.x, t.y, true), { x: H1.hx + 200, y: H1.hy });
  await sleep(700);
  const g = await page.evaluate(() => { const e = window.__game.world.enemies.find(x => x.kind === 'grunt' && x.maxHp >= 400); return e && { id: e.id, x: e.pos.x, y: e.pos.y, rO: e.returnOnly }; });
  if (g) {
    const t2 = Date.now();
    await aimAt(page, g.x, g.y, 800); await rclick(page, g.x, g.y);
    await waitFor(page, () => window.__game.world.spear.state === 'embedded', null, 6000).catch(() => {});
    await sleep(500);
    const hd = await hitsBy(g.id, t2);
    note(`r1 observație: inamic obișnuit (grunt pasiv, nu returnOnly), aruncare directă prin el → ${hd.join(' ') || 'nicio lovitură'} (CFG.spear.throwDamage=10, returnDamage=24). Regula „doar la retur” se aplică inamicilor returnOnly (manechinele din Sala Lanțurilor), nu tuturor inamicilor.`);
  }
};

SECTIONS.r2v1 = async browser => {
  const fix = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/profile/fixtures/v1-profile.json'), 'utf8'));
  fs.writeFileSync(path.join(DATA, 'profiles', fix.charId + '.json'), JSON.stringify(fix, null, 1));
  const page = await newPage(browser, fix.charId);
  const p = await prof(page);
  check('r2: profilul v1 se încarcă (charId, nume, nivel, rebornuri, runa permanentă)', p.charId === fix.charId && p.name === fix.name && p.level === fix.level && p.rebirths === fix.rebirths && p.permanentRunes.includes('chain_bolt'), `${p.charId} ${p.name} nivel ${p.level} reborn ${p.rebirths} versiune ${p.version}`);
  const ids = p.inventory.map(i => i.id).sort().join('|'), fids = fix.inventory.map(i => i.id).sort().join('|');
  check('r2: inventarul păstrat integral', ids === fids && p.inventory.length === fix.inventory.length, `${p.inventory.length}/${fix.inventory.length} piese`);
  check('r2: inelul și talismanul vechi în sloturile potrivite', p.equipped.ring === fix.equipped.ring && p.equipped.talisman === fix.equipped.talisman && p.inventory.find(i => i.id === p.equipped.ring).slot === 'ring' && p.inventory.find(i => i.id === p.equipped.talisman).slot === 'talisman', JSON.stringify(p.equipped));
  check('r2: deblocările pentru cine a învins Turnătorul (Nova, Cripta) migrate', p.unlocks.nova && p.unlocks.crypt && p.unlockedSkills.includes('nova'), JSON.stringify(p.unlocks));
  await solo(page, fix.name);
  check('r2: intră în piață (istoric existent)', (await page.evaluate(() => window.__game.world.phase)) === 'hub');
  await page.keyboard.press('c'); await sleep(700);
  const ch = await page.evaluate(() => { const w = document.getElementById('wnd'); const slots = [...w.querySelectorAll('.slot')].map(s => s.innerText.replace(/\s+/g, ' ').trim()); return { slots, txt: w.innerText.replace(/\s+/g, ' ').slice(0, 400) }; });
  await shot(page, 'r2-v1-character');
  check('r2: fereastra personajului afișează inelul și talismanul în sloturi (cu „inactiv până la nivelul” unde e cazul)', ch.slots.some(s => /^Inel .*Inel de bronz/i.test(s)) && ch.slots.some(s => /^Talisman .*Talisman/i.test(s)), ch.slots.join(' || '));
  await page.keyboard.press('Escape');
};

SECTIONS.r3reborn = async browser => {
  const mkItem = (id, base, slot, levelReq, stats, rarity = 'rar') => ({ id, base, name: base, slot, rarity, levelReq, stats, desc: 'test' });
  const inv = [mkItem('rb-ring', 'ember_ring', 'ring', 2, {}), mkItem('rb-tal', 'spark_talisman', 'talisman', 1, { boltCdMul: 0.7 }, 'comun'), mkItem('rb-hot', 'hot_ring', 'ring', 4, { spearDamageMul: 1.27 })];
  writeProfile('vega3-reb', { name: 'Renascut', ...veteranBase({ level: 7, xp: 0, ascensionBossWins: 0, unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], mastery: { bolt: 200, storm: 420, nova: 30 }, skills: { q: 'storm', e: 'nova' }, inventory: inv, equipped: { ring: 'rb-ring', talisman: 'rb-tal' }, bronze: 77 }) });
  const page = await newPage(browser, 'vega3-reb', URL0 + '?xp=fast');
  await sleep(800);
  const p0 = await prof(page);
  check('r3: ?xp=fast activează XP accelerat în profil', p0.fastXp === true, `fastXp=${p0.fastXp}`);
  await solo(page, 'Renascut');
  await rec(page);
  const winAndLevel = async label => {
    for (let i = 0; i < 4; i++) {
      await walkTo(page, 520, 260, 75);
      await interactE(page, '#wnd [data-dg="foundry"]');
      await page.click('#wnd [data-dg="foundry"]'); await sleep(200);
      await page.click('#wnd [data-a="go"]');
      await waitFor(page, () => window.__game.world.phase !== 'hub'); await sleep(900);
      await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
      await waitFor(page, () => window.__game.world.phase === 'victory'); await sleep(1500);
      if (await page.$('[data-choice]')) { await page.click('[data-choice]'); await sleep(600); }
      await page.click('#b-hub'); await waitFor(page, () => window.__game.world.phase === 'hub'); await sleep(900);
      const pp = await prof(page);
      if (pp.level >= 8) return pp;
    }
    return prof(page);
  };
  const doReborn = async () => {
    await walkTo(page, -330, 380, 70);
    await interactE(page, '#wnd [data-a="rbstart"], #wnd .good, #wnd [data-rune]');
    await sleep(300);
    const runes = await page.$$('#wnd [data-rune]');
    if (runes.length) await page.click('#wnd [data-rune]');
    await shot(page, 'r3-altar');
    await page.click('#wnd [data-a="rbstart"]');
    await page.click('#wnd [data-a="rbyes"]');
    await waitFor(page, () => window.__game.profileService.profile.rebirths >= 1, null, 8000).catch(() => {});
    await sleep(600);
  };
  const ok = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let pre = await winAndLevel('1');
  const preInv = pre.inventory.map(i => i.id).join('|'), preMast = pre.mastery, preSk = pre.unlockedSkills;
  check('r3: după victorie, nivel ≥8 și ascensiune câștigată (reborn disponibil)', pre.level >= 8 && pre.ascensionBossWins >= 1, `nivel ${pre.level}, victorii ascensiune ${pre.ascensionBossWins}`);
  await doReborn();
  let a = await prof(page);
  check('r3: reborn 1 — rebirths=1, nivel 1, XP 0, rună permanentă nouă', a.rebirths === 1 && a.level === 1 && a.xp === 0 && a.permanentRunes.length === 1, `reborn ${a.rebirths}, nivel ${a.level}, xp ${a.xp}, rune ${a.permanentRunes}`);
  check('r3: reborn 1 — inventarul, bronzul, echiparea rămân', a.inventory.map(i => i.id).join('|') === preInv && a.bronze >= pre.bronze && a.equipped.ring === 'rb-ring', `${a.inventory.length} piese, bronz ${pre.bronze}→${a.bronze}`);
  check('r3: reborn 1 — magiile și măiestria rămân (inclusiv evoluțiile)', ok(a.unlockedSkills, preSk) && a.mastery.storm >= preMast.storm && a.mastery.bolt >= preMast.bolt && (a.evolutionsUnlocked.storm || []).length === 2, `magii ${a.unlockedSkills}, măiestrie ${JSON.stringify(a.mastery)}`);
  await sleep(400);
  const m1 = await me(page);
  check('r3: reborn 1 — cerințele de nivel se aplică (Inelul de jar cere nivelul 2 → inactiv la nivelul 1)', !(m1.gear.effects || []).includes('ember_return'), `efecte active: ${JSON.stringify(m1.gear.effects)}`);
  await page.keyboard.press('Escape'); await sleep(300);
  await page.keyboard.press('c'); await sleep(600);
  const offTxt = await page.evaluate(() => document.getElementById('wnd').innerText.replace(/\s+/g, ' '));
  await shot(page, 'r3-dupa-reborn1-personaj');
  check('r3: fereastra personajului arată „inactiv până la nivelul 2” pentru inel', /inactiv până la nivelul 2/i.test(offTxt), offTxt.slice(0, 200));
  await page.keyboard.press('Escape');
  // reborn 2
  pre = await winAndLevel('2');
  check('r3: a doua ascensiune — nivel ≥8 din nou după victorii', pre.level >= 8 && pre.ascensionBossWins >= 1, `nivel ${pre.level}`);
  const preInv2 = pre.inventory.map(i => i.id).join('|');
  await page.keyboard.press('Escape'); await sleep(300);
  await walkTo(page, -330, 380, 70);
  await interactE(page, '#wnd [data-a="rbstart"], #wnd [data-rune]');
  await sleep(300);
  if ((await page.$$('#wnd [data-rune]')).length) await page.click('#wnd [data-rune]');
  await page.click('#wnd [data-a="rbstart"]'); await page.click('#wnd [data-a="rbyes"]');
  await waitFor(page, () => window.__game.profileService.profile.rebirths >= 2, null, 8000).catch(() => {});
  await sleep(600);
  a = await prof(page);
  check('r3: reborn 2 — rebirths=2, nivel 1, ambele rune permanente, inventar și măiestrie păstrate', a.rebirths === 2 && a.level === 1 && a.permanentRunes.length === 2 && a.inventory.map(i => i.id).join('|') === preInv2 && a.mastery.storm >= preMast.storm, `reborn ${a.rebirths}, nivel ${a.level}, rune ${a.permanentRunes}, măiestrie ${JSON.stringify(a.mastery)}`);
  await shot(page, 'r3-dupa-reborn2');
  await page.keyboard.press('Escape'); await sleep(300);
  // configurare persistentă după reîncărcare: atelier → Q=nova, E=storm, evoluția storm_front
  await walkTo(page, 40, -330, 70);
  await interactE(page, '#wnd [data-skill="storm"]');
  await page.click('#wnd [data-skill="storm"]'); await sleep(250);
  await page.click('#wnd [data-a="slot"][data-slot="e"][data-skill="storm"]'); await sleep(600);
  await page.click('#wnd [data-a="evo"][data-skill="storm"][data-eff="storm_front"]'); await sleep(600);
  await sleep(500);
  const cfgBefore = await prof(page);
  await page.keyboard.press('Escape');
  await page.reload();
  await waitFor(page, () => !!window.__game && !!window.__game.profileService && !!window.__game.profileService.profile, null, 30000);
  await sleep(500);
  const cfgAfter = await prof(page);
  check('r3: configurația (Q/E + evoluții) persistă după reîncărcarea paginii, peste ambele rebornuri', cfgAfter.skills.q === 'nova' && cfgAfter.skills.e === 'storm' && cfgAfter.evolutions.storm === 'storm_front' && cfgAfter.rebirths === 2, `înainte ${JSON.stringify([cfgBefore.skills, cfgBefore.evolutions])}, după ${JSON.stringify([cfgAfter.skills, cfgAfter.evolutions])}`);
  await solo(page, 'Renascut');
  const m2 = await me(page);
  check('r3: și în partida nouă după reîncărcare (loadout Q/E aplicat)', m2.skills.q === 'nova' && m2.skills.e === 'storm', JSON.stringify(m2.skills));
};

SECTIONS.r5sell = async browser => {
  const inv = [{ id: 's-ring', base: 'hot_ring', name: 'Inel de bronz încins', slot: 'ring', rarity: 'comun', levelReq: 1, stats: { spearDamageMul: 1.2 }, desc: 'x' }, { id: 's-ring2', base: 'chain_ring', name: 'Verigă de zale', slot: 'ring', rarity: 'comun', levelReq: 1, stats: { maxHpBonus: 25 }, desc: 'y' }];
  writeProfile('vega3-sell', { name: 'Vanzator', ...veteranBase({ inventory: inv, equipped: { ring: 's-ring' }, bronze: 10 }) });
  const page = await newPage(browser, 'vega3-sell');
  await solo(page, 'Vanzator');
  await walkTo(page, -400, 40, 70);
  await interactE(page, '#wnd [data-a="close"]');
  await page.click('#wnd [data-inv="s-ring"]'); await sleep(300);
  const ui = await page.evaluate(() => ({ sellBtn: !!document.querySelector('#wnd [data-a="sell"][data-id="s-ring"]'), disabled: [...document.querySelectorAll('#wnd button')].filter(b => /^Vinde$/.test(b.textContent.trim())).map(b => b.disabled), msg: document.getElementById('wnd').innerText.includes('Piesa echipată nu se poate vinde') }));
  await shot(page, 'r5-vanzare-echipata');
  check('r5: piesa echipată nu are buton de vânzare activ (UI: „Vinde” dezactivat + explicație)', !ui.sellBtn && ui.disabled.length >= 1 && ui.disabled.every(x => x) && ui.msg, JSON.stringify(ui));
  const r = await page.evaluate(async () => { const o = await window.__game.profileService.sell('s-ring'); return { applied: o.applied, error: o.error, inv: window.__game.profileService.profile.inventory.map(i => i.id) }; });
  check('r5: cererea de vânzare a piesei echipate e refuzată și de serviciu (profil neschimbat)', r.applied === false && !!r.error && r.inv.includes('s-ring'), JSON.stringify(r));
  await page.click('#wnd [data-inv="s-ring2"]'); await sleep(300);
  await page.click('#wnd [data-a="sell"][data-id="s-ring2"]'); await sleep(800);
  const p = await prof(page);
  check('r5: piesa neechipată se vinde normal (control pozitiv)', !p.inventory.some(i => i.id === 's-ring2') && p.bronze > 10, `bronz ${p.bronze}`);
};

SECTIONS.r4duo = async browser => {
  const inA = [{ id: 'da-1', base: 'spark_talisman', name: 'Talisman al scânteii', slot: 'talisman', rarity: 'comun', levelReq: 1, stats: { boltCdMul: 0.7 }, desc: 'x' }];
  writeProfile('vega3-duoA', { name: 'Ana', level: 1, unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], skills: { q: 'storm', e: 'seal' }, inventory: inA, equipped: { talisman: 'da-1' }, unlocks: { nova: true, crypt: true, veteran: {}, branch: {} } });
  writeProfile('vega3-duoB', { name: 'Bogdan', ...veteranBase({ level: 5, skills: { q: 'nova', e: 'bolt' }, unlockedSkills: ['bolt', 'seal', 'nova'] }) });
  const A = await newPage(browser, 'vega3-duoA'), B = await newPage(browser, 'vega3-duoB');
  await A.click('#b-start'); await A.waitForSelector('#lb-name', { state: 'visible' }); await A.fill('#lb-name', 'Ana');
  await A.waitForFunction(() => !/se caută/.test(document.querySelector('#lobby .net')?.textContent || ''), null, { timeout: 15000 });
  await A.click('#lb-create'); await A.waitForSelector('#lobby-code');
  const code = (await A.textContent('#lobby-code')).trim();
  await A.click('#lb-enter'); await waitFor(A, () => window.__game.started === true);
  await B.click('#b-start'); await B.waitForSelector('#lb-name', { state: 'visible' }); await B.fill('#lb-name', 'Bogdan');
  await B.fill('#lb-code', code); await B.click('#lb-join'); await waitFor(B, () => window.__game.started === true);
  await waitFor(A, () => window.__game.world.players.length === 2); await waitFor(B, () => window.__game.world.players.length === 2);
  await sleep(1200);
  const hud = async pg => pg.evaluate(() => ({ q: document.getElementById('sk-q').title, e: document.getElementById('sk-e').title, sk: window.__game.world.players.find(p => p.isLocal).skills, name: window.__game.world.players.find(p => p.isLocal).name }));
  const ha = await hud(A), hb = await hud(B);
  await shot(A, 'r4-duo-A'); await shot(B, 'r4-duo-B');
  check('r4: HUD-ul fiecăruia arată propriile magii (Ana: Furtuna pe Q; Bogdan: Nova pe Q, Fulger pe E)', /Q: Furtun/i.test(ha.q) && /Q: Nova/i.test(hb.q) && /E: Fulger/i.test(hb.e) && /E: Sigiliu/i.test(ha.e), `Ana: ${ha.q} | ${ha.e}; Bogdan: ${hb.q} | ${hb.e}`);
  await A.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
  await waitFor(A, () => window.__game.world.phase === 'victory'); await waitFor(B, () => window.__game.world.phase === 'victory');
  await sleep(2500);
  const aCh = await A.$$('[data-choice]'), bCh = await B.$$('[data-choice]');
  await shot(A, 'r4-prada-A'); await shot(B, 'r4-prada-B');
  const pa = await prof(A), pb = await prof(B);
  check('r4: recompense individuale — Ana (prima victorie) primește alegerea 1-din-2, Bogdan nu', aCh.length === 2 && bCh.length === 0, `Ana: ${aCh.length} cărți; Bogdan: ${bCh.length}`);
  check('r4: profilurile se actualizează separat (victorii/XP/inventar proprii)', pa.charId === 'vega3-duoA' && pb.charId === 'vega3-duoB' && pa.stats.victories === 1 && pb.stats.victories === 2 && pa.xp + pa.level * 1000 !== pb.xp + pb.level * 1000, `Ana: nivel ${pa.level} xp ${pa.xp} victorii ${pa.stats.victories} inv ${pa.inventory.length} bronz ${pa.bronze}; Bogdan: nivel ${pb.level} xp ${pb.xp} victorii ${pb.stats.victories} inv ${pb.inventory.length} bronz ${pb.bronze}`);
  const hb2 = await hud(B), ha2 = await hud(A);
  check('r4: după victorie HUD-ul fiecăruia își păstrează magiile proprii', /Q: Furtun/i.test(ha2.q) && /Q: Nova/i.test(hb2.q), `${ha2.q} / ${hb2.q}`);
};

SECTIONS.r6fps = async browser => {
  const page = await newPage(browser, null);
  await page.evaluate(() => { window.__fps = { n: 0, t0: performance.now() }; const f = () => { window.__fps.n++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await solo(page, 'FPS');
  await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('furnaces'); });
  await sleep(1500);
  const t0 = await page.evaluate(() => ({ w: window.__game.world.time, f: window.__fps.n, t: performance.now() }));
  await sleep(10000);
  const t1 = await page.evaluate(() => ({ w: window.__game.world.time, f: window.__fps.n, t: performance.now() }));
  const fps = (t1.f - t0.f) / ((t1.t - t0.t) / 1000), ratio = (t1.w - t0.w) / ((t1.t - t0.t) / 1000);
  note(`FPS[browser, rulare izolată, 1280x720, swiftshader, Cuptoarele cu inamici]: ${fps.toFixed(1)} FPS; timp simulat/perete = ${ratio.toFixed(2)} (1.00 = timp real)`);
  check('fps: simularea rulează în timp real (raport 0.9–1.1)', ratio > 0.9 && ratio < 1.1, `raport ${ratio.toFixed(2)}, ${fps.toFixed(1)} FPS`);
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
      for (const c of browser.contexts()) await c.close().catch(() => {});
      try { await SECTIONS[k](browser); } catch (e) {
        check(`${k}: secțiunea a rulat fără excepție`, false, String(e).split('\n')[0]);
        if (lastPage) { await shot(lastPage, 'eroare-' + k); try { console.log('STARE', await lastPage.evaluate(() => JSON.stringify({ phase: window.__game.world.phase, pos: window.__game.world.hero.pos, wnd: document.getElementById('wnd').style.display, wtxt: document.getElementById('wnd').innerText.slice(0, 200), screen: document.getElementById('screen').innerText.slice(0, 200) }))); } catch {} }
        if (process.env.DBG) console.log('SERVER LOG\n' + serverLog.slice(-1500));
      }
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
