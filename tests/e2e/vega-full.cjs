// Vega — verificarea completă a versiunii publicate (etapa 2). Input real (mouse/tastatură/clic pe butoane);
// __game se citește doar pentru observare; __game.debug (skipTo/god/clear/spawn) doar ca scurtătură de test.
// Rulează: node tests/e2e/vega-full.cjs   (ONLY=t1,t4 ca să rulezi un subset; PUB=<cale fișier publicat>)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(__dirname, 'shots');
const PORT = Number(process.env.VEGA_PORT || 8790);
const PUB = process.env.PUB || '/root/.claude/projects/-home-user-game/20fb57a1-b341-5daa-a2e3-7cc6ab6e5b24/tool-results/artifact-ef056618-1796213626-b5e3.html';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const URL_WS = `http://localhost:${PORT}/`;
const results = [];
let failures = 0;
const check = (name, ok, detail = '') => { const l = `${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`; results.push(l); console.log(l); if (!ok) failures++; };
const note = s => { results.push('NOTA    ' + s); console.log('NOTA    ' + s); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const errs = [];
const track = (page, label) => {
  page.on('pageerror', e => errs.push(`[${label}] pageerror: ${e}`));
  page.on('console', m => { if (m.type() === 'error') errs.push(`[${label}] console.error: ${m.text()}`); });
  return page;
};
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `vega-full-${name}.png`) }).catch(() => {});

// ───────────────────────── server Node ─────────────────────────
let server = null, serverLog = '';
async function startServer(dir) {
  server = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server/index.ts'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CDF_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverLog = '';
  server.stdout.on('data', d => { serverLog += d; }); server.stderr.on('data', d => { serverLog += d; });
  for (let i = 0; i < 150 && !/localhost/.test(serverLog); i++) await sleep(100);
}
async function stopServer() { if (!server) return; const s = server; server = null; s.kill(); await sleep(800); }

// ───────────────────────── helpers de pagină ─────────────────────────
async function openLobby(page, url, name) {
  await page.goto(url);
  await waitFor(page, () => !!window.__game && !!window.__game.session && !!window.__game.profileService && !!window.__game.profileService.profile, null, 30000);
  await page.click('#b-start');
  await page.waitForSelector('#lb-name', { state: 'visible' });
  await page.fill('#lb-name', name);
}
async function createMatch(page, url, name) {
  await openLobby(page, url, name);
  await page.waitForFunction(() => !/se caută/.test(document.querySelector('#lobby .net')?.textContent || ''), null, { timeout: 15000 });
  await page.click('#lb-create');
  await page.waitForSelector('#lobby-code', { timeout: 15000 });
  const code = (await page.textContent('#lobby-code')).trim();
  await page.click('#lb-enter');
  await waitFor(page, () => window.__game.started === true);
  return code;
}
async function joinMatch(page, url, name, code) {
  await openLobby(page, url, name);
  await page.fill('#lb-code', code);
  await page.click('#lb-join');
  await waitFor(page, () => window.__game.started === true);
}
async function newPair(ctxA, ctxB, url, names = ['Gazda', 'Invitat']) {
  const H = track(await ctxA.newPage(), 'H'), G = track(await ctxB.newPage(), 'G');
  const code = await createMatch(H, url, names[0]);
  await joinMatch(G, url, names[1], code);
  await waitFor(H, () => window.__game.world.players.length === 2);
  await waitFor(G, () => window.__game.world.players.length === 2);
  return { H, G, code };
}
const newCtx = (browser, extra = {}) => browser.newContext({ viewport: { width: 1280, height: 720 }, ...extra });

const state = page => page.evaluate(() => {
  const g = window.__game, w = g.world;
  return {
    pid: g.pid, code: g.session.code, kind: g.session.kind, phase: w.phase,
    players: w.players.map(p => ({ id: p.id, name: p.name, connected: p.connected, mode: p.mode, pos: { x: p.hero.pos.x, y: p.hero.pos.y }, local: p.isLocal })),
    enemies: w.enemies.map(e => ({ id: e.id, kind: e.kind, hp: e.hp, maxHp: e.maxHp, radius: e.radius, alive: e.alive, pos: { x: e.pos.x, y: e.pos.y } })),
  };
});
const prof = page => page.evaluate(() => {
  const p = window.__game.profileService.profile;
  return p && JSON.parse(JSON.stringify(p));
});
async function waitStill(pages, timeout = 8000) {
  const t0 = Date.now(); let prev = '';
  while (Date.now() - t0 < timeout) {
    const cur = JSON.stringify(await Promise.all(pages.map(p => p.evaluate(() => window.__game.world.players.map(q => [q.id, Math.round(q.hero.pos.x), Math.round(q.hero.pos.y)])))));
    if (cur === prev) return;
    prev = cur; await sleep(400);
  }
}
/** Mers cu tastatura spre un punct de lume (bucla închisă, pe pozițiile de pe ecran). */
async function walkTo(page, target, tol = 14, timeout = 25000) {
  let held = [];
  const setKeys = async keys => {
    for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k);
    for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k);
    held = keys;
  };
  const t0 = Date.now(); let ok = false;
  while (Date.now() - t0 < timeout) {
    const s = await page.evaluate(t => {
      const g = window.__game, h = g.world.hero;
      return { d: Math.hypot(t.x - h.pos.x, t.y - h.pos.y), hc: g.toCanvas(h.pos.x, h.pos.y), tc: g.toCanvas(t.x, t.y) };
    }, target);
    if (s.d < tol) { ok = true; break; }
    const dx = s.tc.x - s.hc.x, dy = s.tc.y - s.hc.y, keys = [];
    if (dx > 10) keys.push('d'); else if (dx < -10) keys.push('a');
    if (dy > 6) keys.push('s'); else if (dy < -6) keys.push('w');
    await setKeys(keys); await sleep(50);
  }
  await setKeys([]);
  return ok;
}
async function approachAndHit(page, enemyId, clicks = 4) {
  const t0 = Date.now(); let held = []; let near = false;
  const setKeys = async keys => {
    for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k);
    for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k);
    held = keys;
  };
  while (Date.now() - t0 < 25000) {
    const s = await page.evaluate(id => {
      const g = window.__game, w = g.world, e = w.enemyById(id); if (!e) return null;
      const h = w.hero;
      return { d: Math.hypot(e.pos.x - h.pos.x, e.pos.y - h.pos.y), hc: g.toCanvas(h.pos.x, h.pos.y), ec: g.toCanvas(e.pos.x, e.pos.y) };
    }, enemyId);
    if (!s) break;
    if (s.d < 75) { near = true; break; }
    const dx = s.ec.x - s.hc.x, dy = s.ec.y - s.hc.y, keys = [];
    if (dx > 12) keys.push('d'); else if (dx < -12) keys.push('a');
    if (dy > 8) keys.push('s'); else if (dy < -8) keys.push('w');
    await setKeys(keys); await sleep(60);
  }
  await setKeys([]);
  for (let i = 0; i < clicks; i++) {
    const ec = await page.evaluate(id => { const g = window.__game, e = g.world.enemyById(id); return e ? g.toCanvas(e.pos.x, e.pos.y) : null; }, enemyId);
    if (!ec) break;
    await page.mouse.move(ec.x, ec.y - 10); await page.mouse.down(); await sleep(40); await page.mouse.up(); await sleep(380);
  }
  return near;
}

