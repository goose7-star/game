// E2E progres (Nexus): ciclul complet în browser, pentru gazdă ȘI invitat, pe serverul Node (WebSocket) și pe
// transportul room simulat (BroadcastChannel, profil în localStorage):
//   victorie → ecranul de pradă (o singură recompensă) → a doua victorie: al doilea talisman, cu comparare →
//   „Echipează” → Refugiul arată echipamentul → „Pornește următoarea expediție” → efectul în luptă
//   (Q: reîncărcarea fulgerului / E: durata sigiliului, citite din starea serverului).
// Plus: profilul Node persistă după reîncărcarea paginii, recompensa nu se reaplică.
// Rulează: npm run build && node tests/e2e/progress.cjs   (SKIP_BUILD=1 sare peste build)
const { chromium } = require('playwright');
const { spawn, execSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(__dirname, 'shots');
const PORT = Number(process.env.E2E_PORT || 8795);
const STATIC_PORT = PORT + 1;
let failures = 0;
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });

async function openLobby(page, url, name) {
  await page.goto(url);
  await waitFor(page, () => !!window.__game && !!window.__game.session && !!window.__game.profileService && !!window.__game.profileService.profile);
  await page.click('#b-start');
  await page.waitForSelector('#lb-name', { state: 'visible' });
  await page.fill('#lb-name', name);
}

async function pair(H, G, url, label) {
  await openLobby(H, url, 'Gazda');
  await H.waitForFunction(() => !/se caută/.test(document.querySelector('#lobby .net')?.textContent || ''), null, { timeout: 15000 });
  const storage = await H.textContent('#lb-storage').catch(() => '');
  await H.click('#lb-create');
  await H.waitForSelector('#lobby-code', { timeout: 15000 });
  const code = (await H.textContent('#lobby-code')).trim();
  await H.click('#lb-enter');
  await waitFor(H, () => window.__game.started === true);
  await openLobby(G, url, 'Invitat');
  await G.fill('#lb-code', code);
  await G.click('#lb-join');
  await waitFor(G, () => window.__game.started === true);
  await waitFor(H, () => window.__game.world.players.length === 2);
  return { code, storage };
}

const prof = page => page.evaluate(() => {
  const p = window.__game.profileService.profile;
  return p && { charId: p.charId, level: p.level, xp: p.xp, claimed: [...p.claimed], inv: p.inventory.map(i => ({ id: i.id, base: i.base, slot: i.slot, stats: i.stats })), eq: { ...p.equipped } };
});
const notices = page => page.evaluate(() => window.__rewards || []);
const hookRewards = page => page.evaluate(() => { window.__rewards = []; window.__game.profileService.onReward(n => window.__rewards.push({ id: n.reward.id, applied: n.applied })); });

async function victory(H, pages, n) {
  await H.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
  for (const p of pages) {
    await waitFor(p, () => window.__game.world.phase === 'victory');
    await waitFor(p, k => window.__game.profileService.profile.claimed.length >= k, n);
    await p.waitForSelector('.reward:not(.done)', { timeout: 10000 });
  }
}

/** Efectul în luptă: Q (fulger) și E (sigiliu) aruncate de jucătorul local; valorile vin din snapshot-ul serverului. */
async function castAndRead(page) {
  await page.evaluate(() => { const d = window.__game.debug; d.god('all'); d.clear(); });
  await sleep(300);
  // Ținta fulgerului: un inamic pasiv lângă erou (Q cere o țintă în rază).
  await page.evaluate(() => { const h = window.__game.world.hero; window.__game.debug.spawn('grunt', h.pos.x + 120, h.pos.y, true); });
  await waitFor(page, () => window.__game.world.enemies.some(e => e.kind === 'grunt'));
  await sleep(200);
  const ec = await page.evaluate(() => { const g = window.__game, e = g.world.enemies.find(x => x.kind === 'grunt'); return e ? g.toCanvas(e.pos.x, e.pos.y) : null; });
  if (ec) await page.mouse.move(ec.x, ec.y);
  await sleep(200);
  await page.keyboard.press('q'); await sleep(150); await page.keyboard.press('e');
  await sleep(900);
  return page.evaluate(() => {
    const w = window.__game.world, me = w.players.find(p => p.isLocal);
    const seal = w.hazards.find(z => z.kind === 'seal' && z.owner === me.id);
    return { boltCdMax: me.hero.boltCdMax, sealMax: seal ? seal.maxLife : null, gear: me.loadout && me.loadout.gear };
  });
}

