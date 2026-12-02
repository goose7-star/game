const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const A = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const B = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errs = []; for (const p of [A, B]) p.on('pageerror', e => errs.push(e.message));
  await A.goto('http://localhost:'+(process.env.PORT||8799)+'/'); await B.goto('http://localhost:8799/');
  await A.waitForTimeout(1500);
  await A.click('#b-start'); await A.waitForSelector('#lb-name', { state: 'visible' });
  await A.fill('#lb-name', 'Flavius'); await A.click('#lb-create'); await A.waitForSelector('#lobby-code');
  const code = (await A.textContent('#lobby-code')).trim();
  await A.click('#lb-enter');
  await B.waitForTimeout(800); await B.click('#b-start'); await B.waitForSelector('#lb-name', { state: 'visible' });
  await B.fill('#lb-name', 'Prieten'); await B.fill('#lb-code', code); await B.click('#lb-join');
  await B.waitForTimeout(1500);
  const enter = B.locator('#lb-enter'); if (await enter.count()) await enter.click().catch(()=>{});
  await A.waitForTimeout(1500);
  await A.evaluate(() => window.__game.debug.skipTo('bell')); await A.waitForTimeout(4000);
  // both move and throw spears
  await A.keyboard.down('KeyA'); await B.keyboard.down('KeyD'); await A.waitForTimeout(1500); await A.keyboard.up('KeyA'); await B.keyboard.up('KeyD');
  await A.mouse.click(700, 250, { button: 'right' }); await B.mouse.click(500, 300, { button: 'right' });
  await A.waitForTimeout(1200);
  await A.screenshot({ path: 'duo-A.png' }); await B.screenshot({ path: 'duo-B.png' });
  const st = p => p.evaluate(() => { const w = window.__game.world; return { pid: window.__game.pid, phase: w.phase, room: w.dungeon && w.dungeon.roomName, players: w.players.map(q => q.name + '@' + Math.round(q.hero.pos.x) + ',' + Math.round(q.hero.pos.y) + ':' + q.spear.state) }; });
  console.log('code', code, JSON.stringify(await st(A)), JSON.stringify(await st(B)), errs);
  await b.close();
})();
