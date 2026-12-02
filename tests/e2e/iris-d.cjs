// Capturi pentru Refugiu / reborn / victorie / serie (Iris). ProfileService FALS, doar aici (nu în codul de producție).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const jc = (pg, sel) => pg.evaluate(q => { const [s, n] = q.split(' >> nth='); document.querySelectorAll(s)[Number(n || 0)].click(); }, sel);
const PORT = 5199, OUT = __dirname + '/shots/';
(async () => {
  const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: __dirname + '/../..', stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 3500));
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/`); await page.waitForTimeout(1500);
  await page.click('#b-start'); await page.waitForSelector('#lb-solo', { state: 'visible' });
  await page.click('#lb-solo'); await page.waitForTimeout(1500);
  const enter = page.locator('#lb-enter'); if (await enter.count()) await enter.click().catch(() => {});
  await page.evaluate(() => window.__game.debug.skipTo('bell')); await page.waitForTimeout(3000);
  await page.keyboard.down('KeyD'); await page.waitForTimeout(600); await page.keyboard.up('KeyD');
  await page.mouse.click(760, 260, { button: 'right' }); await page.waitForTimeout(500);

  await page.evaluate(async () => {
    const prog = await import('/src/profile/progression.ts');
    const { Hud } = await import('/src/ui/hud.ts');
    const { Refuge } = await import('/src/ui/refuge.ts');
    let p = prog.newProfile('c1', 'Flavius');
    p.level = 5; p.xp = 140; p.ascensionBossWins = 1; p.totalBossWins = 2; p.rebirths = 0;
    p.inventory = [
      prog.makeItem('soot_talisman', 'comun', 'a'), prog.makeItem('spark_talisman', 'rar', 'b', 1),
      prog.makeItem('hot_ring', 'legendar', 'c', 2), prog.makeItem('chain_ring', 'comun', 'd'),
    ];
    p.equipped = { talisman: 'a', ring: 'd' };
    const subs = []; const calls = [];
    const emit = () => subs.forEach(f => f(p));
    const svc = {
      storageLabel: 'acest browser', get profile() { return p; }, load: async () => p,
      onChange: f => { subs.push(f); return () => {}; }, onReward: () => () => {},
      equip: async id => { p = prog.equip(p, id); emit(); return p; }, unequip: async s => { p = prog.unequip(p, s); emit(); return p; },
      setPrefs: async x => { p = { ...p, botPrefs: { ...p.botPrefs, ...x } }; emit(); return p; }, setName: async () => p,
      setFastXp: async on => { p = { ...p, fastXp: on }; emit(); return p; }, rebornCheck: () => prog.rebornCheck(p),
      reborn: async (r, id) => { calls.push(id); const x = prog.reborn(p, r, id); p = x.profile; emit(); return x; },
    };
    window.__fake = { svc, calls, prog, setP: v => { p = v; emit(); } };
    const hud = new Hud({ onStart() {}, onRestart() {}, onChooseMod() {}, onToggleMute() {}, onOpenRefuge: () => refuge.open(), onNextExpedition() {}, onStopSeries() {}, onAcceptSeries() {}, onProposeSeries() {} });
    const refuge = new Refuge(svc, { onClose() {}, onProposeSeries() {} });
    window.__hud = hud; window.__refuge = refuge;
    hud.showPlaying();
    hud.setSeries({ total: 5, index: 2, accepted: { x: true }, active: true, stopAfterCurrent: false, nextIn: 0 }, 'x');
    window.__tick = setInterval(() => hud.update(window.__game.world, []), 100);
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: OUT + 'iris-d-hud-serie.png' });

  await page.evaluate(() => window.__refuge.open()); await page.waitForTimeout(300);
  await page.hover('button.itm >> nth=2', { force: true }); await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + 'iris-d-refugiu.png' });
  await jc(page, 'button.itm >> nth=2'); console.log((await page.evaluate(() => document.querySelector('#rf-cmp').innerHTML)).slice(0,600)); await jc(page, '[data-act=equip]'); await page.waitForTimeout(200);

  await jc(page, '[data-act=reborn]'); await page.waitForTimeout(200);
  await jc(page, '[data-rune=explosive_seal]');
  await page.screenshot({ path: OUT + 'iris-d-reborn-confirmare.png' });
  await page.evaluate(() => { const b = document.querySelector('[data-act=confirm]'); b.click(); b.click(); b.click(); }); await page.waitForTimeout(400);
  const calls = await page.evaluate(() => window.__fake.calls);
  console.log('cereri reborn trimise la dublu clic:', calls.length);
  await page.screenshot({ path: OUT + 'iris-d-reborn-rezultat.png' });
  await page.evaluate(() => window.__refuge.close());

  // Ecran de victorie cu pradă (stare falsificată doar pentru captură).
  await page.evaluate(() => {
    const w = window.__game.world; clearInterval(window.__tick);
    const { prog } = window.__fake;
    const items = [prog.makeItem('hot_ring', 'rar', 'r1', 1), prog.makeItem('spark_talisman', 'legendar', 'r2', 2)];
    window.__fake.setP((() => { const q = window.__fake.svc.profile; return { ...q, level: 3, rebirths: 0, inventory: [...q.inventory, ...items], equipped: { talisman: 'a', ring: 'd' } }; })());

    window.__hud.setSeries({ total: 3, index: 1, accepted: { x: true }, active: true, stopAfterCurrent: false, nextIn: 0 }, 'x');
    window.__hud.setProfileService(window.__fake.svc);
    const fw = Object.create(w, { phase: { value: 'victory' }, over: { value: true }, stats: { value: { time: 412, kills: 31, returnHits: 18 } } });
    window.__hud.update(fw, []);
    window.__hud.showReward({ reward: { id: 'x', xp: 264, items, bossWin: true }, applied: true, levelsGained: 1 });
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + 'iris-d-victorie-prada.png' });
  console.log('erori:', JSON.stringify(errs));
  await b.close(); vite.kill();
})().catch(e => { console.error(e); process.exit(1); });
