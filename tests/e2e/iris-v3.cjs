// Capturi etapa 2 (Iris): piața, curtea de antrenament, Cripta (Clopotar, Cantor + Furtună), sulița aprinsă.
// Rulează: node tests/e2e/iris-v3.cjs [hub|crypt|storm|all]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const PORT = 5197, OUT = __dirname + '/shots/';
const which = process.argv[2] || 'all';
(async () => {
  process.on('unhandledRejection', e => { console.log('EROARE', e.message.slice(0, 300)); });
  const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: __dirname + '/../..', stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 3500));
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errs = [];  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); else if (m.text().startsWith('[')) console.log('PAGE', m.text()); });
  await page.goto(`http://localhost:${PORT}/`); await page.waitForTimeout(1500);
  await page.click('#b-start'); await page.waitForSelector('#lb-solo', { state: 'visible' });
  await page.click('#lb-solo'); await page.waitForTimeout(1500);
  const enter = page.locator('#lb-enter'); if (await enter.count()) await enter.click().catch(() => {});
  await page.waitForTimeout(800);
  const W = () => page.evaluate(() => 0);
  const hero = (x, y, ax, ay) => page.evaluate(([x, y, ax, ay]) => { const w = window.__game.serverWorld; const p = w.players[0]; p.hero.pos = { x, y }; p.hero.vel = { x: 0, y: 0 }; p.spear.pos = { x, y }; if (ax !== undefined) p.hero.aim = { x: ax, y: ay }; }, [x, y, ax, ay]);
  const shot = async n => { await page.waitForTimeout(900); await page.screenshot({ path: OUT + 'iris-v3-' + n + '.png' }); console.log('shot', n); };

  if (which === 'hub' || which === 'all') {
    await page.evaluate(() => window.__game.serverWorld.enterHub());
    await page.waitForTimeout(2500);
    await hero(170, 170, 300, 120); await shot('hub-spawn');
    // Eroul în fața fierăriei, lângă fierar: indicația NPC.
    await hero(-400, 40, -480, 0); await shot('hub-fieraria-prompt');
    // În spatele clădirii (clădirea acoperă eroul).
    await hero(-610, -90, -500, -40); await shot('hub-in-spatele-fierariei');
    await hero(40, -330, 120, -380); await shot('hub-atelier-prompt');
    await hero(-60, -540, 0, -500); await shot('hub-in-spatele-atelierului');
    await hero(520, 260, 560, 300); await shot('hub-poarta-prompt');
    await hero(-330, 380, -400, 420); await shot('hub-altar-prompt');
    // Curtea de antrenament.
    await hero(300, -160, 420, -300); await shot('hub-curte');
    await page.evaluate(() => { const w = window.__game.serverWorld; const p = w.players[0]; p.skills.q = 'bolt'; });
    await page.keyboard.press('KeyQ'); await page.waitForTimeout(150); await shot('hub-curte-fulger');
  }
  if (which === 'crypt' || which === 'all') {
    await page.evaluate(() => { window.__game.debug.god(true); const w = window.__game.serverWorld; const p = w.players[0]; for (const k of ['nova', 'storm']) if (!p.unlockedSkills.includes(k)) p.unlockedSkills.push(k); });
    await page.evaluate(() => window.__game.debug.skipTo('crypt'));
    await page.waitForTimeout(2500); await hero(-560, 0, 0, 0); await shot('cripta-galerie');
    await page.evaluate(() => window.__game.debug.skipTo('crypt_ossuary'));
    await page.waitForTimeout(2500); await hero(60, 40, 190, 0); await page.waitForTimeout(1500); console.log('[CV', JSON.stringify(await page.evaluate(() => window.__game.world.enemies.map(e => [e.variant, window.__game.toCanvas(e.pos.x, e.pos.y), e.pos]))));
    for (let i = 0; i < 3; i++) await shot('cripta-clopotar-' + i);
    await page.evaluate(() => { const w = window.__game.serverWorld; console.log(JSON.stringify(w.enemies.map(e => [e.kind, e.variant, e.guardId, e.guardRadius, e.id, Math.round(e.pos.x), Math.round(e.pos.y), e.alive, e.state])), JSON.stringify(w.players[0].hero.pos)); });
  }
  if (which === 'storm' || which === 'all') {
    await page.evaluate(() => { window.__game.debug.god(true); const p = window.__game.serverWorld.players[0]; for (const k of ['nova', 'storm']) if (!p.unlockedSkills.includes(k)) p.unlockedSkills.push(k); p.skills.q = 'storm'; p.skills.e = 'nova'; });
    await page.evaluate(() => window.__game.debug.skipTo('cantor'));
    await page.waitForTimeout(6000);
    await hero(-150, 150, -20, -20);
    // sulița înfiptă în centrul triunghiului, apoi Furtuna (întârzierea mărită ca să prindem încărcarea)
    await page.evaluate(() => { const w = window.__game.serverWorld, p = w.players[0]; p.spear.state = 'embedded'; p.spear.pos = { x: -20, y: -20 }; p.spear.surface = 'floor'; p.hero.boltCd = 0; p.hero.stormCd = 0; for (const k of Object.keys(p.hero)) if (/cd$/i.test(k)) p.hero[k] = 0; });
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(80);
    await page.evaluate(() => { for (const h of window.__game.serverWorld.hazards) if (h.kind === 'storm') { h.delay = 30; window.__game.serverWorld.players[0].spear.pos = { x: h.center.x + 10, y: h.center.y + 6 }; } });
    await page.waitForTimeout(600); await shot('furtuna-sulita-aprinsa');
    for (let i = 0; i < 6; i++) { const has = await page.evaluate(() => window.__game.world.hazards.some(h => h.kind === 'echo')); if (has) break; await page.waitForTimeout(1500); }
    await shot('cantor-ecou-furtuna');
    await page.evaluate(() => { const p = window.__game.serverWorld.players[0]; p.hero.pos = { x: -100, y: 100 }; for (const k of Object.keys(p.hero)) if (/cd$/i.test(k)) p.hero[k] = 0; });
    await page.keyboard.press('KeyE'); await page.waitForTimeout(150); await shot('nova');
  }
  console.log('erori:', errs.slice(0, 8));
  await b.close(); vite.kill();
  process.exit(0);
})();
