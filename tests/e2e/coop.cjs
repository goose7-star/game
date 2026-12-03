// E2E co-op (Nexus): două sesiuni Chromium independente intră în aceeași partidă prin serverul Node,
// se mișcă din tastatură, lovesc același inamic cu mouse-ul și văd aceeași viață. Apoi: reconectare și
// fluxul gazdă/oaspete peste BroadcastChannel (două file din același context, fără server de joc).
// Rulează: npm run test:e2e:coop   (sau: node tests/e2e/coop.cjs după un build)
const { chromium } = require('playwright');
const { spawn, execSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(__dirname, 'shots');
const PORT = Number(process.env.E2E_PORT || 8791);
const STATIC_PORT = PORT + 1;
let failures = 0;
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(page, fn, arg, timeout = 15000) {
  return page.waitForFunction(fn, arg, { timeout, polling: 100 });
}

/** Titlu → lobby → nume. */
async function openLobby(page, url, name) {
  await page.goto(url);
  await waitFor(page, () => !!window.__game && !!window.__game.session);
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
  return code;
}

async function joinMatch(page, url, name, code) {
  await openLobby(page, url, name);
  await page.fill('#lb-code', code);
  await page.click('#lb-join');
  await waitFor(page, () => window.__game.started === true);
}

const state = page => page.evaluate(() => {
  const g = window.__game, w = g.world;
  return {
    pid: g.pid, code: g.session.code, kind: g.session.kind, status: g.session.status,
    players: w.players.map(p => ({ id: p.id, name: p.name, connected: p.connected, pos: { x: p.hero.pos.x, y: p.hero.pos.y }, local: p.isLocal })),
    enemies: w.enemies.map(e => ({ id: e.id, kind: e.kind, hp: e.hp, maxHp: e.maxHp, pos: { x: e.pos.x, y: e.pos.y } })),
    tick: w.tick,
  };
});

/** Așteaptă până când pozițiile eroilor nu se mai schimbă în ambele pagini (FPS mic în headless). */
async function waitStill(pages, timeout = 8000) {
  const t0 = Date.now();
  let prev = '';
  while (Date.now() - t0 < timeout) {
    const cur = JSON.stringify(await Promise.all(pages.map(p => p.evaluate(() => window.__game.world.players.map(q => [q.id, Math.round(q.hero.pos.x), Math.round(q.hero.pos.y)])))));
    if (cur === prev) return;
    prev = cur;
    await sleep(400);
  }
}

/** Mergi din tastatură spre inamic (după poziția de pe ecran), apoi lovește-l cu clic stânga. */
async function approachAndHit(page, enemyId, clicks = 4) {
  const t0 = Date.now();
  let held = [];
  const setKeys = async keys => {
    for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k);
    for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k);
    held = keys;
  };
  let near = false;
  while (Date.now() - t0 < 20000) {
    const s = await page.evaluate(id => {
      const g = window.__game, w = g.world, e = w.enemyById(id);
      if (!e) return null;
      const h = w.hero;
      return { d: Math.hypot(e.pos.x - h.pos.x, e.pos.y - h.pos.y), hc: g.toCanvas(h.pos.x, h.pos.y), ec: g.toCanvas(e.pos.x, e.pos.y) };
    }, enemyId);
    if (!s) break;
    if (s.d < 75) { near = true; break; }
    const dx = s.ec.x - s.hc.x, dy = s.ec.y - s.hc.y, keys = [];
    if (dx > 12) keys.push('d'); else if (dx < -12) keys.push('a');
    if (dy > 8) keys.push('s'); else if (dy < -8) keys.push('w');
    await setKeys(keys);
    await sleep(60);
  }
  await setKeys([]); if (process.env.DBG) console.log("DBG near", near, await page.evaluate(id => { const g=window.__game,e=g.world.enemyById(id),h=g.world.hero; return JSON.stringify({e:e&&e.pos,h:h.pos,ph:g.world.phase,own:g.world.players.length}); }, enemyId));
  for (let i = 0; i < clicks; i++) {
    const ec = await page.evaluate(id => { const g = window.__game, e = g.world.enemyById(id); return e ? g.toCanvas(e.pos.x, e.pos.y) : null; }, enemyId);
    if (!ec) break;
    await page.mouse.move(ec.x, ec.y - 10);
    await page.mouse.down(); await sleep(40); await page.mouse.up();
    await sleep(380);
  }
  return near;
}

