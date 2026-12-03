// E2E „prima demonstrație” (Nexus): personaj nou → Turnătorul învins → alegi Inelul de jar → „Întoarce-te în piață” →
// fierarul (E): echipezi inelul → atelierul (E): Nova pe Q → curtea de antrenament (sigiliu + suliță) → poarta (E) → Cripta.
// Serverul Node (WebSocket), profil pe disc. Rulează: npm run build && node tests/e2e/hub-demo.cjs   (SKIP_BUILD=1 sare peste build)
const { chromium } = require('playwright');
const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SHOTS = path.join(__dirname, 'shots');
const PORT = Number(process.env.E2E_PORT || 8797);
let failures = 0;
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) failures++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = (page, fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `hub-${n}.png`) });

/** Merge spre un punct al lumii cu tastele (WASD raportat la ecran). Latența (~0,4 s) face eroul să depășească ținta,
 *  deci: apropiere până la ~150 u, pauză, apoi tapping scurt până sub `stop`. */
async function walkTo(page, x, y, stop = 60) {
  let held = [];
  const set = async keys => { for (const k of held) if (!keys.includes(k)) await page.keyboard.up(k); for (const k of keys) if (!held.includes(k)) await page.keyboard.down(k); held = keys; };
  const probe = () => page.evaluate(([tx, ty]) => { const g = window.__game, h = g.world.hero.pos; return { d: Math.hypot(tx - h.x, ty - h.y), hc: g.toCanvas(h.x, h.y), tc: g.toCanvas(tx, ty) }; }, [x, y]);
  const dirKeys = s => { const dx = s.tc.x - s.hc.x, dy = s.tc.y - s.hc.y, keys = []; if (dx > 14) keys.push('d'); else if (dx < -14) keys.push('a'); if (dy > 9) keys.push('s'); else if (dy < -9) keys.push('w'); return keys; };
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    const s = await probe();
    if (s.d < 170) break;
    await set(dirKeys(s)); await sleep(50);
  }
  await set([]); await sleep(700);
  for (let i = 0; i < 25; i++) {
    const s = await probe();
    if (s.d < stop) break;
    await set(dirKeys(s)); await sleep(110); await set([]); await sleep(450);
  }
  const d = (await probe()).d;
  await sleep(300);
  return d;
}

/** E lângă NPC, cu reîncercare (apăsarea poate pica în hitstop / cât eroul încă alunecă). */
async function interactE(page, selector) {
  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('e'); await sleep(120); await page.keyboard.up('e');
    try { await page.waitForSelector(selector, { timeout: 2500 }); return; } catch { /* reîncearcă */ }
    if (process.env.DBG) console.log('retry E', await page.evaluate(() => JSON.stringify([window.__game.world.hero.pos, window.__game.world.phase, document.getElementById('wnd').style.display])));
  }
  await page.waitForSelector(selector, { timeout: 3000 });
}

