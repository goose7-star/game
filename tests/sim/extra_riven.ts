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
}