function staticServer(dir, port) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
      fs.readFile(p.endsWith(path.sep) || p === dir ? path.join(dir, 'index.html') : p, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': p.endsWith('.html') || !path.extname(p) ? 'text/html; charset=utf-8' : 'application/octet-stream' });
        res.end(data);
      });
    });
    srv.listen(port, () => resolve(srv));
  });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!process.env.SKIP_BUILD) {
    // vite build direct (fără tsc): erorile de tip din fișierele altor agenți nu blochează testul de rețea.
    execSync('npx vite build', { cwd: ROOT, stdio: 'ignore' });
  }
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server/index.ts'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CDF_DATA_DIR: fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cdf-coop-')) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', d => { serverLog += d; });
  server.stderr.on('data', d => { serverLog += d; });
  for (let i = 0; i < 100 && !/localhost/.test(serverLog); i++) await sleep(100);
  const URL_WS = `http://localhost:${PORT}/`;
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  let stat;
  try {
    // ───────── WebSocket: două contexte independente ─────────
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const A = await ctxA.newPage(), B = await ctxB.newPage();
    const errs = [];
    for (const p of [A, B]) p.on('pageerror', e => errs.push(String(e)));
    const code = await createMatch(A, URL_WS, 'Gazda');
    check('WS: gazda creează partida, codul apare în lobby', /^[A-Z]{5}$/.test(code), code);
    await A.screenshot({ path: path.join(SHOTS, 'coop-lobby-code.png') });
    await A.click('#lb-enter');
    await waitFor(A, () => window.__game.started === true);
    await joinMatch(B, URL_WS, 'Prieten', code);
    await waitFor(A, () => window.__game.world.players.length === 2);
    await waitFor(B, () => window.__game.world.players.length === 2);
    let sa = await state(A), sb = await state(B);
    check('WS: ambele sesiuni sunt în aceeași partidă, pe WebSocket', sa.code === code && sb.code === code && sa.kind === 'ws' && sb.kind === 'ws' && sa.pid !== sb.pid, `${sa.pid}/${sb.pid}`);

    // Mișcare din tastatură.
    const a0 = sa.players.find(p => p.local).pos, b0 = sb.players.find(p => p.local).pos;
    await Promise.all([
      (async () => { await A.keyboard.down('d'); await sleep(1000); await A.keyboard.up('d'); })(),
      (async () => { await B.keyboard.down('w'); await sleep(1000); await B.keyboard.up('w'); })(),
    ]);
    await waitStill([A, B]);
    sa = await state(A); sb = await state(B);
    const a1 = sa.players.find(p => p.local).pos, b1 = sb.players.find(p => p.local).pos;
    const bSeenByA = sa.players.find(p => p.id === sb.pid).pos, aSeenByB = sb.players.find(p => p.id === sa.pid).pos;
    check('WS: ambii eroi se mișcă din tastatură', Math.hypot(a1.x - a0.x, a1.y - a0.y) > 40 && Math.hypot(b1.x - b0.x, b1.y - b0.y) > 40,
      `A ${Math.hypot(a1.x - a0.x, a1.y - a0.y).toFixed(0)}u, B ${Math.hypot(b1.x - b0.x, b1.y - b0.y).toFixed(0)}u`);
    check('WS: fiecare îl vede pe celălalt unde este', Math.hypot(bSeenByA.x - b1.x, bSeenByA.y - b1.y) < 6 && Math.hypot(aSeenByB.x - a1.x, aSeenByB.y - a1.y) < 6,
      `B: ${JSON.stringify(b1)} vs ${JSON.stringify(bSeenByA)}; A: ${JSON.stringify(a1)} vs ${JSON.stringify(aSeenByB)}`);

    // Același inamic: pasiv, între cei doi eroi; ambii merg la el și lovesc cu mouse-ul.
    await A.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
    await sleep(300);
    const mid = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
    await A.evaluate(m => window.__game.debug.spawn('grunt', m.x, m.y, true), mid);
    await waitFor(A, () => window.__game.world.enemies.some(e => e.kind === 'grunt' && e.maxHp >= 400));
    const enemyId = (await state(A)).enemies.find(e => e.kind === 'grunt' && e.maxHp >= 400).id;
    await waitFor(B, id => !!window.__game.world.enemyById(id), enemyId);
    const [nearA, nearB] = await Promise.all([approachAndHit(A, enemyId), approachAndHit(B, enemyId)]);
    await sleep(1200);
    sa = await state(A); sb = await state(B);
    const ea = sa.enemies.find(e => e.id === enemyId), eb = sb.enemies.find(e => e.id === enemyId);
    check('WS: ambii ajung la inamic', nearA && nearB);
    check('WS: inamicul a pierdut viață și ambii văd aceeași valoare', !!ea && !!eb && ea.hp === eb.hp && ea.hp < ea.maxHp, ea && eb ? `A vede ${ea.hp}/${ea.maxHp}, B vede ${eb.hp}/${eb.maxHp}` : 'inamic lipsă');
    await A.screenshot({ path: path.join(SHOTS, 'coop-host.png') });
    await B.screenshot({ path: path.join(SHOTS, 'coop-guest.png') });

    // Reconectare: B își închide fila și revine (același charId în același context) → același erou.
    const pidB = sb.pid;
    await B.close();
    await waitFor(A, pid => window.__game.world.players.some(p => p.id === pid && !p.connected), pidB);
    check('WS: jucătorul plecat apare deconectat la gazdă', true);
    await A.screenshot({ path: path.join(SHOTS, 'coop-disconnected.png') });
    const B2 = await ctxB.newPage();
    B2.on('pageerror', e => errs.push(String(e)));
    await B2.goto(URL_WS);
    await waitFor(B2, () => !!window.__game && !!window.__game.session);
    await B2.click('#b-start');
    await B2.waitForSelector('#lb-resume', { timeout: 5000 });
    await B2.click('#lb-resume');
    await waitFor(B2, () => window.__game.started === true);
    const sb2 = await state(B2);
    await waitFor(A, pid => window.__game.world.players.some(p => p.id === pid && p.connected), pidB);
    check('WS: „Reia partida” în <30 s reia același erou', sb2.pid === pidB && sb2.code === code, `${pidB} → ${sb2.pid}`);
    check('WS: fără erori JS în pagini', errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctxA.close(); await ctxB.close();

    // ───────── BroadcastChannel: două file în același context, fără server de joc ─────────
    stat = await staticServer(path.join(ROOT, 'dist'), STATIC_PORT);
    const URL_BC = `http://localhost:${STATIC_PORT}/`;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const H = await ctx.newPage(), G = await ctx.newPage();
    const errs2 = [];
    for (const p of [H, G]) p.on('pageerror', e => errs2.push(String(e)));
    const code2 = await createMatch(H, URL_BC, 'Gazda');
    const warn = await H.textContent('#lobby');
    check('BC: lobby-ul avertizează că e mod de test local', /Mod de test local/.test(warn));
    await H.click('#lb-enter');
    await waitFor(H, () => window.__game.started === true);
    await joinMatch(G, URL_BC, 'Oaspete', code2);
    await waitFor(H, () => window.__game.world.players.length === 2);
    let sh = await state(H), sg = await state(G);
    check('BC: oaspetele intră cu codul gazdei', sg.code === code2 && sg.kind === 'bc' && sh.players.length === 2 && sg.pid !== sh.pid, `${code2} ${sh.pid}/${sg.pid}`);
    const g0 = sg.players.find(p => p.local).pos;
    await G.keyboard.down('a'); await sleep(1000); await G.keyboard.up('a');
    await waitStill([H, G]);
    sh = await state(H); sg = await state(G);
    const g1 = sg.players.find(p => p.local).pos, gSeenByH = sh.players.find(p => p.id === sg.pid).pos;
    check('BC: oaspetele se mișcă, gazda îl vede în același loc', Math.hypot(g1.x - g0.x, g1.y - g0.y) > 40 && Math.hypot(gSeenByH.x - g1.x, gSeenByH.y - g1.y) < 6,
      `deplasare ${Math.hypot(g1.x - g0.x, g1.y - g0.y).toFixed(0)}u, diferență ${Math.hypot(gSeenByH.x - g1.x, gSeenByH.y - g1.y).toFixed(1)}u`);
    await H.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
    await sleep(300);
    await H.evaluate(p => window.__game.debug.spawn('grunt', p.x + 90, p.y, true), g1);
    await waitFor(G, () => window.__game.world.enemies.some(e => e.kind === 'grunt' && e.maxHp >= 400));
    const eid = (await state(G)).enemies.find(e => e.kind === 'grunt' && e.maxHp >= 400).id;
    if (process.env.DBG) await H.evaluate(() => { const w = window.__game.serverWorld; window.__ev = []; const o = w.emit.bind(w); w.emit = e => { if (e.type === 'melee' || e.type === 'hit' || e.type === 'immune') window.__ev.push(e.type + ':' + e.pid); o(e); }; });
    await approachAndHit(G, eid, 4);
    await sleep(1500);
    if (process.env.DBG) console.log('DBG4', eid, JSON.stringify(await H.evaluate(() => window.__game.serverWorld.enemies.map(e => ({id:e.id,k:e.kind,hp:e.hp,m:e.maxHp,x:Math.round(e.pos.x),y:Math.round(e.pos.y)})))));
    if (process.env.DBG) console.log('DBG3', JSON.stringify(await H.evaluate(() => window.__ev)));
    if (process.env.DBG) console.log('DBG2', JSON.stringify(await H.evaluate(() => window.__game.serverWorld.players.map(p => ({id:p.id, pos:p.hero.pos, aim:p.hero.aim, mc:p.hero.meleeCd, st:p.spear.state, sk:p.mode, ch:p.choosingMod, cn:p.connected, hp:p.hero.hp})))));
    sh = await state(H); sg = await state(G);
    const eh = sh.enemies.find(e => e.id === eid), eg = sg.enemies.find(e => e.id === eid);
    check('BC: lovitura oaspetelui (presence) e decisă de gazdă, aceeași viață la ambii', !!eh && !!eg && eh.hp === eg.hp && eh.hp < eh.maxHp, eh && eg ? `${eh.hp} / ${eg.hp}` : 'lipsă');
    await H.screenshot({ path: path.join(SHOTS, 'coop-bc-host.png') });
    await G.screenshot({ path: path.join(SHOTS, 'coop-bc-guest.png') });
    check('BC: fără erori JS', errs2.length === 0, errs2.slice(0, 2).join(' | '));
    await ctx.close();
  } catch (e) {
    check('E2E fără excepții', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' '));
  } finally {
    await browser.close();
    server.kill();
    if (stat) stat.close();
  }
  console.log(results.join('\n'));
  console.log(failures === 0 ? '\nE2E co-op: toate verificările au trecut.' : `\nE2E co-op: ${failures} verificări picate.`);
  process.exit(failures === 0 ? 0 : 1);
})();