async function cycle(label, H, G, url) {
  const errs = [];
  for (const p of [H, G]) p.on('pageerror', e => errs.push(String(e)));
  const { storage } = await pair(H, G, url, label);
  check(`${label}: lobby-ul arată unde se salvează profilul`, !!storage, storage);
  for (const p of [H, G]) await hookRewards(p);
  const base = { H: await castAndRead(H), G: await castAndRead(G) };
  // 1. Prima victorie: fiecare primește o dată prada lui (talisman, echipat automat).
  await victory(H, [H, G], 1);
  await sleep(2500);
  const nH = await notices(H), nG = await notices(G);
  check(`${label}: prima victorie → gazda și invitatul primesc fiecare recompensa o singură dată`, nH.length === 1 && nG.length === 1 && nH[0].applied && nG[0].applied && nH[0].id !== nG[0].id, `${nH.map(x => x.id)} | ${nG.map(x => x.id)}`);
  await H.screenshot({ path: path.join(SHOTS, `progress-${label}-loot1-host.png`) });
  // 2. Expediția următoare, a doua victorie: al doilea talisman, neechipat, cu comparare + „Echipează”.
  await G.click('#b-next');
  await waitFor(H, () => window.__game.world.phase !== 'victory');
  await victory(H, [H, G], 2);
  for (const [who, page] of [['host', H], ['guest', G]]) {
    await page.waitForSelector('[data-equip]', { timeout: 8000 });
    await page.screenshot({ path: path.join(SHOTS, `progress-${label}-loot2-${who}.png`) });
  }
  const before = { H: await prof(H), G: await prof(G) };
  for (const page of [H, G]) {
    const id = await page.getAttribute('[data-equip]', 'data-equip');
    await page.click('[data-equip]');
    await waitFor(page, i => Object.values(window.__game.profileService.profile.equipped).includes(i), id);
  }
  const after = { H: await prof(H), G: await prof(G) };
  check(`${label}: „Echipează” de pe ecranul de pradă schimbă echipamentul (ambii)`, after.H.eq.talisman !== before.H.eq.talisman && after.G.eq.talisman !== before.G.eq.talisman);
  // 3. Refugiul: deschis din ecranul de victorie, arată echipamentul; tastele de joc blocate.
  await G.click('#b-refuge');
  await G.waitForSelector('#refuge', { state: 'visible' });
  await G.screenshot({ path: path.join(SHOTS, `progress-${label}-refuge-guest.png`) });
  await G.keyboard.press('Escape');
  await G.waitForSelector('#refuge', { state: 'hidden' });
  // 4. „Pornește următoarea expediție” → efectul în luptă.
  await H.click('#b-next');
  for (const p of [H, G]) await waitFor(p, () => window.__game.world.phase !== 'victory');
  await sleep(500);
  const eff = { H: await castAndRead(H), G: await castAndRead(G) };
  for (const k of ['H', 'G']) {
    const tal = after[k].inv.find(i => i.id === after[k].eq.talisman);
    const who = k === 'H' ? 'gazda' : 'invitatul';
    const ok = tal.base === 'spark_talisman'
      ? eff[k].gear.boltCdMul === tal.stats.boltCdMul && eff[k].boltCdMax < base[k].boltCdMax - 0.01 && eff[k].boltCdMax <= base[k].boltCdMax * tal.stats.boltCdMul + 0.05
      : eff[k].gear.sealDurationMul === tal.stats.sealDurationMul && eff[k].sealMax > base[k].sealMax + 0.01 && eff[k].sealMax >= base[k].sealMax * tal.stats.sealDurationMul - 0.05;
    check(`${label}: ${who} — talismanul echipat se vede în luptă (${tal.base === 'spark_talisman' ? 'Fulgerul se reîncarcă mai repede' : 'Sigiliul durează mai mult'})`, ok,
      `${tal.base} ${JSON.stringify(tal.stats)}: fulger ${base[k].boltCdMax?.toFixed(2)}→${eff[k].boltCdMax?.toFixed(2)} s, sigiliu ${base[k].sealMax?.toFixed(2)}→${eff[k].sealMax?.toFixed(2)} s`);
  }
  await G.screenshot({ path: path.join(SHOTS, `progress-${label}-effect-guest.png`) });
  const nH2 = await notices(H), nG2 = await notices(G);
  check(`${label}: două victorii → exact două recompense per jucător`, nH2.length === 2 && nG2.length === 2 && (await prof(H)).claimed.length === 2 && (await prof(G)).claimed.length === 2);
  check(`${label}: fără erori JS`, errs.length === 0, errs.slice(0, 2).join(' | '));
  return after;
}

