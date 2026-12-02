// Teste Riven: combo/buffer, sulița (fazele de lovire, rechemare în zbor, clopot, moartea eroului), modificatori.
import { World, damageEnemy } from '../../src/sim/world';
import type { GameEvent, ModId, Vec } from '../../src/sim/types';
import { CFG } from '../../src/sim/config';
import { dist, distPointSeg } from '../../src/sim/math';

export default async function (t: any) {
  const { check, input, run, walkTo, clearEnemies, DT } = t;

  /** Lume curată: fără manechine, iar tutorialul nu mai avansează singur spre wave1. */
  const fresh = (seed: number, mod: ModId = 'none') => {
    const w = new World(seed, { mod });
    w.debugSkipTo('arena');
    clearEnemies(w);
    w.director.clearT = -1e9;
    w.drainEvents();
    return w;
  };
  /** Rulează până la condiție, colectând evenimentele. */
  const until = (w: World, cond: (w: World) => boolean, mk: () => any, maxT = 3) => {
    const ev: GameEvent[] = [];
    for (let i = 0; i < maxT / DT && !cond(w); i++) {
      w.step(DT, mk());
      ev.push(...w.drainEvents());
    }
    return ev;
  };
  const throwAndEmbed = (w: World, aim: Vec) => {
    w.step(DT, input({ aim, spearPressed: true }));
    return until(w, w => w.spear.state === 'embedded', () => input({ aim }), 2);
  };

  // ───────── Cârlig despicat: inamic ușor agățat, tras și eliberat amețit lângă erou ─────────
  {
    const w = fresh(21, 'split_hook');
    w.hero.pos = { x: 0, y: 380 };
    const a2 = { x: 300, y: 0 }; // traseul ocolește clopotul
    throwAndEmbed(w, a2);
    // Nituitor între suliță și erou, pe traseul returului.
    const sp = { ...w.spear.pos }, hp = { ...w.hero.pos };
    const mid = { x: (sp.x + hp.x) / 2, y: (sp.y + hp.y) / 2 };
    const r = w.spawnEnemy('riveter', mid);
    w.step(DT, input({ aim: a2, spearPressed: true }));
    let hooked = false;
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2);
    for (const e of ev) if (e.type === 'hook' && e.enemyId === r.id) hooked = true;
    const release = ev.find(e => e.type === 'hookRelease') as any;
    check('Cârlig: Nituitorul de pe retur e agățat (eveniment hook)', hooked);
    check('Cârlig: e eliberat lângă erou, viu și amețit',
      !!release && release.enemyId === r.id && r.alive && !r.hooked && dist(r.pos, w.hero.pos) < CFG.mods.hook.releaseDist + 10 && r.stun > 0,
      `dist=${dist(r.pos, w.hero.pos).toFixed(0)} stun=${r.stun.toFixed(2)} hp=${r.hp}`);
    check('Cârlig: eroul nu mai e încetinit după prindere', w.hero.speedMul === 1);
  }

  // ───────── Cârlig despicat: un singur inamic agățat pe retur ─────────
  {
    const w = fresh(22, 'split_hook');
    w.hero.pos = { x: -380, y: 220 };
    const aim = { x: 140, y: 220 };
    throwAndEmbed(w, aim);
    const g1 = w.spawnEnemy('grunt', { x: 100, y: 220 });
    const g2 = w.spawnEnemy('grunt', { x: -150, y: 220 });
    w.step(DT, input({ aim, spearPressed: true }));
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2);
    const hooks = ev.filter(e => e.type === 'hook').map((e: any) => e.enemyId);
    check('Cârlig: doar primul inamic ușor e agățat', hooks.length === 1 && hooks[0] === g1.id && g2.hp < g2.maxHp, `agățați=${hooks.join(',')}`);
  }

  // ───────── Cârlig despicat: boss-ul NU e agățat, ci sfâșiat (daune bonus) ─────────
  {
    const w = fresh(23, 'split_hook');
    w.hero.pos = { x: -330, y: 200 };
    const aim = { x: 140, y: 200 };
    throwAndEmbed(w, aim);
    const boss = w.spawnEnemy('boss', { x: -60, y: 200 });
    w.step(DT, input({ aim, spearPressed: true }));
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 3);
    const hooked = ev.some(e => e.type === 'hook');
    const tear = ev.find(e => e.type === 'hookTear') as any;
    const ret = ev.find(e => e.type === 'hit' && e.source === 'return' && e.enemyId === boss.id) as any;
    check('Cârlig: boss-ul nu e agățat', !hooked && !boss.hooked && w.spear.hookedId === null);
    check('Cârlig: boss-ul primește daune bonus pe retur (hookTear)', !!tear && !!ret && ret.amount >= CFG.spear.returnDamage + CFG.mods.hook.heavyTearDamage,
      `retur=${ret?.amount}`);
  }

  // ───────── Cârlig despicat: inamicul agățat moare în timpul tragerii ─────────
  {
    const w = fresh(24, 'split_hook');
    w.hero.pos = { x: -330, y: 200 };
    const aim = { x: 140, y: 200 };
    throwAndEmbed(w, aim);
    const g = w.spawnEnemy('grunt', { x: 60, y: 200 });
    w.step(DT, input({ aim, spearPressed: true }));
    until(w, w => g.hooked, () => input({ aim }), 1);
    const wasHooked = g.hooked;
    damageEnemy(w, g, 999, 'melee');
    let err = '';
    let ev: GameEvent[] = [];
    try { ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2); } catch (e) { err = String(e); }
    check('Cârlig: moartea inamicului agățat în timpul tragerii e tratată',
      wasHooked && !err && w.spear.state === 'held' && w.hero.speedMul === 1 && w.spear.hookedId === null && !ev.some(e => e.type === 'hookRelease'),
      err);
  }

  // ───────── Jar pe lanț: dâra rănește inamicii care o traversează, nu și eroul ─────────
  {
    const w = fresh(25, 'ember_chain');
    w.hero.pos = { x: -330, y: 200 };
    const aim = { x: 140, y: 200 };
    throwAndEmbed(w, aim);
    w.step(DT, input({ aim, spearPressed: true }));
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2);
    const drops = ev.filter(e => e.type === 'emberDrop').length;
    const embers = w.hazards.filter(h => h.kind === 'ember');
    check('Jar: returul lasă o dâră pe traseu', drops >= 10 && embers.length === drops &&
      embers.every(h => h.kind === 'ember' && Math.abs(h.pos.y - 200) < 6), `bucăți=${drops}`);
    // Un Zgură traversează dâra perpendicular (îl mutăm manual, independent de AI).
    const g = w.spawnEnemy('grunt', { x: 0, y: 120 });
    const emberHits: number[] = [];
    for (let i = 0; i < 55; i++) {
      g.pos = { x: 0, y: 140 + i * 2.2 };
      w.step(DT, input({ aim }));
      for (const e of w.drainEvents()) if (e.type === 'hit' && e.source === 'ember' && e.enemyId === g.id) emberHits.push(e.amount);
    }
    check('Jar: un Zgură care trece prin dâră e rănit', emberHits.length >= 2 && g.hp < g.maxHp, `atingeri=${emberHits.length} hp=${g.hp}`);
    clearEnemies(w);
    const hp0 = w.hero.hp;
    const onEmber = w.hazards.find(h => h.kind === 'ember')!;
    w.hero.pos = { ...(onEmber as any).pos };
    const evh = until(w, () => false, () => input({ aim }), 0.8);
    check('Jar: eroul care stă în dâră nu e rănit', w.hero.hp === hp0 && !evh.some(e => e.type === 'heroHurt'));
    run(w, CFG.mods.ember.life + 0.2, () => input({ aim }));
    check('Jar: dâra se stinge', !w.hazards.some(h => h.kind === 'ember'));
  }

  // ───────── Fără lovituri duble pe aceeași fază ─────────
  {
    const w = fresh(26);
    w.hero.pos = { x: -330, y: 200 };
    const g = w.spawnEnemy('grunt', { x: -60, y: 200 });
    g.hp = g.maxHp = 999;
    const aim = { x: 140, y: 200 };
    w.step(DT, input({ aim, spearPressed: true }));
    const ev1 = until(w, w => w.spear.state === 'embedded', () => { g.pos = { x: -60, y: 200 }; return input({ aim }); }, 2);
    // Retur: ținem inamicul pe traseu tot timpul (îl lipim de suliță cât poate) ca să forțăm suprapuneri repetate.
    w.step(DT, input({ aim, spearPressed: true }));
    const ev2 = until(w, w => w.spear.state === 'held', () => { g.pos = { x: w.spear.pos.x - 10, y: 200 }; return input({ aim }); }, 2);
    const n = (ev: GameEvent[], src: string) => ev.filter(e => e.type === 'hit' && e.source === src && e.enemyId === g.id).length;
    check('O singură lovitură pe fază (zbor: 1, retur: 1)', n(ev1, 'throw') === 1 && n(ev2, 'return') === 1, `zbor=${n(ev1, 'throw')} retur=${n(ev2, 'return')}`);
  }

  // ───────── Returul e clar mai puternic decât aruncarea ─────────
  check('Returul lovește de peste 2× mai tare decât aruncarea', CFG.spear.returnDamage >= 2 * CFG.spear.throwDamage && CFG.spear.returnRadius > CFG.spear.radius);

  // ───────── Rechemare în timpul zborului ─────────
  {
    const w = fresh(27);
    w.hero.pos = { x: -330, y: 200 };
    const aim = { x: 140, y: 200 };
    w.step(DT, input({ aim, spearPressed: true }));
    run(w, 0.15, () => input({ aim }));
    const wasFlying = w.spear.state === 'flying';
    const turnX = w.spear.pos.x;
    w.step(DT, input({ aim, spearPressed: true }));
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2);
    check('Rechemare în zbor: sulița se întoarce fără să se înfigă', wasFlying && w.spear.state === 'held' && !ev.some(e => e.type === 'spearEmbed') && turnX < 200,
      `întoarsă la x=${turnX.toFixed(0)}`);
  }

  // ───────── Rechemare în timpul eschivei ─────────
  {
    const w = fresh(28);
    w.hero.pos = { x: -300, y: 250 };
    const aim = { x: 150, y: 250 };
    throwAndEmbed(w, aim);
    w.step(DT, input({ aim, spearPressed: true, dashPressed: true, move: { x: 0, y: -1 } }));
    const dashing = w.hero.dashT > 0 && w.spear.state === 'returning';
    until(w, w => w.spear.state === 'held', () => input({ aim, move: { x: 0, y: -1 } }), 2);
    check('Rechemare în timpul eschivei: sulița urmează eroul și e prinsă', dashing && w.spear.state === 'held');
  }

  // ───────── Clopotul: înfigere clară, recuperare pe jos și retur prin clopot ─────────
  {
    const w = fresh(29);
    w.hero.pos = { x: 250, y: 250 };
    const aim = { x: -200, y: -200 };
    const ev = throwAndEmbed(w, aim);
    const emb = ev.find(e => e.type === 'spearEmbed') as any;
    check('Înfigerea în clopot emite spearEmbed cu suprafața „bell”', !!emb && emb.surface === 'bell');
    walkTo(w, { ...w.spear.pos }, aim, 4);
    check('Sulița din clopot se ridică pe jos', w.spear.state === 'held');
    // Retur prin clopot: sulița la vest, eroul la est.
    w.hero.pos = { x: -300, y: 0 };
    throwAndEmbed(w, { x: -460, y: 0 });
    w.hero.pos = { x: 320, y: 10 };
    w.step(DT, input({ aim, spearPressed: true }));
    let minR = 1e9;
    until(w, w => w.spear.state === 'held', () => { minR = Math.min(minR, Math.hypot(w.spear.pos.x, w.spear.pos.y)); return input({ aim }); }, 2);
    check('Returul trece prin clopot (lanțul nu e oprit)', w.spear.state === 'held' && minR < CFG.arena.bellRadius, `rmin=${minR.toFixed(0)}`);
  }

  // ───────── Eroul moare cu sulița afară ─────────
  for (const st of ['flying', 'embedded', 'returning'] as const) {
    const w = fresh(30, 'split_hook');
    w.hero.pos = { x: -330, y: 200 };
    const aim = { x: 140, y: 200 };
    w.step(DT, input({ aim, spearPressed: true }));
    if (st !== 'flying') until(w, w => w.spear.state === 'embedded', () => input({ aim }), 2);
    if (st === 'returning') {
      w.spawnEnemy('grunt', { x: 100, y: 200 });
      w.step(DT, input({ aim, spearPressed: true }));
      until(w, w => w.spear.hookedId !== null, () => input({ aim }), 1);
    }
    w.hero.invuln = 0;
    let err = '';
    try {
      w.hero.hp = 1;
      w.hero.alive = false; w.hero.hp = 0;
      run(w, 1.5, () => input({ aim, spearPressed: true, meleePressed: true, dashPressed: true }));
      w.drainEvents();
    } catch (e) { err = String(e); }
    check(`Erou mort cu sulița ${st}: fără erori, partida trece în defeat`, !err && w.phase === 'defeat', err);
  }

  // ───────── Combo de 3 lovituri și buffer de input ─────────
  {
    const w = fresh(31);
    w.hero.pos = { x: 0, y: 300 };
    const aim = { x: 0, y: 100 };
    const combos: number[] = [];
    let finisher = false;
    for (let k = 0; k < 3; k++) {
      w.step(DT, input({ aim, meleePressed: true }));
      for (const e of w.drainEvents()) if (e.type === 'melee') { combos.push(e.combo ?? -1); finisher ||= !!e.finisher; }
      until(w, w => w.hero.meleeCd <= 0, () => input({ aim }), 1);
    }
    check('Combo: trei lovituri înlănțuite 0→1→2 cu final', combos.join(',') === '0,1,2' && finisher, `pași=${combos.join(',')}`);
    // Buffer: apăsare cu 0.1 s înainte de finalul cooldown-ului.
    run(w, 0.8, () => input({ aim }));
    w.step(DT, input({ aim, meleePressed: true }));
    w.drainEvents();
    run(w, CFG.hero.melee.cd[0] - 0.1, () => input({ aim }));
    w.step(DT, input({ aim, meleePressed: true }));
    const ev = until(w, () => false, () => input({ aim }), 0.2);
    check('Buffer: lovitura apăsată puțin prea devreme se execută la finalul cooldown-ului', ev.filter(e => e.type === 'melee').length === 1);
    // Buffer de eschivă.
    w.step(DT, input({ aim, dashPressed: true, move: { x: 1, y: 0 } }));
    w.drainEvents();
    run(w, CFG.hero.dashCd - 0.1, () => input({ aim }));
    w.step(DT, input({ aim, dashPressed: true, move: { x: -1, y: 0 } }));
    const evd = until(w, () => false, () => input({ aim, move: { x: -1, y: 0 } }), 0.2);
    check('Buffer: eschiva apăsată puțin prea devreme se execută', evd.filter(e => e.type === 'dash').length === 1);
  }

  // ───────── Sulița lovește tot ce e pe traseul de retur (grup în linie) ─────────
  {
    const w = fresh(32);
    w.hero.pos = { x: -330, y: 220 };
    const aim = { x: 140, y: 220 };
    throwAndEmbed(w, aim);
    const gs = [-200, -50, 100].map(x => w.spawnEnemy('grunt', { x, y: 220 + (x % 20) }));
    const off = w.spawnEnemy('grunt', { x: 0, y: 360 });
    w.step(DT, input({ aim, spearPressed: true }));
    const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2);
    const hitIds = new Set(ev.filter(e => e.type === 'hit' && e.source === 'return').map((e: any) => e.enemyId));
    check('Returul lovește toți inamicii de pe traseu și doar pe ei', gs.every(g => hitIds.has(g.id)) && !hitIds.has(off.id) &&
      distPointSeg(off.pos, { x: -330, y: 220 }, aim) > 50);
  }

  // ───────── Magii: Fulger (Q) și Sigiliu de jar (E) ─────────
  const tank = (w: World, pos: Vec) => { const e = w.spawnEnemy('grunt', pos); e.hp = e.maxHp = 9999; return e; };
  const press = (aim: Vec, k: 'skill1Pressed' | 'skill2Pressed') => input({ aim, [k]: true } as any);
  const arena = (seed: number, loadout?: any, runes: string[] = []) => {
    const w = new World(seed, { players: [{ id: 'A', name: 'A', loadout }, { id: 'B', name: 'B' }] });
    w.debugSkipTo('arena');
    clearEnemies(w);
    w.director.clearT = -1e9;
    for (const p of w.players) p.hero.pos = { x: p.id === 'A' ? 100 : 0, y: 380 };
    (w.player('A') as any).runes.push(...runes);
    w.drainEvents();
    return w;
  };
  const gear = (o: any) => ({ permanentRunes: [], level: 1, gear: { sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0, ...o } });
  const hitsOf = (ev: GameEvent[], src: string) => ev.filter((e: any) => e.type === 'hit' && e.source === src) as any[];

  {
    // Fulger fără țintă: nu se consumă.
    const w = fresh(40);
    w.hero.pos = { x: 0, y: 380 };
    w.step(DT, press({ x: 0, y: 200 }, 'skill1Pressed'));
    check('Fulger fără țintă nu consumă reîncărcarea', (w.hero.boltCd ?? 0) === 0 && !w.drainEvents().some(e => e.type === 'bolt'));
    // Fără rună: lovește doar ținta, ~22 daune; al doilea inamic (aproape) neatins.
    const a = tank(w, { x: 0, y: 250 }), b = tank(w, { x: 80, y: 250 });
    w.drainEvents();
    w.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    const ev = w.drainEvents();
    const bolts = ev.filter(e => e.type === 'bolt') as any[];
    check('Fulger lovește ținta de la cursor (~22), fără salt', bolts.length === 1 && !bolts[0].chain && a.hp === a.maxHp - 22 && b.hp === b.maxHp && bolts[0].pid === 'p1',
      `hp=${a.maxHp - a.hp}`);
    check('Fulger: reîncărcare ~3.5 s', Math.abs((w.hero.boltCd ?? 0) - 3.5) < 0.05, `cd=${w.hero.boltCd}`);
    w.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    check('Fulger nu se poate repeta în reîncărcare', !w.drainEvents().some(e => e.type === 'bolt'));
    check('Fulger respectă raza (inamic prea departe = fără țintă)', (() => {
      const w2 = fresh(41); w2.hero.pos = { x: 0, y: 380 }; const far = tank(w2, { x: 400, y: -100 });
      w2.step(DT, press(far.pos, 'skill1Pressed')); return (w2.hero.boltCd ?? 0) === 0;
    })());
  }
  {
    // Cu rună: salt la cel mai apropiat alt inamic cu 70% daune.
    const w = fresh(42);
    w.hero.pos = { x: 0, y: 380 };
    w.player('p1')!.runes.push('chain_bolt');
    const a = tank(w, { x: 0, y: 250 }), b = tank(w, { x: 100, y: 250 }), far = tank(w, { x: -300, y: 150 });
    w.drainEvents();
    w.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    const bolts = w.drainEvents().filter(e => e.type === 'bolt') as any[];
    check('Fulger în lanț: 1 salt, 70% daune, doar la cel apropiat',
      bolts.length === 2 && bolts[1].chain && a.hp === a.maxHp - 22 && b.hp === b.maxHp - 15 && far.hp === far.maxHp,
      `lanț=${bolts.length} b=${b.maxHp - b.hp}`);
    // altarBonus > 1: 2 salturi și daune mărite.
    const w2 = fresh(43);
    w2.hero.pos = { x: 0, y: 380 };
    const p = w2.player('p1')!; p.runes.push('chain_bolt'); p.altarBonus = 1.25;
    tank(w2, { x: 0, y: 250 }); tank(w2, { x: 100, y: 250 }); tank(w2, { x: 200, y: 250 });
    w2.drainEvents();
    w2.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    const ev2 = w2.drainEvents();
    check('Fulger în lanț cu altarBonus: 2 salturi, daune ×1.25',
      ev2.filter(e => e.type === 'bolt').length === 3 && hitsOf(ev2, 'bolt')[0].amount === Math.round(22 * 1.25));
  }
  {
    // gear.boltCdMul = 0.7
    const w = fresh(44);
    w.hero.pos = { x: 0, y: 380 };
    w.player('p1')!.loadout.gear.boltCdMul = 0.7;
    tank(w, { x: 0, y: 250 });
    w.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    check('boltCdMul 0.7 scurtează reîncărcarea (3.5 → 2.45 s)', Math.abs((w.hero.boltCd ?? 0) - 2.45) < 0.05, `cd=${w.hero.boltCd}`);
    // Magia blocată: căzut / alege rună.
    const w2 = fresh(45); w2.hero.pos = { x: 0, y: 380 }; tank(w2, { x: 0, y: 250 });
    w2.player('p1')!.choosingRune = true;
    w2.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    const blockedRune = (w2.hero.boltCd ?? 0) === 0;
    w2.player('p1')!.choosingRune = false; w2.hero.alive = false; w2.hero.hp = 0;
    w2.step(DT, press({ x: 0, y: 250 }, 'skill1Pressed'));
    check('Magia blocată cât alegi runa sau cât eroul e căzut', blockedRune && (w2.hero.boltCd ?? 0) === 0);
  }
  {
    // Sigiliu: durată, rază de plasare, daune, explozie doar cu runa.
    const mkSeal = (g: any, runes: string[]) => {
      const w = fresh(46);
      w.hero.pos = { x: 0, y: 380 };
      w.player('p1')!.loadout.gear = { sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0, ...g };
      w.player('p1')!.runes.push(...runes);
      w.step(DT, press({ x: 0, y: 150 }, 'skill2Pressed')); // dincolo de rază: se limitează la 320
      return w;
    };
    const lifeOf = (w: World, until: number) => {
      let t = 0;
      while (t < until && w.hazards.some(h => h.kind === 'seal')) { w.step(DT, input()); t += DT; }
      return t;
    };
    const w1 = mkSeal({}, []);
    const seal = w1.hazards.find(h => h.kind === 'seal') as any;
    check('Sigiliu plasat la cursor, limitat la ~320 de erou; reîncărcare 8 s', !!seal && Math.hypot(seal.pos.x, seal.pos.y - 380) <= 320.5 && Math.abs((w1.hero.sealCd ?? 0) - 8) < 0.05,
      `pos=(${seal?.pos.x.toFixed(0)},${seal?.pos.y.toFixed(0)})`);
    const t1 = lifeOf(w1, 10);
    const w2 = mkSeal({ sealDurationMul: 1.5 }, []);
    const t2 = lifeOf(w2, 10);
    check('Sigiliul durează ~4 s, iar cu sealDurationMul 1.5 ~6 s', Math.abs(t1 - 4) < 0.2 && Math.abs(t2 - 6) < 0.2, `t1=${t1.toFixed(2)} t2=${t2.toFixed(2)}`);
    // Daune periodice
    const w3 = mkSeal({}, []);
    const sp = (w3.hazards.find(h => h.kind === 'seal') as any).pos;
    const e3 = tank(w3, { ...sp }); e3.stun = 100; e3.vulnerable = false; // nemișcat
    w3.drainEvents();
    run(w3, 1, () => input());
    check('Sigiliul rănește periodic inamicii din el', e3.hp < e3.maxHp - 15, `daune=${e3.maxHp - e3.hp}`);
    // Explozie doar cu runa
    const expl = (runes: string[]) => {
      const w = mkSeal({}, runes);
      const s = (w.hazards.find(h => h.kind === 'seal') as any).pos;
      const e = tank(w, { x: s.x + 100, y: s.y }); // în afara razei sigiliului (70), în raza exploziei (110)
      e.stun = 100;
      const evs: GameEvent[] = [];
      for (let i = 0; i < 5 * 60; i++) { w.step(DT, input()); evs.push(...w.drainEvents()); }
      return { e, evs };
    };
    const noRune = expl([]), withRune = expl(['explosive_seal']);
    check('Explozia sigiliului doar cu runa „Jar exploziv”',
      !noRune.evs.some(e => e.type === 'sealExplode') && noRune.evs.some(e => e.type === 'sealExpire') &&
      withRune.evs.some(e => e.type === 'sealExplode') && hitsOf(withRune.evs, 'seal').length === 1 && hitsOf(withRune.evs, 'seal')[0].amount >= 40 &&
      hitsOf(noRune.evs, 'seal').length === 0);
  }

  // ───────── Duo: A pune sigiliul, B trage cu Cârligul un monstru în el ─────────
  {
    const w = arena(50);
    const A = w.player('A')!, B = w.player('B')!;
    A.runes.length = 0; B.mod = 'split_hook';
    const a2 = { x: 300, y: 0 };
    const stepAll = (iA: any, iB: any) => { w.step(DT, { A: iA, B: iB }); return w.drainEvents(); };
    stepAll(input({ aim: a2 }), input({ aim: a2, spearPressed: true }));
    for (let i = 0; i < 120 && B.spear.state !== 'embedded'; i++) stepAll(input({ aim: a2 }), input({ aim: a2 }));
    const sp = { ...B.spear.pos }, hp = { ...B.hero.pos };
    const mid = { x: (sp.x + hp.x) / 2, y: (sp.y + hp.y) / 2 };
    const r = w.spawnEnemy('riveter', mid); r.hp = r.maxHp = 500;
    w.drainEvents();
    const all: GameEvent[] = [];
    all.push(...stepAll(press(mid, 'skill2Pressed'), input({ aim: a2, spearPressed: true })));
    for (let i = 0; i < 150 && B.spear.state !== 'held'; i++) all.push(...stepAll(input({ aim: mid }), input({ aim: a2 })));
    const place = all.find(e => e.type === 'sealPlace');
    const ign = all.find(e => e.type === 'ignite') as any;
    const hook = all.find(e => e.type === 'hook');
    const emberHits = hitsOf(all, 'ember');
    check('Duo: sigiliul lui A are pid A, cârligul și aprinderea au pid B',
      !!place && place.pid === 'A' && !!hook && hook.pid === 'B' && !!ign && ign.pid === 'B' && ign.enemyId === r.id,
      `place=${place?.pid} hook=${hook?.pid} ignite=${ign?.pid}`);
    check('Duo: inamicul aprins arde (daune ember după ignite) și ambii jucători văd aceeași viață',
      emberHits.length >= 2 && r.hp < r.maxHp && w.enemyById(r.id) === r && A.hero.hp > 0 && B.hero.hp > 0,
      `daune=${r.maxHp - r.hp}`);
    // Atribuire: ticurile sigiliului pe A (cât e în sigiliu), arderea pe B.
    check('Duo: daunele sigiliului sunt atribuite lui A, arderea lui B',
      emberHits.some(e => e.pid === 'A') && emberHits.some(e => e.pid === 'B'));
  }
  {
    // Eliberat amețit în sigiliu rămâne amețit mai mult decât stun-ul normal.
    const mk = (inSeal: boolean) => {
      const w = fresh(51);
      w.hero.pos = { x: 0, y: 380 };
      const e = w.spawnEnemy('riveter', { x: 0, y: 250 }); e.hp = e.maxHp = 9999;
      if (inSeal) w.step(DT, press({ x: 0, y: 250 }, 'skill2Pressed'));
      e.stun = 0.5;
      let t = 0;
      while (t < 3 && (e.stun > 0 || e.state === 'stunned')) { w.step(DT, input()); t += DT; }
      return t;
    };
    const free = mk(false), held = mk(true);
    check('Amețit în sigiliu rămâne amețit în plus (max ~1 s)', held > free + 0.7 && held < free + 1.4, `fără=${free.toFixed(2)} în sigiliu=${held.toFixed(2)}`);
  }
  {
    // Jar pe lanț prelungește sigiliul prin care trece dâra.
    const run1 = (mod: ModId) => {
      const w = fresh(52, mod);
      w.hero.pos = { x: 0, y: 380 };
      const a2 = { x: 300, y: 0 };
      throwAndEmbed(w, a2);
      const mid = { x: (w.spear.pos.x + w.hero.pos.x) / 2, y: (w.spear.pos.y + w.hero.pos.y) / 2 };
      w.step(DT, press(mid, 'skill2Pressed'));
      w.step(DT, input({ aim: a2, spearPressed: true }));
      until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2);
      return (w.hazards.find(h => h.kind === 'seal') as any)?.life ?? 0;
    };
    const base = run1('none'), ext = run1('ember_chain');
    check('Jar pe lanț prelungește puțin sigiliul străbătut', ext > base + 0.2 && ext < base + 1.1, `bază=${base.toFixed(2)} cu jar=${ext.toFixed(2)}`);
  }
  {
    // gear.spearDamageMul se aplică suliței; fără el, mecanica rămâne cea veche (24 la retur).
    const dmg = (mul: number) => {
      const w = fresh(53);
      w.hero.pos = { x: 0, y: 380 };
      w.player('p1')!.loadout.gear.spearDamageMul = mul;
      const aim = { x: 300, y: 0 };
      throwAndEmbed(w, aim);
      const g = tank(w, { x: (w.spear.pos.x + w.hero.pos.x) / 2, y: (w.spear.pos.y + w.hero.pos.y) / 2 });
      w.step(DT, input({ aim, spearPressed: true }));
      const ev = until(w, w => w.spear.state === 'held', () => input({ aim }), 2);
      return hitsOf(ev, 'return')[0]?.amount ?? 0;
    };
    check('spearDamageMul se aplică returului (24 → 36 la ×1.5)', dmg(1) === CFG.spear.returnDamage && dmg(1.5) === Math.round(CFG.spear.returnDamage * 1.5), `${dmg(1)} / ${dmg(1.5)}`);
  }
}