/** Test minim co-op (aceleași verificări pe Node și pe fișierul publicat). */
async function coopMinimal(label, H, G, shotTag) {
  let sh = await state(H), sg = await state(G);
  check(`${label}: ambii jucători în aceeași partidă`, sh.players.length === 2 && sg.players.length === 2 && sh.code === sg.code && sh.pid !== sg.pid, `cod ${sh.code}, rețea ${sh.kind}/${sg.kind}`);
  const h0 = sh.players.find(p => p.local).pos, g0 = sg.players.find(p => p.local).pos;
  await Promise.all([
    (async () => { await H.keyboard.down('d'); await sleep(1000); await H.keyboard.up('d'); })(),
    (async () => { await G.keyboard.down('w'); await sleep(1000); await G.keyboard.up('w'); })(),
  ]);
  await waitStill([H, G]); await sleep(500);
  sh = await state(H); sg = await state(G);
  const h1 = sh.players.find(p => p.local).pos, g1 = sg.players.find(p => p.local).pos;
  const gSeenByH = sh.players.find(p => p.id === sg.pid).pos, hSeenByG = sg.players.find(p => p.id === sh.pid).pos;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  check(`${label}: ambii eroi se mișcă (WASD real)`, dist(h0, h1) > 40 && dist(g0, g1) > 40, `gazdă ${dist(h0, h1).toFixed(0)}u, invitat ${dist(g0, g1).toFixed(0)}u`);
  check(`${label}: fiecare îl vede pe celălalt în locul real`, dist(gSeenByH, g1) < 8 && dist(hSeenByG, h1) < 8, `Δ ${dist(gSeenByH, g1).toFixed(1)} / ${dist(hSeenByG, h1).toFixed(1)}u`);
  await H.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
  await sleep(500);
  const mid = { x: (h1.x + g1.x) / 2, y: (h1.y + g1.y) / 2 };
  await H.evaluate(m => window.__game.debug.spawn('grunt', m.x, m.y, true), mid);
  await waitFor(H, () => window.__game.world.enemies.some(e => e.kind === 'grunt' && e.maxHp >= 400));
  const id = (await state(H)).enemies.find(e => e.kind === 'grunt' && e.maxHp >= 400).id;
  await waitFor(G, i => !!window.__game.world.enemyById(i), id);
  const [nH, nG] = await Promise.all([approachAndHit(H, id), approachAndHit(G, id)]);
  await sleep(1500);
  sh = await state(H); sg = await state(G);
  const eh = sh.enemies.find(e => e.id === id), eg = sg.enemies.find(e => e.id === id);
  check(`${label}: ambii ajung la același monstru și îl lovesc`, nH && nG && !!eh && !!eg && eh.hp < eh.maxHp, eh ? `hp ${eh.hp}/${eh.maxHp}` : 'monstru dispărut');
  check(`${label}: aceeași viață rămasă pe ambele ecrane`, !!eh && !!eg && eh.hp === eg.hp, eh && eg ? `H=${eh.hp} G=${eg.hp}` : 'lipsă');
  await shot(H, `${shotTag}-host`); await shot(G, `${shotTag}-guest`);
}

// ───────────────────────── T4 ajutoare ─────────────────────────
async function castAndRead(page) {
  await page.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
  await sleep(400);
  await page.evaluate(() => { const h = window.__game.world.hero; window.__game.debug.spawn('grunt', h.pos.x + 120, h.pos.y, true); });
  await waitFor(page, () => window.__game.world.enemies.some(e => e.kind === 'grunt'));
  await sleep(300);
  const ec = await page.evaluate(() => { const g = window.__game, e = g.world.enemies.find(x => x.kind === 'grunt'); return e ? g.toCanvas(e.pos.x, e.pos.y) : null; });
  if (ec) await page.mouse.move(ec.x, ec.y);
  await sleep(400);
  await page.keyboard.press('q'); await sleep(200); await page.keyboard.press('e');
  await sleep(1200);
  return page.evaluate(() => {
    const w = window.__game.world, me = w.players.find(p => p.isLocal);
    const seal = w.hazards.find(z => z.kind === 'seal' && z.owner === me.id);
    const t = id => document.getElementById(id)?.textContent;
    return { boltCdMax: me.hero.boltCdMax, sealMax: seal ? seal.maxLife : null, gear: me.loadout && me.loadout.gear,
      hudQ: t('sk-q-v'), hudE: t('sk-e-v'), hudQgear: document.getElementById('sk-q-v')?.className, hudEgear: document.getElementById('sk-e-v')?.className };
  });
}
async function victory(H, pages, nClaimed) {
  await H.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
  for (const p of pages) {
    await waitFor(p, () => window.__game.world.phase === 'victory', null, 30000);
    await waitFor(p, k => window.__game.profileService.profile.claimed.length >= k, nClaimed, 30000);
    await p.waitForSelector('.reward', { timeout: 15000 });
  }
  await sleep(800);
}
const rewardText = page => page.evaluate(() => document.querySelector('#screen .reward')?.innerText || document.querySelector('.reward')?.innerText || '');

