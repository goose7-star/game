// Teste Riven: combo/buffer, sulița (fazele de lovire, rechemare în zbor, clopot, moartea eroului), modificatori.
import { World, damageEnemy } from '../../src/sim/world';
import type { GameEvent, ModId, Vec } from '../../src/sim/types';
import { CFG } from '../../src/sim/config';
import { dist, distPointSeg } from '../../src/sim/math';
import { inObstacle, insideGeom } from '../../src/sim/geom';
import { heroCcDuration } from '../../src/sim/skills';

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

  // ═════════ Etapa 2: magii pe sloturi, Nova, Furtuna, evoluții, efecte de echipament ═════════
  {
    const NOG = { sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0, meleeDamageMul: 1, returnDamageMul: 1, spellDamageMul: 1, spellCdMul: 1, armor: 0, ccResist: 0, moveSpeedMul: 1, dashCdMul: 1, effects: [] as string[] };
    /** Lume solo cu loadout (sloturi, evoluții, echipament). */
    const solo = (seed: number, o: { q?: string; e?: string; evo?: any; runes?: string[]; gear?: any; mod?: ModId } = {}) => {
      const lo: any = { permanentRunes: [], level: 1, gear: { ...NOG, ...(o.gear ?? {}) }, skills: { q: o.q ?? 'bolt', e: o.e ?? 'seal' }, unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], evolutions: o.evo ?? {} };
      const w = new World(seed, { players: [{ id: 'p1', name: 'A', loadout: lo }], mod: o.mod });
      w.debugSkipTo('arena');
      clearEnemies(w);
      w.director.clearT = -1e9;
      w.player('p1')!.runes.push(...((o.runes ?? []) as any));
      w.drainEvents();
      return w;
    };
    /** Țintă fixă (manechin lovibil de orice). */
    const post = (w: World, pos: Vec, hp = 9999) => { const e = w.spawnEnemy('dummy', pos); e.returnOnly = false; e.hp = e.maxHp = hp; return e; };
    const q = (aim: Vec) => input({ aim, skill1Pressed: true } as any);
    const e2 = (aim: Vec) => input({ aim, skill2Pressed: true } as any);
    const idle = (aim: Vec) => () => input({ aim });
    const runEv = (w: World, sec: number, mk: () => any) => { const ev: GameEvent[] = []; for (let i = 0; i < Math.round(sec / DT); i++) { w.step(DT, mk()); ev.push(...w.drainEvents()); } return ev; };
    const dmgFrom = (ev: GameEvent[], id: number, src: string) => ev.filter((e: any) => e.type === 'hit' && e.enemyId === id && e.source === src).reduce((a: number, e: any) => a + e.amount, 0);

    // ── Sloturi: Q/E lansează magia echipată ──
    {
      const w = solo(100, { q: 'nova', e: 'bolt' });
      w.hero.pos = { x: 0, y: 380 };
      const d = post(w, { x: 0, y: 250 });
      w.step(DT, q({ x: 0, y: 250 }));
      const ev1 = w.drainEvents();
      w.step(DT, e2({ x: 0, y: 250 }));
      const ev2 = w.drainEvents();
      check('Sloturi: Q lansează Nova (nu Fulger), E lansează Fulgerul',
        ev1.some(e => e.type === 'nova') && !ev1.some(e => e.type === 'bolt') && ev2.some(e => e.type === 'bolt') && (w.hero.novaCd ?? 0) > 6 && (w.hero.boltCd ?? 0) > 3 && d.hp < d.maxHp);
      const w2 = solo(101, { q: 'storm', e: 'seal' });
      w2.hero.pos = { x: 250, y: 420 };
      w2.step(DT, q({ x: 250, y: 180 }));
      check('Sloturi: Furtuna pe Q plasează hazardul storm cu contur imediat (stormPlace)',
        w2.hazards.some(h => h.kind === 'storm') && w2.drainEvents().some(e => e.type === 'stormPlace'));
    }

    // ── Reîncărcări × spellCdMul (Fulgerul și × boltCdMul) și daune × spellDamageMul ──
    {
      const cds: Record<string, number> = {};
      for (const sk of ['bolt', 'seal', 'nova', 'storm']) {
        const w = solo(102, { q: sk, gear: { spellCdMul: 0.5, boltCdMul: 0.7 } });
        w.hero.pos = { x: 250, y: 420 };
        post(w, { x: 250, y: 300 });
        w.step(DT, q({ x: 250, y: 300 }));
        cds[sk] = (w.hero as any)[sk + 'Cd'];
      }
      const exp = { bolt: 3.5 * 0.5 * 0.7, seal: 8 * 0.5, nova: 7 * 0.5, storm: 9 * 0.5 } as Record<string, number>;
      check('Reîncărcări × spellCdMul 0.5 (Fulger și × boltCdMul 0.7): 1.23 / 4 / 3.5 / 4.5 s',
        Object.keys(exp).every(k => Math.abs(cds[k] - exp[k]) < 0.05), JSON.stringify(cds));
      const w = solo(103, { gear: { spellDamageMul: 1.5 } });
      w.hero.pos = { x: 0, y: 380 };
      const d = post(w, { x: 0, y: 250 });
      w.step(DT, q({ x: 0, y: 250 }));
      check('spellDamageMul 1.5: Fulger 22 → 33', d.maxHp - d.hp === 33, `${d.maxHp - d.hp}`);
    }

    // ── Fulger: Suprasarcină ──
    {
      const w = solo(104, { evo: { bolt: 'overcharge' } });
      w.hero.pos = { x: 0, y: 380 };
      const d = post(w, { x: 0, y: 250 });
      const dm: number[] = [], ch: number[] = [];
      const all: GameEvent[] = [];
      for (let i = 0; i < 3; i++) {
        w.hero.boltCd = 0;
        const hp = d.hp;
        w.step(DT, q({ x: 0, y: 250 }));
        run(w, 0.15, idle({ x: 0, y: 0 }));
        all.push(...w.drainEvents());
        dm.push(hp - d.hp); ch.push(d.ai.charge ?? 0);
      }
      const burst = all.find((e: any) => e.type === 'overcharge' && e.burst) as any;
      check('Suprasarcină: 22, 22, apoi descărcare ×3 (66); încărcături 1,2,0 pe e.ai.charge; eveniment overcharge cu pos',
        dm.join() === '22,22,66' && ch.join() === '1,2,0' && !!burst && !!burst.pos && w.player('p1')!.build.overchargeBurst === 1, `daune=${dm} charge=${ch}`);
    }

    // ── Aceeași rună din atelier + altar se aplică o singură dată ──
    {
      const chain = (evo: any, runes: string[]) => {
        const w = solo(105, { evo, runes });
        w.hero.pos = { x: 0, y: 380 };
        const a = post(w, { x: 0, y: 250 }), b = post(w, { x: 100, y: 250 }), c = post(w, { x: 200, y: 250 });
        w.step(DT, q({ x: 0, y: 250 }));
        const ev = w.drainEvents();
        return [a, b, c].map(e => e.maxHp - e.hp).join() + '|' + ev.filter(e => e.type === 'bolt').length;
      };
      const one = chain({ bolt: 'chain_bolt' }, []), alt = chain({}, ['chain_bolt']), both = chain({ bolt: 'chain_bolt' }, ['chain_bolt']);
      check('chain_bolt din atelier + altar = o singură sursă (daune și salturi egale)', one === both && alt === both && one === '22,15,0|2', `atelier=${one} altar=${alt} ambele=${both}`);
      const oc = (evo: any, runes: string[]) => {
        const w = solo(106, { evo, runes });
        w.hero.pos = { x: 0, y: 380 };
        const d = post(w, { x: 0, y: 250 });
        for (let i = 0; i < 3; i++) { w.hero.boltCd = 0; w.step(DT, q({ x: 0, y: 250 })); run(w, 0.15, idle({ x: 0, y: 0 })); }
        return d.maxHp - d.hp;
      };
      check('overcharge din atelier + altar: descărcarea rămâne ×3 (110 total)', oc({ bolt: 'overcharge' }, ['overcharge']) === 110 && oc({ bolt: 'overcharge' }, []) === 110);
    }

    // ── Sigiliu: Vatră vie și Legătura sigiliului (tragere cu Cârligul prin sigiliu) ──
    const hookThroughSeal = (o: any, extra?: (w: World) => void) => {
      const w = solo(107, { mod: 'split_hook', ...o });
      w.hero.pos = { x: 0, y: 380 };
      const a2 = { x: 300, y: 0 };
      throwAndEmbed(w, a2);
      const sp = { ...w.spear.pos }, hp = { ...w.hero.pos };
      const at = (t: number) => ({ x: sp.x + (hp.x - sp.x) * t, y: sp.y + (hp.y - sp.y) * t });
      w.step(DT, e2(at(0.5)));
      const g = w.spawnEnemy('grunt', at(0.15)); g.hp = g.maxHp = 9999;
      extra?.(w);
      const life0 = (w.hazards.find(h => h.kind === 'seal') as any).life;
      w.drainEvents();
      w.step(DT, input({ aim: a2, spearPressed: true }));
      const ev = until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2);
      const seal = w.hazards.find(h => h.kind === 'seal') as any;
      return { w, ev, g, life0, seal, n: ev.filter(e => e.type === 'hook').length };
    };
    {
      const base = hookThroughSeal({}), hearth = hookThroughSeal({ evo: { seal: 'living_hearth' } });
      const ext = hearth.ev.filter(e => e.type === 'hearthExtend');
      const gain = (hearth.seal.life - hearth.life0) - (base.seal.life - base.life0);
      check('Vatră vie: prima tragere reușită în sigiliu îl prelungește cu 2 s, o singură dată',
        base.n === 1 && hearth.n === 1 && ext.length === 1 && Math.abs(gain - 2) < 0.05 && !base.ev.some(e => e.type === 'hearthExtend'), `câștig=${gain.toFixed(2)} ext=${ext.length}`);
      // A doua tragere în același sigiliu: fără prelungire.
      const w = hearth.w;
      const a2 = { x: 300, y: 0 };
      throwAndEmbed(w, a2);
      const life1 = hearth.seal.life;
      const sp = { ...w.spear.pos }, hp = { ...w.hero.pos };
      const g2 = w.spawnEnemy('grunt', { x: sp.x + (hp.x - sp.x) * 0.15, y: sp.y + (hp.y - sp.y) * 0.15 }); g2.hp = g2.maxHp = 9999;
      w.drainEvents();
      w.step(DT, input({ aim: a2, spearPressed: true }));
      const ev2 = until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2);
      check('Vatră vie: a doua tragere în același sigiliu nu-l mai prelungește', !ev2.some(e => e.type === 'hearthExtend') && hearth.seal.life < life1, `life ${life1.toFixed(2)}→${hearth.seal.life.toFixed(2)}`);
    }
    {
      let other: any = null;
      const r = hookThroughSeal({ gear: { effects: ['binding_pull'] } }, (w) => {
        const s = w.hazards.find(h => h.kind === 'seal') as any;
        other = post(w, { x: s.pos.x + 30, y: s.pos.y });
      });
      const pulses = r.ev.filter(e => e.type === 'bindingPulse');
      const none = hookThroughSeal({});
      check('Legătura sigiliului: inamicul ușor tras în sigiliu → un puls care încetinește cercul (slow 50%)',
        pulses.length === 1 && (other.slowT ?? 0) > 1 && other.slow === 0.5 && r.w.player('p1')!.build.bindingPulse === 1 && !none.ev.some(e => e.type === 'bindingPulse'),
        `pulsuri=${pulses.length} slowT=${other.slowT}`);
    }

    // ── Nova de gheață + evoluții ──
    {
      const nova = (o: any) => {
        const w = solo(108, { q: 'nova', ...o });
        w.hero.pos = { x: 0, y: 380 };
        const near = post(w, { x: 0, y: 230 }), far = post(w, { x: 0, y: 120 });
        const gr = w.spawnEnemy('grunt', { x: 60, y: 380 }); gr.hp = gr.maxHp = 9999;
        const ev = runEv(w, 0.02, () => q({ x: 0, y: 0 }));
        ev.push(...runEv(w, 0.6, idle({ x: 0, y: 0 })));
        return { w, ev, near, far, gr };
      };
      const n = nova({});
      const ne = n.ev.find(e => e.type === 'nova') as any;
      check('Nova: inel din erou (rază 180): 18 daune + încetinire 50% ~2 s; cel de la 260 neatins; reîncărcare 7 s',
        dmgFrom(n.ev, n.near.id, 'nova') === 18 && n.near.slow === 0.5 && (n.near.slowT ?? 0) > 1.2 && dmgFrom(n.ev, n.far.id, 'nova') === 0 && ne?.radius === 180 && ne.frozen === false
        && (n.w.hero.novaCd ?? 0) > 6 && n.gr.stun <= 0, `near=${dmgFrom(n.ev, n.near.id, 'nova')} slowT=${n.near.slowT}`);
      const f = nova({ evo: { nova: 'frozen_core' } });
      check('Miez înghețat: inamicul de lângă erou e înghețat 1,5 s (stun), cel din inel doar încetinit',
        f.ev.some(e => e.type === 'freeze' && (e as any).enemyId === f.gr.id) && f.gr.stun > 0.8 && f.w.player('p1')!.build.frozen === 1 && (f.ev.find(e => e.type === 'nova') as any).frozen === true,
        `stun=${f.gr.stun.toFixed(2)}`);
      const pw = nova({ evo: { nova: 'polar_wave' } });
      check('Undă polară: raza ×2 (360) prinde și inamicul de la 260', dmgFrom(pw.ev, pw.far.id, 'nova') === 18 && (pw.ev.find(e => e.type === 'nova') as any).radius === 360);
      // Încetinirea chiar reduce deplasarea (până când AI-ul folosește enemySpeedMul).
      const moved = (slow: boolean) => {
        const w = solo(109);
        w.hero.pos = { x: 0, y: 400 };
        const g = w.spawnEnemy('grunt', { x: 0, y: 100 }); g.ai.cd = 99;
        if (slow) { g.slow = 0.5; g.slowT = 5; }
        const y0 = g.pos.y;
        run(w, 0.5, idle({ x: 0, y: 0 }));
        return g.pos.y - y0;
      };
      const a = moved(false), b = moved(true);
      check('Încetinirea 50% înjumătățește deplasarea inamicului', b > a * 0.35 && b < a * 0.65, `normal=${a.toFixed(0)} încetinit=${b.toFixed(0)}`);
    }

    // ── Furtuna celor Trei Fulgere ──
    {
      const C = { x: 250, y: 180 };
      /** Eroul la (250,420); paratrăsnete la (250,70), (345,235), (155,235); manechin pe latura de jos și unul în centru. */
      const storm = (o: any, spearAim: Vec | null, recallAt = -1, extra?: (w: World) => void) => {
        const w = solo(110, { q: 'storm', ...o });
        w.hero.pos = { x: 250, y: 420 };
        if (spearAim) throwAndEmbed(w, spearAim);
        const edge = post(w, { x: 250, y: 238 }), mid = post(w, C);
        extra?.(w);
        w.drainEvents();
        w.step(DT, q(C));
        const hz = w.hazards.find(h => h.kind === 'storm') as any;
        const ready0 = !!hz?.spearReady;
        const ev: GameEvent[] = [...w.drainEvents()];
        for (let i = 0; i < Math.round(2 / DT); i++) {
          const t = i * DT;
          w.step(DT, recallAt >= 0 && Math.abs(t - recallAt) < DT / 2 ? input({ aim: C, spearPressed: true }) : input({ aim: C }));
          ev.push(...w.drainEvents());
        }
        return { w, ev, hz, ready0, edge, mid, centers: ev.filter(e => e.type === 'stormCenter') as any[] };
      };
      const outside = storm({}, { x: -150, y: 420 });
      const arcs = outside.ev.filter(e => e.type === 'stormArc');
      check('Furtuna: arcul închide triunghiul (3 laturi) și lovește latura (26); sulița în EXTERIOR → fără centru',
        arcs.length === 3 && dmgFrom(outside.ev, outside.edge.id, 'storm') === 26 && dmgFrom(outside.ev, outside.mid.id, 'storm') === 0 && outside.centers.length === 0 && !outside.ready0,
        `arce=${arcs.length} latură=${dmgFrom(outside.ev, outside.edge.id, 'storm')} centru=${outside.centers.length}`);
      // Sulița aruncată în centru după plasare (aceeași țintire).
      const inS = (() => {
        const w = solo(111, { q: 'storm' });
        w.hero.pos = { x: 250, y: 420 };
        const edge = post(w, { x: 250, y: 238 }), mid = post(w, C);
        w.step(DT, input({ aim: C, skill1Pressed: true, spearPressed: true } as any));
        const hz = w.hazards.find(h => h.kind === 'storm') as any;
        const ev: GameEvent[] = [...w.drainEvents()];
        let readySeen = false;
        for (let i = 0; i < Math.round(2 / DT); i++) { w.step(DT, input({ aim: C })); if (hz.spearReady) readySeen = true; ev.push(...w.drainEvents()); }
        return { w, ev, edge, mid, readySeen, centers: ev.filter(e => e.type === 'stormCenter') as any[] };
      })();
      check('Furtuna: sulița înfiptă în INTERIOR → arc central (34) la sulița, spearReady pentru vârf, contor stormCenter',
        inS.centers.length === 1 && dmgFrom(inS.ev, inS.mid.id, 'storm') === 34 && inS.readySeen && inS.w.player('p1')!.build.stormCenter === 1,
        `centre=${inS.centers.length} mid=${dmgFrom(inS.ev, inS.mid.id, 'storm')} ready=${inS.readySeen}`);
      const recalled = storm({}, C, 0.5);
      check('Furtuna: sulița rechemată înainte de descărcare → fără centru', recalled.ready0 && recalled.centers.length === 0 && dmgFrom(recalled.ev, recalled.mid.id, 'storm') === 0);
      const eye = storm({ evo: { storm: 'storm_eye' } }, C);
      check('Ochiul furtunii: a doua descărcare centrală după 0.25 s', eye.centers.length === 2 && eye.centers[1].second && dmgFrom(eye.ev, eye.mid.id, 'storm') === 34 + 20,
        `centre=${eye.centers.length} dmg=${dmgFrom(eye.ev, eye.mid.id, 'storm')}`);
      const eyeOut = storm({ evo: { storm: 'storm_eye' } }, { x: -150, y: 420 });
      let outer: any = null;
      const front = storm({ evo: { storm: 'storm_front' } }, { x: -150, y: 420 }, -1, (w) => { outer = post(w, { x: 420, y: 250 }); });
      const fr = front.ev.filter(e => e.type === 'stormFront') as any[];
      check('Front de furtună: după închidere, paratrăsnetele lovesc inamicul din exterior (≤220)', fr.length === 3 && fr.some(e => e.enemyId === outer.id) && !fr.some(e => e.enemyId === front.mid.id) && dmgFrom(front.ev, outer.id, 'storm') === 18 && !outside.ev.some(e => e.type === 'stormFront') && eyeOut.centers.length === 0,
        `arce=${fr.length} dmg=${dmgFrom(front.ev, outer.id, 'storm')}`);
      // lightning_tip: sulița la 20 sub latura de jos (în afara triunghiului).
      const tipNo = storm({}, { x: 250, y: 258 }), tipYes = storm({ gear: { effects: ['lightning_tip'] } }, { x: 250, y: 258 });
      check('Vârf de paratrăsnet: sulița la marginea triunghiului (+30) activează centrul doar cu efectul', tipNo.centers.length === 0 && tipYes.centers.length === 1,
        `fără=${tipNo.centers.length} cu=${tipYes.centers.length}`);
      const dm = storm({ gear: { spellDamageMul: 1.5 } }, null);
      check('Furtuna: daune × spellDamageMul (26 → 39)', dmgFrom(dm.ev, dm.edge.id, 'storm') === 39);
    }
    {
      // Plasarea la marginea camerei / lângă clopot / într-o cameră dreptunghiulară rămâne în interior.
      const okRods = (w: World) => {
        const hz = w.hazards.find(h => h.kind === 'storm') as any;
        return !!hz && hz.rods.every((r: Vec) => insideGeom(w.geom, r, 10) && !inObstacle(w.geom, r, 10));
      };
      const cases: [Vec, Vec, any?][] = [
        [{ x: 480, y: 0 }, { x: 900, y: 0 }],
        [{ x: 0, y: -480 }, { x: 0, y: -1200 }],
        [{ x: 200, y: 0 }, { x: 0, y: 0 }],
        [{ x: 250, y: 150 }, { x: 600, y: 500 }, { shape: { type: 'rect', hw: 320, hh: 200 }, obstacles: [] }],
      ];
      const res = cases.map(([hp, aim, geom]) => {
        const w = solo(112, { q: 'storm' });
        if (geom) w.geom = geom;
        w.hero.pos = { ...hp };
        w.step(DT, q(aim));
        return okRods(w);
      });
      check('Furtuna la marginea camerei / lângă clopot / în colțul unei camere dreptunghiulare: paratrăsnetele rămân în interior', res.every(Boolean), res.join());
    }

    // ── Efecte de echipament pe retur ──
    {
      const ember = (effects: string[]) => {
        const w = solo(113, { gear: { effects } });
        w.hero.pos = { x: 0, y: 380 };
        const a2 = { x: 300, y: 0 };
        throwAndEmbed(w, a2);
        const sp = { ...w.spear.pos }, hp = { ...w.hero.pos };
        const at = (t: number) => ({ x: sp.x + (hp.x - sp.x) * t, y: sp.y + (hp.y - sp.y) * t });
        w.step(DT, e2(at(0.45)));
        const before = post(w, at(0.12)), after = post(w, at(0.8));
        w.drainEvents();
        w.step(DT, input({ aim: a2, spearPressed: true }));
        let ignitedSeen = false;
        const ev = until(w, w => { if (w.spear.ignited) ignitedSeen = true; return w.spear.state === 'held'; }, () => input({ aim: a2 }), 2);
        ev.push(...runEv(w, 1.2, idle(a2)));
        return { w, ev, before, after, ignitedSeen };
      };
      const on = ember(['ember_return']), off = ember([]);
      check('Suliță aprinsă: după sigiliu, ținta lovită primește foc (+8) și arde; cea dinainte nu; câmp spear.ignited; contor spearIgnite',
        on.ev.some(e => e.type === 'spearIgnite') && on.ignitedSeen && dmgFrom(on.ev, on.after.id, 'ember') >= 8 + 4 && dmgFrom(on.ev, on.before.id, 'ember') === 0
        && dmgFrom(off.ev, off.after.id, 'ember') === 0 && !off.ev.some(e => e.type === 'spearIgnite') && on.w.player('p1')!.build.spearIgnite === 1 && !on.w.spear.ignited,
        `după=${dmgFrom(on.ev, on.after.id, 'ember')} înainte=${dmgFrom(on.ev, on.before.id, 'ember')}`);
    }
    {
      const charged = (n: number) => {
        const w = solo(114, { gear: { effects: ['charged_return'] } });
        w.hero.pos = { x: 0, y: 380 };
        const a2 = { x: 300, y: 0 };
        throwAndEmbed(w, a2);
        const sp = { ...w.spear.pos }, hp = { ...w.hero.pos };
        for (let i = 0; i < n; i++) post(w, { x: sp.x + (hp.x - sp.x) * (0.3 + 0.3 * i), y: sp.y + (hp.y - sp.y) * (0.3 + 0.3 * i) });
        w.drainEvents();
        w.step(DT, input({ aim: a2, spearPressed: true }));
        const ev = until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2);
        return { w, ev };
      };
      const one = charged(1), two = charged(2);
      const primed = two.w.hero.boltPrimed === true && two.ev.some(e => e.type === 'boltPrimed' && !(e as any).consumed) && !one.w.hero.boltPrimed;
      // Următorul Fulger (fără chain_bolt) sare o dată.
      const w = two.w;
      w.enemies = [];
      post(w, { x: w.hero.pos.x, y: w.hero.pos.y - 150 }); post(w, { x: w.hero.pos.x + 90, y: w.hero.pos.y - 150 });
      w.hero.boltCd = 0;
      w.drainEvents();
      w.step(DT, q({ x: w.hero.pos.x, y: w.hero.pos.y - 150 }));
      const ev = w.drainEvents();
      check('Retur încărcat: returul prin 2 inamici pregătește Fulgerul (1 inamic nu); următorul Fulger face un salt în plus și consumă',
        primed && ev.filter(e => e.type === 'bolt').length === 2 && !w.hero.boltPrimed && ev.some(e => e.type === 'boltPrimed' && (e as any).consumed) && w.player('p1')!.build.primedBolt === 1,
        `primed=${primed} bolts=${ev.filter(e => e.type === 'bolt').length}`);
    }

    // ── Multiplicatori de echipament pe erou / suliță ──
    {
      const w = solo(115, { gear: { meleeDamageMul: 2 } });
      w.hero.pos = { x: 0, y: 380 };
      const d = post(w, { x: 0, y: 320 });
      w.step(DT, input({ aim: { x: 0, y: 320 }, meleePressed: true }));
      const melee = d.maxHp - d.hp;
      const ret = (mul: number) => {
        const w = solo(116, { gear: { returnDamageMul: mul } });
        w.hero.pos = { x: 0, y: 380 };
        const a2 = { x: 300, y: 0 };
        const t = post(w, { x: 150, y: 190 });
        w.step(DT, input({ aim: a2, spearPressed: true }));
        const ev = until(w, w => w.spear.state === 'embedded', () => input({ aim: a2 }), 2);
        const g = post(w, { x: (w.spear.pos.x + 0) / 2, y: (w.spear.pos.y + 380) / 2 + 40 });
        w.step(DT, input({ aim: a2, spearPressed: true }));
        ev.push(...until(w, w => w.spear.state === 'held', () => input({ aim: a2 }), 2));
        return { thr: dmgFrom(ev, t.id, 'throw'), ret: dmgFrom(ev, g.id, 'return') };
      };
      const r1 = ret(1), r2 = ret(1.5);
      const sp = (mul: number) => { const w = solo(117, { gear: { moveSpeedMul: mul, dashCdMul: 0.5 } }); w.hero.pos = { x: 0, y: 380 }; run(w, 0.5, () => input({ move: { x: 1, y: 0 }, aim: { x: 0, y: 0 } })); const v = w.hero.vel.x; w.step(DT, input({ aim: { x: 0, y: 0 }, dashPressed: true })); return { v, dcd: w.hero.dashCd }; };
      const s1 = sp(1), s2 = sp(1.2);
      const pl = w.player('p1')!; pl.loadout.gear.ccResist = 0.5;
      check('Echipament: meleeDamageMul ×2 (11→22), returnDamageMul doar pe retur (24→36, aruncarea 10), moveSpeedMul ×1.2, dashCdMul ×0.5, ccResist',
        melee === 22 && r1.ret === 24 && r2.ret === 36 && r2.thr === r1.thr && Math.abs(s2.v / s1.v - 1.2) < 0.02 && Math.abs(s1.dcd - 0.45) < 0.02 && heroCcDuration(pl, 1) === 0.5,
        `melee=${melee} ret=${r1.ret}/${r2.ret} thr=${r1.thr}/${r2.thr} v=${s1.v.toFixed(0)}/${s2.v.toFixed(0)} dash=${s1.dcd}`);
    }
  }
}