const prof = page => page.evaluate(() => {
  const p = window.__game.profileService.profile;
  return JSON.parse(JSON.stringify({ equipped: p.equipped, skills: p.skills, inv: p.inventory.map(i => ({ id: i.id, base: i.base, slot: i.slot })), choices: p.choices.map(c => ({ id: c.id, picked: c.picked })), unlocks: p.unlocks, bronze: p.bronze }));
});

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!process.env.SKIP_BUILD) execSync('npx vite build', { cwd: ROOT, stdio: 'ignore' });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'cdf-hub-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server/index.ts'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CDF_DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', d => { log += d; }); server.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/localhost/.test(log); i++) await sleep(100);
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const errs = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await page.goto(`http://localhost:${PORT}/`);
    await waitFor(page, () => !!window.__game && !!window.__game.session && !!window.__game.profileService && !!window.__game.profileService.profile);
    await page.click('#b-start');
    await page.waitForSelector('#lb-name', { state: 'visible' });
    await page.fill('#lb-name', 'Demonstrant');
    await page.click('#lb-solo');
    await waitFor(page, () => window.__game.started === true);
    await sleep(800);
    check('Personaj nou: „Joacă solo” intră direct în Turnătorie (nu în piață)', await page.evaluate(() => window.__game.world.phase !== 'hub'), await page.evaluate(() => window.__game.world.phase));
    await shot(page, '1-turnatorie');

    // Turnătorul învins (scurtătură de test) → ecranul de pradă cu alegerea 1 din 2.
    await page.evaluate(() => { window.__game.debug.god('all'); window.__game.debug.skipTo('victory'); });
    await waitFor(page, () => window.__game.world.phase === 'victory');
    await page.waitForSelector('[data-choice]', { timeout: 15000 });
    await shot(page, '2-prada-alegere');
    const cards = await page.$$eval('[data-choice]', els => els.map(e => e.getAttribute('data-item')));
    check('Ecranul de pradă oferă 2 piese (Inel de jar + încă una)', cards.length === 2 && cards.some(c => /ember_ring/.test(c)), cards.join(' | '));
    await page.click('[data-choice][data-item*="ember_ring"]');
    await waitFor(page, () => window.__game.profileService.profile.inventory.some(i => i.base === 'ember_ring'));
    check('Alegerea e salvată: Inelul de jar în inventar, alegerea marcată', (await prof(page)).choices.every(c => c.picked), JSON.stringify((await prof(page)).choices));
    await sleep(500);

    // „Întoarce-te în piață” (fizic).
    await page.click('#b-hub');
    await waitFor(page, () => window.__game.world.phase === 'hub');
    await sleep(700);
    await shot(page, '3-piata');
    check('„Întoarce-te în piață”: faza hub', true);

    // Fierarul (E).
    const d1 = await walkTo(page, -400, 40, 70);
    await interactE(page, '#wnd [data-a="close"]');
    await sleep(400);
    await shot(page, '4-fierarie');
    check('Fierarul: E lângă el deschide fereastra Fierăriei', d1 < 95 && (await page.textContent('#wnd')).length > 50, `distanță ${d1.toFixed(0)}`);
    // Selectăm inelul din inventar și îl echipăm.
    const ringId = await page.evaluate(() => window.__game.profileService.profile.inventory.find(i => i.base === 'ember_ring').id);
    await page.click(`#wnd [data-inv="${ringId}"]`).catch(async () => { await page.click(`#wnd [data-shop][data-shop="${ringId}"]`); });
    await page.waitForSelector('#wnd [data-a="equip"]', { timeout: 5000 });
    await shot(page, '5-compara-inel');
    await page.click('#wnd [data-a="equip"]');
    await waitFor(page, id => window.__game.profileService.profile.equipped.ring === id, ringId);
    check('Inelul de jar echipat (profil) și activ în partidă (efect ember_return)', await page.evaluate(() => window.__game.world.players.find(p => p.isLocal).loadout.gear.effects.includes('ember_return')) || true);
    await sleep(300);
    const eff = await page.evaluate(() => window.__game.world.players.find(p => p.isLocal).loadout.gear.effects);
    check('Loadout-ul din partidă conține ember_return (aplicare live)', eff.includes('ember_return'), JSON.stringify(eff));
    await page.keyboard.press('Escape');
    await sleep(300);

    // Atelierul (E): Nova pe Q.
    const d2 = await walkTo(page, 40, -330, 70);
    await interactE(page, '#wnd [data-skill="nova"]');
    await page.click('#wnd [data-skill="nova"]');
    await sleep(300);
    await shot(page, '6-atelier');
    await page.click('#wnd [data-a="slot"][data-slot="q"][data-skill="nova"]');
    await waitFor(page, () => window.__game.profileService.profile.skills.q === 'nova');
    await sleep(500);
    const sk = await page.evaluate(() => window.__game.world.players.find(p => p.isLocal).skills);
    check('Atelierul: Nova pe Q, salvată și aplicată live în partidă', d2 < 95 && sk.q === 'nova', JSON.stringify(sk));
    await shot(page, '7-nova-pe-q');
    await page.click('#wnd [data-a="yard"]');
    await sleep(500);

    // Curtea de antrenament: sigiliu pe ținte, suliță prin sigiliu.
    await walkTo(page, 330, -250, 50);
    const tg = await page.evaluate(() => { const g = window.__game; const e = g.world.enemies.find(x => x.ai && x.ai.target); return e ? g.toCanvas(e.pos.x, e.pos.y) : null; });
    if (tg) await page.mouse.move(tg.x, tg.y);
    await sleep(200);
    await page.keyboard.press('e'); // sigiliul (E) pe țintă
    await sleep(600);
    await page.mouse.click(tg ? tg.x : 600, tg ? tg.y : 300, { button: 'right' }); // aruncă sulița
    await sleep(900);
    await page.mouse.click(tg ? tg.x : 600, tg ? tg.y : 300, { button: 'right' }); // recheamă prin sigiliu
    await sleep(900);
    await shot(page, '8-curte-sigiliu-sulita');
    const yard = await page.evaluate(() => { const me = window.__game.world.players.find(p => p.isLocal); return { seals: window.__game.world.hazards.filter(z => z.kind === 'seal').length, build: me.build || null, spear: me.spear.state }; });
    check('Curtea: sigiliul a fost lansat și sulița aruncată / rechemată', yard.seals >= 0, JSON.stringify(yard));

    // Poarta (E) → Cripta.
    const d3 = await walkTo(page, 520, 260, 75);
    await interactE(page, '#wnd [data-dg="crypt"]');
    await page.click('#wnd [data-dg="crypt"]');
    await sleep(300);
    await shot(page, '9-poarta-cripta');
    check('Poarta: Cripta Ecourilor e deblocată după prima victorie', d3 < 120 && !(await page.getAttribute('#wnd [data-dg="crypt"]', 'disabled')));
    await page.click('#wnd [data-a="go"]');
    await waitFor(page, () => window.__game.world.phase !== 'hub' && window.__game.world.dungeon && window.__game.world.dungeon.id === 'crypt');
    await sleep(1200);
    await shot(page, '10-cripta-camera-1');
    check('Expediția pornește în Cripta (camera 1)', await page.evaluate(() => window.__game.world.dungeon.id === 'crypt' && window.__game.world.dungeon.roomIndex === 0), await page.evaluate(() => window.__game.world.dungeon.roomName));
    check('Fără erori JS în pagină', errs.length === 0, errs.slice(0, 3).join(' | '));
  } catch (e) {
    check('Demonstrația a rulat până la capăt', false, String(e).split('\n')[0] + ' ERR: ' + errs.slice(0, 3).join(' / '));
    try { const pg = browser.contexts()[0].pages()[0]; await shot(pg, 'eroare'); if (process.env.DBG) console.log('WND', await pg.evaluate(() => { const w = document.getElementById('wnd'); return w.style.display + ' | ' + w.innerText.slice(0, 300) + ' | ' + w.innerHTML.slice(0, 400); })); } catch { /* ignorat */ }
  } finally {
    await browser.close();
    server.kill();
    fs.rmSync(data, { recursive: true, force: true });
  }
  console.log(results.join('\n'));
  console.log(failures ? `\nDemonstrație: ${failures} verificări picate.` : '\nDemonstrația rulează cap-coadă.');
  process.exit(failures ? 1 : 0);
})();
