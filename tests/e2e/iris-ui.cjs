// Capturi pentru ferestrele din piață + HUD (Iris B). Backend FALS, doar aici (nu în codul de producție).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const PORT = 5201, OUT = __dirname + '/shots/';
(async () => {
  const vite = spawn('npx', ['vite', '--config', process.env.VITE_TEST_CONFIG || 'vite.config.ts', '--port', String(PORT), '--strictPort'], { cwd: __dirname + '/../..', stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 3500));
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`http://localhost:${PORT}/`); await page.waitForTimeout(1500);
  await page.evaluate(async () => { const { World } = await import('/src/sim/world.ts'); window.__W = new World(7); });
  await page.evaluate(async () => {
    const { Windows } = await import('/src/ui/windows.ts');
    const { Hud } = await import('/src/ui/hud.ts');
    const it = (id, base, name, slot, rarity, levelReq, stats, effect) => ({ id, base, name, slot, rarity, levelReq, desc: '', stats, effect });
    const cat = {
      b_weapon: it('s1', 'iron_spear_tip', 'Vârf de fier', 'weapon', 'comun', 1, { spearDamageMul: 1.1 }),
      b_helm: it('s2', 'soot_helm', 'Coif de funingine', 'helm', 'comun', 1, { maxHpBonus: 15 }),
      b_ring: it('s3', 'copper_ring', 'Inel de aramă', 'ring', 'comun', 2, { spellDamageMul: 1.1 }),
      b_boots: it('s4', 'felt_boots', 'Bocanci de fetru', 'boots', 'comun', 1, { moveSpeedMul: 1.05 }),
    };
    let p = {
      name: 'Flavius', level: 4, xp: 120, xpNext: 280, bronze: 230, rebirths: 0, maxRebirths: 2, ascensionBossWins: 1, totalBossWins: 1,
      inventory: [
        it('a', 'coal_helm', 'Coif de cărbune', 'helm', 'comun', 1, { maxHpBonus: 20 }),
        it('b', 'ember_ring', 'Inelul de jar', 'ring', 'rar', 3, { spearDamageMul: 1.2 }, 'ember_return'),
        it('c', 'conductor_ring', 'Inelul de conductor', 'ring', 'legendar', 6, { spellDamageMul: 1.15 }, 'charged_return'),
        it('d', 'bind_talisman', 'Talismanul legăturii', 'talisman', 'rar', 4, { sealDurationMul: 1.3 }, 'binding_pull'),
        it('e', 'bronze_spear', 'Suliță de bronz', 'weapon', 'comun', 1, { spearDamageMul: 1.15 }),
        it('f', 'tip', 'Vârf de paratrăsnet', 'weapon', 'legendar', 5, { spearDamageMul: 1.3 }, 'lightning_tip'),
        it('g', 'iron_plate', 'Platoșă de fier', 'armor', 'rar', 4, { armor: 0.12, maxHpBonus: 20 }),
      ],
      equipped: { helm: 'a', ring: 'b', weapon: 'e', talisman: 'd' },
      skills: { q: 'bolt', e: 'seal' }, unlockedSkills: ['bolt', 'seal', 'nova'],
      evolutions: { bolt: 'chain_bolt' },
      mastery: { bolt: { points: 85, thresholds: [30, 80] }, seal: { points: 12, thresholds: [30, 80] }, nova: { points: 5, thresholds: [30, 80] }, storm: { points: 0, thresholds: [30, 80] } },
      permanentRunes: ['chain_bolt'], altarRune: null,
      dungeons: { foundry: { unlocked: true, wins: 1 }, crypt: { unlocked: false, wins: 0 } },
      pursuit: { base: 'conductor_ring', progress: 2, need: 3 }, pendingChoice: null,
      pendingMagic: { id: 'm1', title: 'Recompensa provocării: alege o binecuvântare magică', options: [{ id: 'mastery:bolt', label: 'Măiestrie: Fulger', desc: '+50 măiestrie pentru Fulger.' }, { id: 'evo:storm_eye', label: 'Evoluție: Ochiul furtunii', desc: 'Deblochezi evoluția pentru Furtună.' }] },
      prefs: { branch: 'elite', novaReserve: true, storm: 'groups' },
    };
    const subs = []; const calls = [];
    const emit = () => subs.forEach(f => f());
    const ok = async () => ({ ok: true });
    const be = {
      storageLabel: 'acest browser', view: () => p, onChange: f => { subs.push(f); return () => {}; },
      equip: async id => { const x = p.inventory.find(i => i.id === id); p = { ...p, equipped: { ...p.equipped, [x.slot]: id } }; emit(); return { ok: true }; },
      unequip: async s => { const e = { ...p.equipped }; delete e[s]; p = { ...p, equipped: e }; emit(); return { ok: true }; },
      shopStock: () => Object.values(cat).map((item, i) => ({ item, price: 40 + 25 * i })),
      sellPrice: x => ({ comun: 12, rar: 45, legendar: 120 }[x.rarity]),
      buy: ok, sell: async id => { calls.push('sell:' + id); p = { ...p, inventory: p.inventory.filter(i => i.id !== id), bronze: p.bronze + 10 }; emit(); return { ok: true }; },
      setSkills: async (q, e) => { p = { ...p, skills: { q, e } }; emit(); return { ok: true }; },
      setEvolution: async (s, e) => { const ev = { ...p.evolutions }; if (e) ev[s] = e; else delete ev[s]; p = { ...p, evolutions: ev }; emit(); return { ok: true }; },
      setPrefs: async x => { p = { ...p, prefs: { ...p.prefs, ...x } }; calls.push('prefs:' + JSON.stringify(x)); emit(); return { ok: true } },
      setPursuit: ok, claimChoice: async (c, i) => { calls.push('claim:' + i); p = { ...p, pendingChoice: null, pendingMagic: null }; emit(); return { ok: true }; },
      dungeonLoot: (d, diff) => [
        { base: 'conductor_ring', name: 'Inelul de conductor', slot: 'ring', rarity: 'legendar', note: 'retur încărcat' },
        { base: 'ember_ring', name: 'Inelul de jar', slot: 'ring', rarity: 'rar', note: 'suliță aprinsă' },
        { base: 'bind_talisman', name: 'Talismanul legăturii', slot: 'talisman', rarity: 'rar' },
        { base: 'tip', name: 'Vârf de paratrăsnet', slot: 'weapon', rarity: 'legendar' },
      ],
      startExpedition: async r => { calls.push(r); return { ok: true }; },
      rebornCheck: () => ({ ok: p.level >= 5, reasons: p.level >= 5 ? [] : ['Ai nevoie de nivelul 5 (ești la ' + p.level + ').'], runeChoices: ['overcharge', 'explosive_seal'], preview: ['Revii la nivelul 1.'] }),
      reborn: async (r, id) => { calls.push('reborn:' + id); return { applied: true }; },
    };
    const w = new Windows(be, { onTryYard() { calls.push('yard'); }, onStartExpedition() {} });
    window.__w = w; window.__be = be; window.__calls = calls; window.__setP = v => { p = v; emit(); };
    window.__hud = new Hud({ onStart() {}, onRestart() {}, onChooseMod() {}, onToggleMute() {}, onReturnToHub() {} });
    window.__hud.setBackend(be); window.__hud.showPlaying();
  });
  const shot = async n => { await page.waitForTimeout(250); await page.screenshot({ path: OUT + 'iris-ui-' + n + '.png' }); };
  const jc = sel => page.evaluate(q => { const e = document.querySelector(q); if (!e) throw new Error('lipsește ' + q); e.click(); }, sel);
  // Personaj: ținem selectat inelul de conductor (inactiv până la nivelul 6) față de inelul de jar purtat.
  await page.keyboard.press('KeyC'); await page.waitForTimeout(300); console.log('open', await page.evaluate(() => [window.__w.isOpen, document.querySelector('#wnd').style.display, document.querySelector('#wnd').innerHTML.slice(0,300)]));
  await jc('#wnd [data-inv=c]'); await shot('personaj'); console.log(await page.evaluate(() => document.querySelector('#wnd .col:last-child').innerText.slice(0,400)));
  await jc('#wnd [data-a=sell]'); await shot('personaj-vanzare-rar'); console.log(await page.evaluate(() => [window.__w.sellConfirm, document.querySelectorAll('#wnd .confirm').length, document.querySelector('#wnd .wf').textContent]));
  await jc('#wnd [data-a=sellno]'); await jc('#wnd [data-a=close]');
  await page.evaluate(() => window.__w.open('smith')); await jc('#wnd [data-shop=s3]'); await shot('fierarie');
  await jc('#wnd [data-a=close]');
  await page.evaluate(() => window.__w.openForNpc('runes')); await shot('atelier');
  await jc('#wnd [data-skill=storm]'); await shot('atelier-furtuna-blocata');
  await jc('#wnd [data-skill=bolt]'); await jc('#wnd [data-a=evo][data-eff=overcharge]'); await jc('#wnd [data-a=slot][data-slot=e]'); await shot('atelier-schimbat');
  await jc('#wnd [data-a=close]');
  await page.evaluate(() => window.__w.openForNpc('gate')); await shot('poarta');
  await page.selectOption('#wnd select[data-count]', '5'); await jc('#wnd [data-pu=ember_ring]'); await page.selectOption('#wnd select[data-pref=branch]', 'challenge'); await shot('poarta-auto');
  await jc('#wnd [data-a=go]'); await page.waitForTimeout(200);
  console.log('plecare:', JSON.stringify(await page.evaluate(() => window.__calls.slice(-1))));
  await page.evaluate(() => window.__setP({ ...window.__be.view(), level: 5 }));
  await page.evaluate(() => window.__w.openForNpc('reborn')); await jc('#wnd [data-rune=overcharge]'); await shot('reborn');
  await jc('#wnd [data-a=rbstart]'); await shot('reborn-confirmare');
  await page.evaluate(() => { const bb = document.querySelector('#wnd [data-a=rbyes]'); bb.click(); bb.click(); }); await page.waitForTimeout(300);
  console.log('reborn trimis de', await page.evaluate(() => window.__calls.filter(c => typeof c === 'string' && c.startsWith('reborn')).length), 'ori');
  await jc('#wnd [data-a=close]');

  // HUD în luptă cu magii echipate: Furtună pe Q, Nova pe E, efecte active, Suprasarcină, Fulger pregătit.
  await page.evaluate(() => {
    const w = window.__W; const lp = w.players[0];
    lp.skills = { q: 'storm', e: 'bolt' }; lp.unlockedSkills = ['bolt', 'seal', 'nova', 'storm'];
    lp.evolutions = { bolt: 'overcharge', storm: 'storm_eye' }; lp.runes = ['chain_bolt', 'overcharge'];
    lp.loadout.permanentRunes = ['chain_bolt']; lp.loadout.gear = { ...lp.loadout.gear, effects: ['charged_return', 'ember_return'] };
    lp.hero.stormCd = 6; lp.hero.stormCdMax = 14; lp.hero.boltCd = 0;
    lp.hero.boltPrimed = true; lp.spear.ignited = true; lp.hero.boltCd = 0;
    w.hazards.push({ kind: 'storm', center: {x:0,y:0}, rods: [{x:0,y:0},{x:1,y:1},{x:2,y:2}], t: 0, delay: 1, stage: 'charge', edge: 0, spearOwner: lp.id, owner: lp.id, spearReady: true, dmgMul: 1 });
    const e = w.spawnEnemy('grunt', {x:100,y:100}); e.ai.charge = 2;
    lp.mode = 'auto_dungeon'; lp.botStatus = 'Evită unda';
    window.__tick = setInterval(() => window.__hud.update(w, []), 100);
  });
  await page.waitForTimeout(500); await shot('hud-lupta');

  // Hub: ghidaj + HUD redus + indicația NPC.
  await page.evaluate(async () => {
    clearInterval(window.__tick);
    const { HUB } = await import('/src/sim/hub.ts');
    const w = window.__W, lp = w.players[0];
    const fw = Object.create(w, { phase: { value: 'hub' } });
    lp.mode = 'manual'; lp.botStatus = '';
    lp.hero.pos = { x: HUB.npcs[0].pos.x + 20, y: HUB.npcs[0].pos.y };
    window.__setP({ ...window.__be.view(), equipped: { helm: 'a', weapon: 'e', talisman: 'd' } }); // inelul rămas în inventar → ghidaj la fierar
    window.__hud.update(fw, []);
    window.__hud.update(fw, []);
  });
  await shot('hud-piata');

  // Ecran final: build + alegere 1-din-2.
  await page.evaluate(() => {
    const w = window.__W; const lp = w.players[0];
    lp.build = { spearIgnite: 7, stormCenter: 3, overchargeBurst: 2, frozen: 5, primedBolt: 4, bindingPulse: 1 };
    const it = (id, name, slot, rarity, lv, stats, effect) => ({ id, base: id, name, slot, rarity, levelReq: lv, desc: '', stats, effect });
    window.__setP({ ...window.__be.view(), equipped: { helm: 'a', ring: 'b', weapon: 'e', talisman: 'd' }, pendingChoice: { id: 'ch1', title: 'Prada Turnătorului: alege o piesă', options: [it('n1', 'Inel de conductor', 'ring', 'rar', 3, { spellDamageMul: 1.15 }, 'charged_return'), it('n2', 'Cizme de turnător', 'boots', 'rar', 2, { moveSpeedMul: 1.1, armor: 0.05 })] } });
    const fw = Object.create(w, { phase: { value: 'victory' }, over: { value: true }, stats: { value: { time: 412, kills: 31, returnHits: 18 } } });
    window.__hud.update(fw, []);
  });
  await shot('final');
  console.log('prefs:', JSON.stringify(await page.evaluate(() => window.__calls.filter(c => typeof c === 'string' && c.startsWith('prefs')))));
  console.log('erori:', JSON.stringify(errs));
  await b.close(); vite.kill();
})().catch(e => { console.error(e); process.exit(1); });