// ───────────────────────── program principal ─────────────────────────
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const want = k => !ONLY.length || ONLY.includes(k);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-full-'));
  await startServer(dataDir);
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  const run = async (key, title, fn) => {
    if (!want(key)) return;
    note(`── ${key}: ${title}`);
    try { await fn(); } catch (e) { check(`${key}: fără excepții în script`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' ')); }
  };
  let snap = {}; // starea salvată de T4 pentru T5

  // ═════════ T1 + T9: co-op Node, apoi reconectare ═════════
  await run('t1', 'Co-op minim pe Node (contexte independente) + reconectare (T9)', async () => {
    const ctxA = await newCtx(browser), ctxB = await newCtx(browser);
    const { H, G, code } = await newPair(ctxA, ctxB, URL_WS);
    check('t1: codul din UI are 5 litere și invitatul intră cu el', /^[A-Z]{5}$/.test(code), code);
    await shot(H, 't1-host-start');
    await coopMinimal('t1 Node', H, G, 't1');
    // T9 — reconectare
    const sb = await state(G); const pidG = sb.pid;
    await sleep(1500);
    const heroBefore = (await state(H)).players.find(p => p.id === pidG).pos; // poziția autoritară (văzută de gazdă)
    const trace = [];
    await G.close();
    for (let i = 0; i < 3; i++) { const q = (await state(H)).players.find(p => p.id === pidG).pos; trace.push(`${q.x.toFixed(0)},${q.y.toFixed(0)}`); await sleep(700); }
    await waitFor(H, pid => window.__game.world.players.some(p => p.id === pid && !p.connected), pidG);
    check('t9: gazda vede invitatul „deconectat” după ce închide pagina', true);
    await shot(H, 't9-host-sees-disconnected');
    const t0 = Date.now();
    const G2 = track(await ctxB.newPage(), 'G2');
    await G2.goto(URL_WS);
    await waitFor(G2, () => !!window.__game && !!window.__game.session && !!window.__game.profileService?.profile, null, 30000);
    await G2.click('#b-start');
    await G2.waitForSelector('#lb-resume', { timeout: 8000 });
    const resumeTxt = await G2.textContent('#lb-resume');
    const preResume = (await state(H)).players.find(p => p.id === pidG).pos; // poziția autoritară chiar înainte de „Reia”
    await G2.click('#lb-resume');
    await waitFor(G2, () => window.__game.started === true);
    const s2 = await state(G2);
    await waitFor(H, pid => window.__game.world.players.some(p => p.id === pid && p.connected), pidG);
    const hero2 = (await state(G2)).players.find(p => p.local);
    check('t9: „Reia partida” (<30 s) reia același erou', s2.pid === pidG && s2.code === code && Math.hypot(hero2.pos.x - preResume.x, hero2.pos.y - preResume.y) < 80, `${resumeTxt.trim()} · ${pidG}→${s2.pid} · ${((Date.now() - t0) / 1000).toFixed(0)} s · Δpoz ${Math.hypot(hero2.pos.x - preResume.x, hero2.pos.y - preResume.y).toFixed(0)}u (înainte de închidere ${heroBefore.x.toFixed(0)},${heroBefore.y.toFixed(0)}; cât timp deconectat: ${trace.join(' → ')}; chiar înainte de „Reia” ${preResume.x.toFixed(0)},${preResume.y.toFixed(0)}; după reluare ${hero2.pos.x.toFixed(0)},${hero2.pos.y.toFixed(0)}; Δ față de ultima poziție văzută de gazdă)`);
    await shot(G2, 't9-guest-resumed');
    await ctxA.close(); await ctxB.close();
  });

  // ═════════ T7: mod mixt ═════════
  await run('t7', 'Mod mixt: gazdă Manual, invitat Auto-dungeon', async () => {
    const ctxA = await newCtx(browser), ctxB = await newCtx(browser);
    const { H, G } = await newPair(ctxA, ctxB, URL_WS);
    await H.evaluate(() => window.__game.debug.god('all'));
    await G.click('.mbtn[data-m="auto_dungeon"]');
    await waitFor(G, () => window.__game.world.players.find(p => p.isLocal).mode === 'auto_dungeon');
    const gStart = (await state(G)).players.find(p => p.local).pos, hStart = (await state(H)).players.find(p => p.local).pos;
    const seen = { bots: new Set(), gateHud: false, gateBot: false, status: new Set(), gate: new Set(), mate: new Set(), kills: 0, moved: 0, hostMoved: 0, room: new Set() };
    const t0 = Date.now(); let shotDone = false, gateShot = false;
    while (Date.now() - t0 < 200000) {
      const o = await G.evaluate(() => {
        const w = window.__game.world, me = w.players.find(p => p.isLocal);
        return { st: document.getElementById('mode-st')?.textContent, gate: document.getElementById('gate-msg')?.textContent, bs: me.botStatus, pos: me.hero.pos, kills: w.stats.kills, room: document.getElementById('room-name')?.textContent, mode: me.mode };
      });
      const hm = await H.evaluate(() => ({ mate: document.getElementById('hud-mate')?.innerText, mode: window.__game.world.players.find(p => p.isLocal).mode, pos: window.__game.world.hero.pos }));
      if (o.bs) seen.bots.add(o.bs); if (/Așteaptă colegul/.test(o.gate || '')) seen.gateHud = true; if (/Așteaptă colegul/.test(o.bs || '')) seen.gateBot = true; if (o.st) seen.status.add(o.st); if (o.gate) seen.gate.add(o.gate); if (hm.mate) seen.mate.add(hm.mate.replace(/\s+/g, ' ').slice(0, 90)); if (o.room) seen.room.add(o.room);
      seen.kills = Math.max(seen.kills, o.kills); seen.moved = Math.max(seen.moved, Math.hypot(o.pos.x - gStart.x, o.pos.y - gStart.y));
      seen.hostMoved = Math.max(seen.hostMoved, Math.hypot(hm.pos.x - hStart.x, hm.pos.y - hStart.y));
      if (!shotDone && o.st && seen.kills > 0) { await shot(G, 't7-guest-auto-fighting'); shotDone = true; }
      if (!gateShot && (seen.gateHud || seen.gateBot)) { await shot(G, 't7-guest-waits-for-mate'); await shot(H, 't7-host-sees-guest-auto'); gateShot = true; }
      if (gateShot && seen.kills > 0) break;
      await sleep(1000);
    }
    const hostMode = await H.evaluate(() => window.__game.world.players.find(p => p.isLocal).mode);
    check('t7: gazda rămâne Manual și nu s-a mișcat singură', hostMode === 'manual' && seen.hostMoved < 5, `mod=${hostMode}, deplasare ${seen.hostMoved.toFixed(0)}u`);
    check('t7: invitatul (Auto-dungeon) navighează singur (fără input)', seen.moved > 100, `deplasare maximă ${seen.moved.toFixed(0)}u; camere: ${[...seen.room].join(' | ')}`);
    check('t7: invitatul luptă singur (inamici învinși)', seen.kills > 0, `kills=${seen.kills}`);
    check('t7: statusul botului apare în HUD (#mode-st)', seen.status.size > 0, [...seen.status].slice(0, 6).join(' | '));
    check('t7: gazda vede modul/statusul colegului în panoul „Coleg”', [...seen.mate].some(t => /Auto-dungeon/i.test(t)), [...seen.mate].slice(0, 2).join(' | '));
    check('t7: statusul botului există în lume (botStatus al invitatului)', seen.bots.size > 0, [...seen.bots].slice(0, 8).join(' | '));
    check('t7: la poartă botul invitatului raportează „Așteaptă colegul” (botStatus, vizibil gazdei în panoul Coleg)', seen.gateBot || [...seen.mate].some(t => /Așteaptă colegul/.test(t)), `botStatus=${seen.gateBot}`);
    check('t7: HUD-ul invitatului (#gate-msg) afișează „Așteaptă colegul” când e la poartă', seen.gateHud, [...seen.gate].join(' | ') || 'gol');
    await H.evaluate(() => 0);
    const gHud = await G.evaluate(() => ({ on: document.querySelector('.mbtn.on')?.dataset.m, mate: document.getElementById('hud-mate')?.innerText.replace(/\s+/g, ' ') }));
    check('t7: HUD-ul invitatului marchează butonul propriu „Auto-dungeon” și panoul Coleg îl arată pe gazdă', gHud.on === 'auto_dungeon' && /GAZDA/i.test(gHud.mate || ''), `buton activ=${gHud.on}; panou Coleg="${gHud.mate}"`);
    await ctxA.close(); await ctxB.close();
  });

  // ═════════ T8: preluarea controlului la boss ═════════
  await run('t8', 'Preluarea controlului în timpul bossului', async () => {
    const ctx = await newCtx(browser);
    const P = track(await ctx.newPage(), 'P');
    await openLobby(P, URL_WS, 'Solo');
    await P.click('#lb-solo');
    await waitFor(P, () => window.__game.started === true);
    await P.evaluate(() => window.__game.debug.god('all'));
    await P.click('.mbtn[data-m="auto_dungeon"]');
    await waitFor(P, () => window.__game.world.players.find(p => p.isLocal).mode === 'auto_dungeon');
    await P.evaluate(() => window.__game.debug.skipTo('boss'));
    await waitFor(P, () => window.__game.world.enemies.some(e => e.kind === 'boss' && e.alive), null, 30000);
    await sleep(2500);
    await shot(P, 't8-boss-auto');
    const mode0 = await P.evaluate(() => ({ mode: window.__game.world.players.find(p => p.isLocal).mode, st: document.getElementById('mode-st')?.textContent }));
    const hudP = P.waitForFunction(() => /Ai preluat controlul/.test(document.getElementById('hud-msg')?.textContent || ''), null, { timeout: 8000, polling: 30 }).then(() => true).catch(() => false);
    const manualP = P.waitForFunction(() => window.__game.world.players.find(p => p.isLocal).mode === 'manual', null, { timeout: 8000, polling: 30 }).then(() => Date.now()).catch(() => 0);
    const tKey = Date.now();
    await P.keyboard.down('a');
    const [hud, tManual] = await Promise.all([hudP, manualP]);
    await shot(P, 't8-takeover');
    await sleep(400); await P.keyboard.up('a');
    const after = await P.evaluate(() => ({ on: document.querySelector('.mbtn.on')?.dataset.m, st: document.getElementById('mode-st')?.textContent, boss: window.__game.world.enemies.some(e => e.kind === 'boss' && e.alive) }));
    check('t8: înainte de tastă — modul era Auto-dungeon, bossul viu', mode0.mode === 'auto_dungeon' && after.boss, JSON.stringify(mode0));
    check('t8: tasta A (real) → modul devine Manual imediat', tManual > 0 && tManual - tKey < 3000 && after.on === 'manual', `după ${tManual ? tManual - tKey : '-'} ms; buton activ=${after.on}`);
    check('t8: HUD arată „Ai preluat controlul”', hud);
    await ctx.close();
  });

  await run('t8b', 'Preluarea controlului la boss — INVITAT în duo (HUD propriu)', async () => {
    const ctxA = await newCtx(browser), ctxB = await newCtx(browser);
    const { H, G } = await newPair(ctxA, ctxB, URL_WS);
    await H.evaluate(() => window.__game.debug.god('all'));
    await G.click('.mbtn[data-m="auto_dungeon"]');
    await waitFor(G, () => window.__game.world.players.find(p => p.isLocal).mode === 'auto_dungeon');
    await H.evaluate(() => window.__game.debug.skipTo('boss'));
    await waitFor(G, () => window.__game.world.enemies.some(e => e.kind === 'boss' && e.alive), null, 30000);
    await sleep(2500);
    const hudP = G.waitForFunction(() => /Ai preluat controlul/.test(document.getElementById('hud-msg')?.textContent || ''), null, { timeout: 8000, polling: 30 }).then(() => true).catch(() => false);
    const manualP = G.waitForFunction(() => window.__game.world.players.find(p => p.isLocal).mode === 'manual', null, { timeout: 8000, polling: 30 }).then(() => true).catch(() => false);
    await G.keyboard.down('a');
    const [hud, man] = await Promise.all([hudP, manualP]);
    await sleep(600);
    const btn = await G.evaluate(() => document.querySelector('.mbtn.on')?.dataset.m);
    await shot(G, 't8b-guest-takeover'); await G.keyboard.up('a');
    check('t8b: invitat — tasta A → modul devine Manual (lume)', man);
    check('t8b: invitat — HUD arată „Ai preluat controlul”', hud);
    check('t8b: invitat — butonul de mod din HUD-ul propriu devine „Manual”', btn === 'manual', `buton activ=${btn}`);
    await ctxA.close(); await ctxB.close();
  });

  // ═════════ T10: serii ═════════
  await run('t10', 'Serie de 3 expediții + „Oprește după această expediție” într-o serie de 5', async () => {
    const ctxA = await newCtx(browser), ctxB = await newCtx(browser);
    const { H, G } = await newPair(ctxA, ctxB, URL_WS);
    const both = [H, G];
    const serieTxt = p => p.evaluate(() => document.getElementById('series-box')?.innerText || document.querySelector('#screen .ser')?.innerText || '');
    const win = async () => { await H.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); }); for (const p of both) await waitFor(p, () => window.__game.world.phase === 'victory', null, 30000); };
    // victorie introductivă ca să apară „Propune seria”
    await win(); await sleep(1500);
    await H.waitForSelector('#sel-n', { timeout: 10000 });
    await H.selectOption('#sel-n', '3');
    await H.click('#b-spropose');
    await G.waitForSelector('#screen #b-sacc', { timeout: 15000 });
    check('t10: invitatul vede propunerea „Acceptă” (serie de 3)', /3/.test(await serieTxt(G)), (await serieTxt(G)).replace(/\s+/g, ' '));
    await shot(G, 't10-guest-propose');
    await G.click('#screen #b-sacc');
    for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory' && window.__game.series && window.__game.series.active, null, 30000);
    const idxSeen = [];
    for (let i = 1; i <= 3; i++) {
      await waitFor(H, k => window.__game.series.index === k && window.__game.world.phase !== 'victory', i, 40000);
      await sleep(1200);
      const hud = await H.evaluate(() => document.getElementById('series-box')?.innerText || '');
      idxSeen.push(hud.replace(/\s+/g, ' ').trim());
      check(`t10: HUD arată „Expediția ${i} din 3”`, new RegExp(`Expediția ${i} din 3`).test(hud), hud.replace(/\s+/g, ' ').trim());
      if (i === 1) await shot(H, 't10-exp1-hud');
      await win();
      if (i < 3) { await sleep(1500); await shot(H, `t10-after-exp${i}`); }
    }
    await sleep(2500);
    const s3 = await H.evaluate(() => JSON.parse(JSON.stringify(window.__game.series)));
    await shot(H, 't10-after-exp3');
    // așteaptă > pauza de 8 s ca să fim siguri că nu pornește a 4-a
    await sleep(14000);
    const fin = await Promise.all(both.map(p => p.evaluate(() => ({ phase: window.__game.world.phase, series: JSON.parse(JSON.stringify(window.__game.series)), gen: window.__game.world.gen, txt: document.querySelector('#screen .ser')?.innerText || '' }))));
    check('t10: după a 3-a expediție seria se încheie („completed”), nu mai pornește a 4-a', s3.ended === 'completed' && fin.every(f => f.phase === 'victory' && f.series.index === 3 && !f.series.active), `ended=${fin[0].series.ended}, index=${fin[0].series.index}, faza=${fin[0].phase}, text="${fin[0].txt.replace(/\s+/g, ' ')}"`);
    // serie de 5 + oprire
    await H.click('#b-r');
    for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory', null, 30000);
    await win(); await sleep(1500);
    await H.waitForSelector('#sel-n', { timeout: 10000 });
    await H.selectOption('#sel-n', '5'); await H.click('#b-spropose');
    await G.waitForSelector('#b-sacc', { timeout: 15000 }); await G.click('#screen #b-sacc');
    for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory' && window.__game.series.active && window.__game.series.total === 5, null, 30000);
    await waitFor(H, () => window.__game.series.index === 1 && window.__game.world.phase !== 'victory', null, 30000);
    await win();
    await waitFor(H, () => window.__game.series.index === 2 && window.__game.world.phase !== 'victory', null, 40000);
    await sleep(1500);
    check('t10: serie de 5 — HUD „Expediția 2 din 5”', /Expediția 2 din 5/.test(await serieTxt(H)), (await serieTxt(H)).replace(/\s+/g, ' '));
    await G.waitForSelector('#b-sstop-hud, #screen #b-sstop', { timeout: 8000 });
    await G.click('#b-sstop-hud, #screen #b-sstop');
    await waitFor(H, () => window.__game.series.stopAfterCurrent === true, null, 10000);
    const hudStop = await serieTxt(H);
    check('t10: după clic „Oprește…” HUD spune că se oprește după aceasta', /se oprește după aceasta/.test(hudStop) && /Expediția 2 din 5/.test(hudStop), hudStop.replace(/\s+/g, ' '));
    await shot(H, 't10-stop-requested');
    await win(); await sleep(13000);
    const fin2 = await Promise.all(both.map(p => p.evaluate(() => ({ phase: window.__game.world.phase, series: JSON.parse(JSON.stringify(window.__game.series)) }))));
    check('t10: seria de 5 s-a oprit exact după expediția 2 (ended=stopped, fără expediția 3)', fin2.every(f => f.phase === 'victory' && f.series.ended === 'stopped' && f.series.index === 2), JSON.stringify(fin2[0].series));
    await shot(H, 't10-stopped-after-2');
    await ctxA.close(); await ctxB.close();
  });

  // ═════════ T4 + T5(partea 1) ═════════
  let ctxP = null, ctxQ = null;
  await run('t4', 'Ciclul complet loot → echipare → refugiu → efect (gazdă și invitat, Node)', async () => {
    ctxP = await newCtx(browser); ctxQ = await newCtx(browser);
    const { H, G } = await newPair(ctxP, ctxQ, URL_WS, ['Flavia', 'Marcus']);
    const both = [H, G];
    const base = { H: await castAndRead(H), G: await castAndRead(G) };
    note(`T4 baza: H Q=${base.H.hudQ} E=${base.H.hudE} boltCdMax=${base.H.boltCdMax?.toFixed(2)} sigiliu=${base.H.sealMax?.toFixed(2)}; G Q=${base.G.hudQ} E=${base.G.hudE} boltCdMax=${base.G.boltCdMax?.toFixed(2)} sigiliu=${base.G.sealMax?.toFixed(2)}`);
    const p0 = { H: await prof(H), G: await prof(G) };
    check('t4: gazda și invitatul au personaje diferite (charId)', p0.H.charId !== p0.G.charId, `${p0.H.charId} / ${p0.G.charId}`);
    // victoria 1
    await victory(H, both, 1);
    const r1 = { H: await rewardText(H), G: await rewardText(G) };
    await shot(H, 't4-loot1-host'); await shot(G, 't4-loot1-guest');
    const v1 = { H: await prof(H), G: await prof(G) };
    for (const [k, t] of Object.entries(r1)) {
      const p = v1[k];
      check(`t4: victoria 1 (${k === 'H' ? 'gazdă' : 'invitat'}) — ecranul de pradă arată obiect + efect + XP + comparație`, p.inventory.length >= 1 && /prada ta/i.test(t) && /XP/.test(t) && /—/.test(t) && /(Echipat|→|Slotul|Nicio schimbare|Ar înlocui)/i.test(t), t.replace(/\s+/g, ' ').slice(0, 260));
    }
    check('t4: o recompensă pe jucător după victoria 1 (claimed=1)', v1.H.claimed.length === 1 && v1.G.claimed.length === 1, `H ${v1.H.claimed} | G ${v1.G.claimed}`);
    // expediția 2 + victoria 2
    await G.click('#b-next');
    for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory', null, 30000);
    await victory(H, both, 2);
    for (const p of both) await p.waitForSelector('[data-equip]', { timeout: 10000 }).catch(() => {});
    const r2 = { H: await rewardText(H), G: await rewardText(G) };
    await shot(H, 't4-loot2-host'); await shot(G, 't4-loot2-guest');
    const v2 = { H: await prof(H), G: await prof(G) };
    const afterEq = {};
    for (const [k, page] of [['H', H], ['G', G]]) {
      const who = k === 'H' ? 'gazda' : 'invitatul';
      const newItem = v2[k].inventory.find(i => !v1[k].inventory.some(j => j.id === i.id));
      const btn = await page.$('[data-equip]');
      check(`t4: ${who} — ecranul de pradă 2 arată obiectul nou, efectul și comparația „→” cu butonul „Echipează”`, !!newItem && !!btn && /→|Nicio schimbare|Inactiv/.test(r2[k]) && /Ar înlocui|gol/.test(r2[k]), r2[k].replace(/\s+/g, ' ').slice(0, 300));
      if (btn) {
        const id = await page.getAttribute('[data-equip]', 'data-equip');
        await page.dblclick('[data-equip]').catch(() => {}); // clic repetat intenționat
        await waitFor(page, i => Object.values(window.__game.profileService.profile.equipped).includes(i), id).catch(() => {});
      }
      afterEq[k] = await prof(page);
      check(`t4: ${who} — „Echipează” (clic dublu) schimbă echipamentul, fără obiecte noi`, !!newItem && Object.values(afterEq[k].equipped).includes(newItem.id) && afterEq[k].inventory.length === v2[k].inventory.length, `echipat: ${JSON.stringify(afterEq[k].equipped)} inv ${v2[k].inventory.length}→${afterEq[k].inventory.length}`);
    }
    // refugiu
    for (const [k, page] of [['H', H], ['G', G]]) {
      const who = k === 'H' ? 'gazda' : 'invitatul';
      await page.dblclick('#b-refuge');
      await page.waitForSelector('#refuge', { state: 'visible' });
      await sleep(500);
      const eqNames = Object.values(afterEq[k].equipped).map(id => afterEq[k].inventory.find(i => i.id === id).name);
      const slotTxt = await page.evaluate(() => [...document.querySelectorAll('#refuge .slot')].map(s => s.innerText.replace(/\s+/g, ' ')).join(' | '));
      check(`t4: ${who} — Refugiul arată obiectele echipate în sloturi`, eqNames.every(n => slotTxt.includes(n)), `${slotTxt.slice(0, 200)}`);
      await shot(page, `t4-refuge-${k === 'H' ? 'host' : 'guest'}`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#refuge', { state: 'hidden' });
    }
    // reapasă butoanele de mai multe ori: nicio recompensă nouă
    const c0 = { H: await prof(H), G: await prof(G) };
    // pornește următoarea expediție
    await H.click('#b-next');
    for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory', null, 30000);
    await sleep(800);
    const eff = { H: await castAndRead(H), G: await castAndRead(G) };
    await shot(H, 't4-effect-host'); await shot(G, 't4-effect-guest');
    for (const k of ['H', 'G']) {
      const who = k === 'H' ? 'gazda' : 'invitatul';
      const eqItems = Object.values(afterEq[k].equipped).map(id => afterEq[k].inventory.find(i => i.id === id));
      const parts = []; let okW = true, okH = true;
      for (const it of eqItems) {
        if (it.base === 'spark_talisman') { okW = okW && eff[k].boltCdMax < base[k].boltCdMax - 0.01; okH = okH && eff[k].hudQ !== base[k].hudQ && /gear/.test(eff[k].hudQgear); parts.push(`Fulger HUD ${base[k].hudQ}→${eff[k].hudQ} (lume ${base[k].boltCdMax?.toFixed(2)}→${eff[k].boltCdMax?.toFixed(2)})`); }
        else if (it.base === 'soot_talisman') { okW = okW && eff[k].sealMax > base[k].sealMax + 0.01; okH = okH && eff[k].hudE !== base[k].hudE && /gear/.test(eff[k].hudEgear); parts.push(`Sigiliu HUD ${base[k].hudE}→${eff[k].hudE} (lume ${base[k].sealMax?.toFixed(2)}→${eff[k].sealMax?.toFixed(2)})`); }
        else parts.push(`${it.base} ${JSON.stringify(it.stats)} gear=${JSON.stringify(eff[k].gear)} (inel — fără probă dedicată)`);
      }
      const talismans = eqItems.filter(i => i.slot === 'talisman');
      const det = `${talismans.map(i => i.name).join(',')}: ${parts.join('; ')}`;
      check(`t4: ${who} — efectul se vede în lume (boltCdMax / durata sigiliului pus cu E)`, talismans.length > 0 && okW, det);
      check(`t4: ${who} — efectul se vede în HUD-ul propriu (Q/E, clasa „gear”)`, talismans.length > 0 && okH, det);
    }
    // anti-dublare: reîncărcare pagină invitat + reconectare + gazdă dublu-clic
    const cl = { H: c0.H.claimed.length, G: c0.G.claimed.length };
    await G.reload();
    await waitFor(G, () => !!window.__game?.profileService?.profile, null, 30000);
    await G.click('#b-start');
    if (await G.$('#lb-resume')) { await G.click('#lb-resume'); await waitFor(G, () => window.__game.started === true); }
    await sleep(2500);
    const c1 = { H: await prof(H), G: await prof(G) };
    check('t4: reîncărcarea paginii + reconectarea nu adaugă obiecte/recompense', c1.G.claimed.length === cl.G && c1.G.inventory.length === c0.G.inventory.length && c1.H.inventory.length === c0.H.inventory.length && c1.H.claimed.length === cl.H, `G claimed ${cl.G}→${c1.G.claimed.length}, inv ${c0.G.inventory.length}→${c1.G.inventory.length}; H inv ${c0.H.inventory.length}→${c1.H.inventory.length}`);
    check('t4: două victorii → exact două recompense per jucător', c1.H.claimed.length === 2 && c1.G.claimed.length === 2, `H ${c1.H.claimed.length}, G ${c1.G.claimed.length}`);
    snap = { H: c1.H, G: c1.G };
  });

  // ═════════ T5: persistență ═════════
  await run('t5', 'Persistență: închide și redeschide pagini; repornește serverul', async () => {
    if (!snap.H) { check('t5: precondiție (T4 a rulat)', false, 'rulează t4 înainte'); return; }
    const sig = p => ({ charId: p.charId, inv: p.inventory.map(i => i.id).sort(), eq: p.equipped, claimed: [...p.claimed].sort(), level: p.level, xp: p.xp });
    const reopen = async (label) => {
      for (const c of [ctxP, ctxQ]) for (const pg of c.pages()) await pg.close().catch(() => {});
      const out = {};
      for (const [k, c] of [['H', ctxP], ['G', ctxQ]]) {
        const pg = track(await c.newPage(), 'r' + k);
        await pg.goto(URL_WS);
        await waitFor(pg, () => !!window.__game?.profileService?.profile, null, 30000);
        out[k] = { page: pg, p: await prof(pg) };
      }
      const sH = JSON.stringify(sig(out.H.p)), sG = JSON.stringify(sig(out.G.p));
      check(`t5 (${label}): gazda își regăsește personajul și lootul`, sH === JSON.stringify(sig(snap.H)), sH.slice(0, 160));
      check(`t5 (${label}): invitatul își regăsește personajul și lootul`, sG === JSON.stringify(sig(snap.G)), sG.slice(0, 160));
      const shared = out.H.p.inventory.filter(i => out.G.p.inventory.some(j => j.id === i.id));
      check(`t5 (${label}): profilele nu sunt amestecate`, out.H.p.charId !== out.G.p.charId && shared.length === 0 && out.H.p.name !== out.G.p.name, `nume ${out.H.p.name}/${out.G.p.name}, obiecte comune ${shared.length}`);
      await out.H.page.click('#b-start'); await out.H.page.waitForSelector('#lb-refuge'); await out.H.page.click('#lb-refuge');
      await out.H.page.waitForSelector('#refuge', { state: 'visible' }); await sleep(500);
      await shot(out.H.page, `t5-${label}-refuge-host`);
      const txt = await out.H.page.evaluate(() => document.getElementById('refuge').innerText.replace(/\s+/g, ' '));
      check(`t5 (${label}): Refugiul gazdei arată numele și echipamentul ei`, txt.includes(snap.H.name) && Object.values(snap.H.equipped).every(id => txt.includes(snap.H.inventory.find(i => i.id === id).name)), txt.slice(0, 160));
      return out;
    };
    await reopen('pagini redeschise');
    await stopServer(); await startServer(dataDir);
    await reopen('server repornit');
  });
  for (const c of [ctxP, ctxQ]) if (c) await c.close().catch(() => {});

  // ═════════ T6: reborn ═════════
  await run('t6', 'Reborn treapta 1 și 2 (?xp=fast)', async () => {
    const ctxA = await newCtx(browser), ctxB = await newCtx(browser);
    const H = track(await ctxA.newPage(), 'H6'), G = track(await ctxB.newPage(), 'G6');
    const url = URL_WS + '?xp=fast';
    const code = await createMatch(H, url, 'Rebornul');
    await joinMatch(G, url, 'Martorul', code);
    await waitFor(H, () => window.__game.world.players.length === 2);
    const both = [H, G];
    // refugiu din meniul de pauză nu există în joc; condițiile înainte de victorie: din lobby, într-o pagină separată (același personaj)
    const H0 = track(await ctxA.newPage(), 'H6lobby');
    await H0.goto(url); await waitFor(H0, () => !!window.__game?.profileService?.profile, null, 30000);
    await H0.click('#b-start'); await H0.waitForSelector('#lb-refuge'); await H0.click('#lb-refuge'); await H0.waitForSelector('#refuge', { state: 'visible' });
    await sleep(600);
    const cond0 = await H0.evaluate(() => document.querySelector('#refuge .reasons')?.innerText.replace(/\s+/g, ' ') || '');
    check('t6: înainte de condiții, refugiul arată motivele (nivel 5, bossul)', /nivelul 5/.test(cond0) && /Turnător/.test(cond0), cond0);
    await shot(H0, 't6-conditions-unmet');
    await H0.close();
    const doReborn = async (n) => {
      await victory(H, both, n);
      await sleep(1000);
      const pre = { H: await prof(H), G: await prof(G) };
      await H.click('#b-refuge'); await H.waitForSelector('#refuge', { state: 'visible' }); await sleep(500);
      const condTxt = await H.evaluate(() => [...document.querySelectorAll('#refuge .sec')].find(s => /Reborn/.test(s.querySelector('h3')?.textContent || ''))?.innerText.replace(/\s+/g, ' '));
      check(`t6 (treapta ${n}): condițiile îndeplinite — apare butonul „Reborn…”`, !!(await H.$('[data-act="reborn"]')) && pre.H.level >= 5 && pre.H.ascensionBossWins >= 1, `nivel ${pre.H.level}, victorii asc. ${pre.H.ascensionBossWins}; ${condTxt.slice(0, 120)}`);
      await H.click('[data-act="reborn"]');
      await H.waitForSelector('#refuge .confirm', { timeout: 5000 });
      const conf = await H.evaluate(() => document.querySelector('#refuge .confirm').innerText.replace(/\s+/g, ' '));
      await shot(H, `t6-r${n}-preview`);
      check(`t6 (treapta ${n}): preview-ul afișează nivel 1, +1 reborn, echipament păstrat, rune`, /nivelul 1/.test(conf) && new RegExp(`vei avea ${n}`).test(conf) && /păstrezi/.test(conf) && (n === 1 ? /rună magică PERMANENTĂ/.test(conf) : /cealaltă rună/.test(conf)), conf.slice(0, 380));
      let chosen;
      if (n === 1) {
        const opts = await H.$$eval('[data-rune]', els => els.map(e => e.dataset.rune));
        check('t6 (treapta 1): runa se alege între 2 opțiuni, confirmarea e blocată până la alegere', opts.length === 2 && await H.$eval('[data-act="confirm"]', b => b.disabled), opts.join(','));
        chosen = 'explosive_seal';
        await H.click('[data-rune="explosive_seal"]');
      } else {
        chosen = 'chain_bolt'; // cealaltă
        check('t6 (treapta 2): runa rămasă e deblocată automat (fără alegere)', (await H.$$('[data-rune]')).length === 0);
      }
      await H.waitForSelector('[data-act="confirm"]:not([disabled])');
      await H.dblclick('[data-act="confirm"]');
      await waitFor(H, k => window.__game.profileService.profile.rebirths >= k, n, 15000);
      await sleep(1500);
      const post = { H: await prof(H), G: await prof(G) };
      await shot(H, `t6-r${n}-done`);
      check(`t6 (treapta ${n}): dublu clic → un singur reborn`, post.H.rebirths === n && post.H.rebornRequests.length === pre.H.rebornRequests.length + 1, `rebirths ${pre.H.rebirths}→${post.H.rebirths}, cereri ${pre.H.rebornRequests.length}→${post.H.rebornRequests.length}`);
      check(`t6 (treapta ${n}): nivel 1, XP 0, echipament și inventar păstrate`, post.H.level === 1 && post.H.xp === 0 && JSON.stringify(post.H.equipped) === JSON.stringify(pre.H.equipped) && post.H.inventory.length === pre.H.inventory.length, `nivel ${pre.H.level}→${post.H.level}, inv ${pre.H.inventory.length}→${post.H.inventory.length}`);
      check(`t6 (treapta ${n}): runa permanentă ${chosen} deblocată`, post.H.permanentRunes.includes(chosen) && post.H.permanentRunes.length === n, JSON.stringify(post.H.permanentRunes));
      const ign = p => { const q = JSON.parse(JSON.stringify(p)); return JSON.stringify(q); };
      check(`t6 (treapta ${n}): profilul invitatului rămâne neschimbat de rebornul gazdei`, ign(pre.G) === ign(post.G) && post.G.rebirths === 0, `G nivel ${post.G.level}, rebirths ${post.G.rebirths}`);
      // expediția următoare: rune permanente active
      await H.keyboard.press('Escape'); await H.waitForSelector('#refuge', { state: 'hidden' });
      await H.click('#b-next');
      for (const p of both) await waitFor(p, () => window.__game.world.phase !== 'victory', null, 30000);
      await sleep(1500);
      const act = await H.evaluate(() => ({ runes: window.__game.world.players.find(p => p.isLocal).runes, hud: document.getElementById('runes')?.innerText, q: document.getElementById('sk-q')?.className, e: document.getElementById('sk-e')?.className }));
      await shot(H, `t6-r${n}-next-expedition`);
      check(`t6 (treapta ${n}): runa permanentă e activă în expediția următoare`, post.H.permanentRunes.every(r => act.runes.includes(r)), `runes=${JSON.stringify(act.runes)} HUD="${(act.hud || '').replace(/\s+/g, ' ')}" Q:${act.q} E:${act.e}`);
    };
    await doReborn(1);
    await doReborn(2);
    await ctxA.close(); await ctxB.close();
  });

  // ═════════ T2: fișierul publicat (file://) ═════════
  const fileUrl = 'file://' + PUB;
  await run('t2', 'Co-op minim pe fișierul publicat (file://, BroadcastChannel, două file în același context — FĂRĂ internet)', async () => {
    check('t2: fișierul publicat există', fs.existsSync(PUB), PUB);
    const ctx = await newCtx(browser);
    const H = track(await ctx.newPage(), 'H-file'), G = track(await ctx.newPage(), 'G-file');
    const code = await createMatch(H, fileUrl, 'GazdaFile');
    const net = await H.evaluate(() => document.querySelector('#lobby .net')?.textContent || document.body.innerText.match(/Rețea:[^\n]*/)?.[0] || '');
    note(`T2 rețea declarată în lobby: "${net.trim()}" (BroadcastChannel local, nu internet)`);
    await joinMatch(G, fileUrl, 'InvitatFile', code);
    await waitFor(H, () => window.__game.world.players.length === 2);
    await waitFor(G, () => window.__game.world.players.length === 2);
    await coopMinimal('t2 file://', H, G, 't2-file');
    await ctx.close();
  });

  // ═════════ T3: suliță ═════════
  await run('t3', 'Proba originală a suliței (fișierul publicat, solo): lovitură exclusiv la retur', async () => {
    const ctx = await newCtx(browser);
    const P = track(await ctx.newPage(), 'P-file');
    await openLobby(P, fileUrl, 'Suliță');
    await P.click('#lb-solo');
    await waitFor(P, () => window.__game.started === true);
    await P.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
    await sleep(800);
    const H0 = await P.evaluate(() => ({ x: window.__game.world.hero.pos.x, y: window.__game.world.hero.pos.y }));
    const T = { x: H0.x + 170, y: H0.y };
    await P.evaluate(t => window.__game.debug.spawn('grunt', t.x, t.y, true), T);
    await waitFor(P, () => window.__game.world.enemies.some(e => e.kind === 'grunt' && e.maxHp >= 400));
    await sleep(500);
    let tid = null;
    const getE = () => P.evaluate(id => { const w = window.__game.world; const e = id == null ? w.enemies.find(x => x.kind === 'grunt' && x.maxHp >= 400) : w.enemyById(id); return e && { id: e.id, hp: e.hp, maxHp: e.maxHp, r: e.radius, x: e.pos.x, y: e.pos.y, spear: w.spear.state, sx: w.spear.pos.x, sy: w.spear.pos.y, hx: w.hero.pos.x, hy: w.hero.pos.y, ret: w.stats.returnHits, alive: e.alive, n: w.enemies.filter(x => x.alive).length }; }, tid);
    const e0 = await getE(); tid = e0 && e0.id;
    check('t3: ținta pasivă a apărut, viață plină, sulița în mână', !!e0 && e0.hp === e0.maxHp && e0.spear === 'held', JSON.stringify(e0));
    // 1. Aruncare pe lângă țintă (aim decalat lateral), mouse real
    const H1 = { x: e0.hx, y: e0.hy };
    const aim = { x: H1.x + 330, y: H1.y + 170 };
    for (let i = 0; i < 3; i++) {
      const c = await P.evaluate(a => window.__game.toCanvas(a.x, a.y), aim);
      await P.mouse.move(c.x, c.y); await sleep(900);
    }
    const c = await P.evaluate(a => window.__game.toCanvas(a.x, a.y), aim);
    await P.mouse.click(c.x, c.y, { button: 'right' });
    await waitFor(P, () => ['embedded', 'returning', 'held'].includes(window.__game.world.spear.state) && window.__game.world.spear.state !== 'held', null, 10000).catch(() => {});
    await sleep(1500);
    const e1 = await getE();
    await shot(P, 't3-1-thrown-past');
    const distSeg = (p, a, b) => { const abx = b.x - a.x, aby = b.y - a.y; const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / (abx * abx + aby * aby))); return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby)); };
    const S = { x: e1.sx, y: e1.sy };
    const throwMiss = distSeg(T, { x: H1.x, y: H1.y }, S);
    check('t3: aruncarea trece pe lângă țintă (sulița înfiptă, distanță traseu–țintă > rază), ținta neatinsă', e1.spear === 'embedded' && throwMiss > e1.r + 12 + 8 && e1.hp === e1.maxHp, `stare=${e1.spear}, distanță min ${throwMiss.toFixed(0)}u (rază țintă ${e1.r}+12), hp ${e1.hp}/${e1.maxHp}`);
    // 2. Deplasare laterală: eroul merge pe prelungirea S→T (k=2)
    let reached = false, e2 = null, segMiss = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      const eT = await getE(); const Tl = { x: eT.x, y: eT.y };
      const k = 2.0;
      const Hn = { x: S.x + k * (Tl.x - S.x), y: S.y + k * (Tl.y - S.y) };
      reached = await walkTo(P, Hn, 16, 30000);
      await sleep(1200);
      e2 = await getE();
      segMiss = distSeg({ x: e2.x, y: e2.y }, { x: e2.sx, y: e2.sy }, { x: e2.hx, y: e2.hy });
      if (segMiss < 10 || e2.spear !== 'embedded') break;
    }
    check('t3: după deplasarea laterală ținta e încă neatinsă (sulița rămâne înfiptă)', e2.spear === 'embedded' && e2.hp === e2.maxHp, `erou ${e2.hx.toFixed(0)},${e2.hy.toFixed(0)} (țintă mers ${reached}), stare=${e2.spear}, hp ${e2.hp}/${e2.maxHp}; distanță țintă–traseul de retur ${segMiss.toFixed(0)}u; inamici vii ${e2.n}`);
    await shot(P, 't3-2-moved');
    // 3. Rechemare (clic dreapta) — traseul de retur taie ținta
    const ec = await P.evaluate(t => window.__game.toCanvas(t.x, t.y), { x: e2.x, y: e2.y });
    await P.mouse.move(ec.x, ec.y); await sleep(300);
    const hpTrace = [];
    await P.mouse.click(ec.x, ec.y, { button: 'right' });
    for (let i = 0; i < 25; i++) { await sleep(150); const e = await getE(); if (e) hpTrace.push(`${e.spear}:${e.hp}`); if (e && e.spear === 'held') break; }
    await sleep(500);
    const e3 = await getE();
    await shot(P, 't3-3-recalled');
    check('t3: rechemarea lovește ținta (viață scăzută, returnHits>0) — lovitura vine exclusiv de la retur', !!e3 && e3.hp < e3.maxHp && e3.ret > e0.ret && e1.hp === e1.maxHp && e2.hp === e2.maxHp, `hp ${e0.hp}→${e1.hp}→${e2.hp}→${e3 && e3.hp}; returnHits ${e0.ret}→${e3 && e3.ret} (inamici vii: ${e0.n}→${e3 && e3.n}); scădere ${e3 ? e3.maxHp - e3.hp : '-'} (retur≈24 vs aruncare≈10); traseu: ${hpTrace.slice(0, 12).join(' ')}`);
  });

  // ═════════ rezumat ═════════
  await browser.close();
  await stopServer();
  fs.rmSync(dataDir, { recursive: true, force: true });
  const uniq = [...new Set(errs)];
  check('t11: fără erori JS în pagini (pageerror + console.error) pe tot parcursul', uniq.length === 0, uniq.slice(0, 5).join(' || '));
  console.log('\n' + results.join('\n'));
  console.log(failures === 0 ? '\nVega: toate verificările au trecut.' : `\nVega: ${failures} verificări picate.`);
  process.exit(failures === 0 ? 0 : 1);
})();