function staticServer(dir, port) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
      fs.readFile(p.endsWith(path.sep) || p === dir ? path.join(dir, 'index.html') : p, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(data);
      });
    });
    srv.listen(port, () => resolve(srv));
  });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!process.env.SKIP_BUILD) execSync('npx vite build', { cwd: ROOT, stdio: 'ignore' });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cdf-e2e-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server/index.ts'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CDF_DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', d => { log += d; }); server.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/localhost/.test(log); i++) await sleep(100);
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  let stat;
  try {
    // ───────── Node (WebSocket): două contexte = două browsere ─────────
    const URL_WS = `http://localhost:${PORT}/`;
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const H = await ctxA.newPage(), G = await ctxB.newPage();
    const after = await cycle('ws', H, G, URL_WS);
    const files = fs.readdirSync(path.join(data, 'profiles'));
    check('ws: profilele sunt salvate pe server (fișiere JSON)', files.includes(after.H.charId + '.json') && files.includes(after.G.charId + '.json'), files.join(','));
    // Reîncărcare: profilul vine de pe server, recompensele nu se reaplică.
    await G.close();
    const G2 = await ctxB.newPage();
    await G2.goto(URL_WS);
    await waitFor(G2, () => !!window.__game && !!window.__game.profileService && !!window.__game.profileService.profile);
    const pg = await prof(G2);
    check('ws: după reîncărcare invitatul își regăsește personajul și lootul de pe server', pg.charId === after.G.charId && pg.inv.length === after.G.inv.length && pg.claimed.length === 2 && pg.eq.talisman === after.G.eq.talisman);
    await G2.click('#b-start');
    await G2.waitForSelector('#lb-refuge', { state: 'visible' });
    await G2.click('#lb-refuge');
    await G2.waitForSelector('#refuge', { state: 'visible' });
    await G2.screenshot({ path: path.join(SHOTS, 'progress-ws-refuge-from-lobby.png') });
    check('ws: Refugiul se deschide din lobby, înainte de partidă', true);
    await ctxA.close(); await ctxB.close();

    // ───────── room simulat (BroadcastChannel): două file, profil în localStorage per personaj ─────────
    stat = await staticServer(path.join(ROOT, 'dist'), STATIC_PORT);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const H2 = await ctx.newPage(), G3 = await ctx.newPage();
    await cycle('bc', H2, G3, `http://localhost:${STATIC_PORT}/`);
    await ctx.close();
  } catch (e) {
    check('E2E fără excepții', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' '));
  } finally {
    await browser.close();
    server.kill();
    if (stat) stat.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
  console.log(results.join('\n'));
  console.log(failures === 0 ? '\nE2E progres: toate verificările au trecut.' : `\nE2E progres: ${failures} verificări picate.`);
  process.exit(failures === 0 ? 0 : 1);
})();
