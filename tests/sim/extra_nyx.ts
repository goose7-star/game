// Teste Nyx: expediția „Turnătoria Clopotului” (camere, porți, altar, jeturi de foc, boss în două faze, duo, ridicare, înfrângere),
// plus atacurile inamicilor și ale bossului.
import { World, damageEnemy } from '../../src/sim/world';
import { chooseRune } from '../../src/sim/director';
import type { Enemy, GameEvent, Hazard, RuneId, Telegraph, Vec } from '../../src/sim/types';
import { dist } from '../../src/sim/math';

export default async function (t: any) {
  const { check, input, run, clearEnemies, DT } = t;
  const heal = (w: World) => { for (const p of w.players) if (p.hero.alive) p.hero.hp = p.hero.maxHp; };
  const duo = (seed: number) => new World(seed, { players: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] });
  const D = (w: World) => w.director.dungeon;
  const idle = (w: World) => Object.fromEntries(w.players.map(p => [p.id, input({ aim: { x: 0, y: -200 } })]));
  const bossOf = (w: World) => w.enemies.find(e => e.kind === 'boss')!;
  /** Un pas scriptat: ucide tot ce e „obiectiv” și rezolvă interacțiunile camerei (modul „jucător perfect”). */
  const autoplay = (w: World, o: { killBoss?: boolean } = {}) => {
    const d = w.director;
    const room = d.rt.def;
    for (const e of w.enemies) {
      if (e.ai.target) continue;
      if (e.kind === 'boss') { if (o.killBoss !== false && e.vulnerable && Math.floor(w.time * 60) % 18 === 0) damageEnemy(w, e, 40, 'melee'); continue; }
      if (e.kind === 'dummy') { if (e.returnOnly) { if (d.rt.t > 1) damageEnemy(w, e, 999, 'return'); } else damageEnemy(w, e, 999, 'melee'); continue; }
      if (d.rt.t > 0 && e.stateT > 2.5) damageEnemy(w, e, 999, 'melee');
    }
    const relic = w.pickups.find(p => p.kind === 'relic');
    if (relic) for (const p of w.players) p.hero.pos = { x: relic.pos.x, y: relic.pos.y };
    for (const p of w.players) if (p.choosingMod) w.chooseMod('split_hook', p.id);
    if (room.altar) {
      const tg = w.enemies.find(e => e.ai.target);
      for (const p of w.players) {
        if (!d.rt.chosen[p.id] && !p.choosingRune) p.hero.pos = { x: room.altar.pos.x, y: room.altar.pos.y + 90 };
        if (p.choosingRune) chooseRune(w, p.id, d.rt.offers[p.id][0]);
        else if (d.rt.chosen[p.id] && !d.rt.hit[p.id] && tg) { w.cur = p; damageEnemy(w, tg, 5, 'bolt'); w.hitstop = 0; }
      }
    }
    if (D(w).gateOpen && D(w).gatePos) for (const p of w.players) p.hero.pos = { x: D(w).gatePos!.x, y: D(w).gatePos!.y };
  };

  // ───────── Expediția completă, solo: 4 camere până la victorie ─────────
  {
    const w = new World(7);
    const rooms: string[] = [], gates: string[] = [], phases: string[] = [];
    let msgs = 0, first = D(w).roomId, maxProg = 0, objSeen = new Set<string>(), relicDropped = false, timeAtBell = 0, bossSeen = false;
    for (let i = 0; i < 60 * 900 && !w.over; i++) {
      w.step(DT, idle(w));
      heal(w);
      objSeen.add(D(w).objective);
      maxProg = Math.max(maxProg, D(w).progress.cur);
      if (w.pickups.some(p => p.kind === 'relic')) relicDropped = true;
      if (bossOf(w)) bossSeen = true;
      for (const e of w.drainEvents() as GameEvent[]) {
        if (e.type === 'roomEnter') { rooms.push(e.roomId); if (e.roomId === 'bell') timeAtBell = w.time; }
        if (e.type === 'gateOpen') gates.push(e.roomId);
        if (e.type === 'phase') phases.push(e.phase);
        if (e.type === 'message') msgs++;
      }
      autoplay(w);
    }
    check('Expediție solo: începe în Sala Lanțurilor', first === 'chains' && rooms[0] === 'chains', `prima=${first}`);
    check('Expediție solo: camerele în ordine chains > furnaces > altar > bell', rooms.join('>') === 'chains>furnaces>altar>bell', rooms.join('>'));
    check('Expediție solo: poarta s-a deschis în primele 3 camere (gateOpen)', gates.join(',') === 'chains,furnaces,altar', gates.join(','));
    check('Expediție solo: victory după învingerea Turnătorului', w.phase === 'victory' && bossSeen && phases.includes('boss') && phases.at(-1) === 'victory', `t=${w.time.toFixed(0)}s faze=${phases.join('>')}`);
    check('Expediție solo: relicva cade în Cuptoare și obiectivele se schimbă (curăță / supape / rună / boss)',
      relicDropped && ['Curăță sala', 'Distruge cele 3 supape', 'Alege o rună la altar', 'Învinge Turnătorul'].every(o => objSeen.has(o)) && maxProg > 0, [...objSeen].join(' | '));
    check('Expediție solo: mesaje explicative emise', msgs >= 6, `mesaje=${msgs}`);
    void timeAtBell;
  }

  // ───────── Sala Lanțurilor: geometrie rect, manechine returnOnly, apoi Zgură, spațiu lateral ─────────
  {
    const w = new World(21);
    const g = w.geom;
    const dm = w.enemies.filter(e => e.kind === 'dummy');
    check('Lanțuri: coridor rect lung cu spațiu lateral', g.shape.type === 'rect' && g.shape.hw >= 700 && g.shape.hh >= 250 && g.shape.hw > g.shape.hh * 2);
    check('Lanțuri: 3 manechine returnOnly la început, fără Zgură încă', dm.length === 3 && dm.every(e => e.returnOnly) && !w.enemies.some(e => e.kind === 'grunt'));
    check('Lanțuri: eroul apare la intrare, obiectiv „Curăță sala” 0/…', w.hero.pos.x < -500 && D(w).objective === 'Curăță sala' && D(w).progress.cur === 0 && D(w).progress.max === 3 + 14);
    check('Lanțuri: poarta închisă, în capătul opus', !D(w).gateOpen && D(w).gatePos!.x > 600);
    for (const e of dm) damageEnemy(w, e, 999, 'return');
    run(w, 1);
    check('Lanțuri: manechinele sparte nu deschid poarta (urmează Zgurile)', !D(w).gateOpen && D(w).progress.cur === 3);
    run(w, 3.5);
    check('Lanțuri: după manechine apar grupuri de Zgură', w.enemies.some(e => e.kind === 'grunt'));
  }

  // ───────── Cuptoare: jet de foc semnalizat înainte de a răni ─────────
  {
    const w = new World(22);
    w.debugSkipTo('furnaces');
    const jets = () => w.hazards.filter(h => h.kind === 'firejet') as Extract<Hazard, { kind: 'firejet' }>[];
    check('Cuptoare: 4 jeturi, obstacole furnace, 3 supape de distrus', jets().length === 4 && w.geom.obstacles.filter(o => o.kind === 'furnace').length === 4 && w.enemies.filter(e => e.ai.valve).length === 3 && D(w).objective === 'Distruge cele 3 supape');
    // Eroul stă în fâșia jetului din stânga (x=-400) și în una liberă (x=-300), nevătămat altfel.
    w.hero.pos = { x: -400, y: -100 };
    let warnSeen = 0, longestWarn = 0, hurtDuringNonFire = 0, hurtFire = 0, firstHurtAfterWarn = false, warnRun = 0, sawFireEv = false;
    for (let i = 0; i < 60 * 14; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 } }));
      w.enemies = w.enemies.filter(e => e.kind === 'dummy'); w.director.queue = [];
      const j = jets()[0];
      if (j.state === 'warn') { warnRun += DT; warnSeen++; longestWarn = Math.max(longestWarn, warnRun); } else warnRun = 0;
      w.hero.hp = w.hero.maxHp;
      for (const e of w.drainEvents()) {
        if (e.type === 'fireJet') sawFireEv = true;
        if (e.type === 'heroHurt' && e.source === 'fire') {
          if (j.state === 'fire') { hurtFire++; if (longestWarn >= 0.95) firstHurtAfterWarn = true; } else hurtDuringNonFire++;
        }
      }
      w.hero.invuln = j.state === 'fire' ? w.hero.invuln : w.hero.invuln;
    }
    check('Jet de foc: stare warn ~1 s (telegraph) înainte de foc', warnSeen > 0 && longestWarn >= 0.95 && longestWarn <= 1.1, `warn=${longestWarn.toFixed(2)}s`);
    check('Jet de foc: rănește doar în starea fire, nu în warn/idle', hurtFire > 0 && hurtDuringNonFire === 0 && firstHurtAfterWarn, `fire=${hurtFire} altfel=${hurtDuringNonFire}`);
    check('Jet de foc: eveniment fireJet la aprindere', sawFireEv);
    // În afara fâșiei nu rănește.
    const w2 = new World(23);
    w2.debugSkipTo('furnaces');
    w2.hero.pos = { x: -300, y: -100 };
    let hurt2 = 0;
    for (let i = 0; i < 60 * 10; i++) {
      w2.step(DT, input({ aim: { x: 0, y: 0 } }));
      w2.enemies = w2.enemies.filter(e => e.kind === 'dummy'); w2.director.queue = [];
      w2.hero.hp = w2.hero.maxHp;
      for (const e of w2.drainEvents()) if (e.type === 'heroHurt' && e.source === 'fire') hurt2++;
    }
    check('Jet de foc: pe ruta liberă între fâșii nu rănește', hurt2 === 0);
    // Supapele → stingerea cuptoarelor → relicva → poarta.
    const w3 = new World(24);
    w3.debugSkipTo('furnaces');
    let relic = false, gate = false;
    for (let i = 0; i < 60 * 120 && !gate; i++) {
      w3.step(DT, input({ aim: { x: 0, y: 0 } })); heal(w3); autoplay(w3, {});
      if (w3.pickups.some(p => p.kind === 'relic')) relic = true;
      if (D(w3).roomId !== 'furnaces') gate = true;
    }
    check('Cuptoare: supape distruse → relicvă → alegere modificator → poarta → Altar', relic && D(w3).roomId === 'altar' && w3.mod === 'split_hook', `cameră=${D(w3).roomId}`);
  }

  // ───────── Altarul Runelor ─────────
  {
    const mk = (perm: RuneId[]) => {
      const w = new World(31, { players: [{ id: 'A', name: 'A', loadout: { permanentRunes: perm, gear: { sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0 }, level: 1 } }] });
      w.debugSkipTo('altar');
      return w;
    };
    const w = mk([]);
    const tg = w.enemies.find(e => e.ai.target)!;
    check('Altar: cameră cu obstacol altar și țintă care nu e returnOnly', w.geom.obstacles.some(o => o.kind === 'altar') && !!tg && !tg.returnOnly);
    // Atingerea altarului → choosingRune.
    w.hero.pos = { x: 0, y: -100 };
    run(w, 0.2);
    check('Altar: atingerea altarului setează choosingRune', w.player('A')!.choosingRune && D(w).altar!.offers['A'].length === 2);
    check('Altar: o rună nevalidă / nepusă la dispoziție e refuzată', !chooseRune(w, 'A', 'nope' as RuneId) && w.player('A')!.choosingRune);
    // Ținta lovită cu melee nu contează; cu bolt, da; poarta cere ambele.
    damageEnemy(w, tg, 5, 'bolt'); w.hitstop = 0;
    run(w, 0.2);
    check('Altar: lovitura magică fără rună aleasă nu deschide poarta', !D(w).gateOpen);
    check('Altar: chooseRune acordă runa', chooseRune(w, 'A', 'explosive_seal') && w.player('A')!.runes.includes('explosive_seal') && !w.player('A')!.choosingRune);
    run(w, 0.2);
    check('Altar: poarta se deschide (rună aleasă + țintă lovită magic)', D(w).gateOpen && D(w).progress.cur === 1);
    const w2 = mk([]);
    const tg2 = w2.enemies.find(e => e.ai.target)!;
    w2.hero.pos = { x: 0, y: -100 }; run(w2, 0.2);
    chooseRune(w2, 'A', 'chain_bolt');
    damageEnemy(w2, tg2, 50, 'melee'); w2.hitstop = 0; run(w2, 0.3);
    check('Altar: o lovitură cu sulița/melee nu valorează ca magie', !D(w2).gateOpen);
    check('Altar: ținta se regenerează (nu moare)', tg2.alive && tg2.hp === tg2.maxHp);
    // Runa permanentă nu se oferă din nou; ambele permanente → Binecuvântarea clopotului.
    const w3 = mk(['chain_bolt']);
    w3.hero.pos = { x: 0, y: -100 }; run(w3, 0.2);
    check('Altar: oferă doar runele care nu sunt deja permanente', JSON.stringify(D(w3).altar!.offers['A']) === '["explosive_seal"]' && !chooseRune(w3, 'A', 'chain_bolt'));
    const w4 = mk(['chain_bolt', 'explosive_seal']);
    w4.hero.pos = { x: 0, y: -100 }; run(w4, 0.2);
    check('Altar: ambele rune permanente → p.altarBonus = 1.25, fără alegere', w4.player('A')!.altarBonus === 1.25 && !w4.player('A')!.choosingRune);
    // Duo: fiecare își alege individual; poarta așteaptă pe amândoi.
    const wd = duo(32);
    wd.debugSkipTo('altar');
    const tgd = wd.enemies.find(e => e.ai.target)!;
    wd.player('A')!.hero.pos = { x: 0, y: -100 };
    run(wd, 0.2);
    check('Altar duo: doar jucătorul de la altar își alege', wd.player('A')!.choosingRune && !wd.player('B')!.choosingRune);
    chooseRune(wd, 'A', 'chain_bolt');
    wd.cur = wd.player('A')!; damageEnemy(wd, tgd, 5, 'bolt'); wd.hitstop = 0; wd.step(DT, {});
    check('Altar duo: poarta nu se deschide cât B n-a ales', !D(wd).gateOpen && D(wd).progress.cur === 1 && D(wd).progress.max === 2);
    wd.player('B')!.hero.pos = { x: 0, y: -100 }; run(wd, 0.2);
    chooseRune(wd, 'B', 'explosive_seal');
    wd.cur = wd.player('B')!; damageEnemy(wd, tgd, 5, 'seal'); wd.hitstop = 0; wd.step(DT, {});
    check('Altar duo: se deschide când ambii au ales și au lovit ținta', D(wd).gateOpen);
  }

  // ───────── Poarta: așteaptă toți eroii vii și conectați ─────────
  {
    const w = duo(41);
    for (let i = 0; i < 60 * 80 && !D(w).gateOpen; i++) { w.step(DT, idle(w)); heal(w); autoplay(w); w.players.forEach(p => { if (D(w).gateOpen) p.hero.pos = { x: 0, y: 0 }; }); }
    // autoplay a mutat eroii la poartă: separă-i.
    const gp = D(w).gatePos!;
    check('Poartă duo: se deschide la curățarea camerei (gateOpen)', D(w).gateOpen && D(w).needed === 2);
    const A = w.player('A')!, B = w.player('B')!;
    A.hero.pos = { x: gp.x, y: gp.y }; B.hero.pos = { x: -300, y: 0 };
    run(w, 2);
    check('Poartă duo: cu un singur erou în zonă nu se trece, UI vede 1/2 și cine așteaptă', D(w).roomId === 'chains' && D(w).inGate === 1 && D(w).needed === 2 && D(w).waiting.join() === 'B');
    B.hero.pos = { x: gp.x - 10, y: gp.y + 20 };
    const ev: GameEvent[] = [];
    for (let i = 0; i < 90; i++) { w.step(DT, {}); ev.push(...w.drainEvents()); }
    check('Poartă duo: când ambii sunt în zonă trec în camera următoare (roomEnter Cuptoarele)', D(w).roomId === 'furnaces' && ev.some(e => e.type === 'roomEnter' && e.roomId === 'furnaces'));
    check('Trecere: eroii la intrare, sulițele în mână, inamicii vechi dispăruți', w.players.every(p => p.hero.pos.x < -500 && p.spear.state === 'held') && !w.enemies.some(e => e.kind === 'grunt'));
    // Un coleg deconectat nu blochează poarta.
    const w2 = duo(42);
    for (let i = 0; i < 60 * 80 && !D(w2).gateOpen; i++) { w2.step(DT, idle(w2)); heal(w2); autoplay(w2); }
    w2.player('B')!.connected = false;
    w2.player('A')!.hero.pos = { ...D(w2).gatePos! };
    run(w2, 1.5);
    check('Poartă: un coleg deconectat nu blochează trecerea', D(w2).roomId === 'furnaces');
  }

  // ───────── Ridicarea colegului ─────────
  {
    const w = duo(51);
    w.debugSkipTo('furnaces');
    const A = w.player('A')!, B = w.player('B')!;
    A.hero.pos = { x: -500, y: 0 }; B.hero.pos = { x: -450, y: 0 };
    B.hero.hp = 0; B.hero.alive = false;
    const ev: GameEvent[] = [];
    let mid = 0;
    for (let i = 0; i < 60 * 1; i++) { w.step(DT, idle(w)); ev.push(...w.drainEvents()); w.enemies = []; heal(w); B.hero.hp = 0; }
    mid = D(w).revive['B'] ?? 0;
    check('Ridicare: progresul e expus pentru UI cât stă colegul lângă', mid > 0.3 && mid < 0.7 && B.hero.alive === false, `progres=${mid.toFixed(2)}`);
    B.hero.hp = 0;
    for (let i = 0; i < 60 * 1.3; i++) { w.step(DT, idle(w)); ev.push(...w.drainEvents()); w.enemies = []; if (!B.hero.alive) B.hero.hp = 0; A.hero.hp = A.hero.maxHp; }
    const rv = ev.find(e => e.type === 'revive') as any;
    check('Ridicare: după ~2 s revine cu 40% viață și eveniment revive', B.hero.alive && Math.abs(B.hero.hp - B.hero.maxHp * 0.4) < 2 && rv && rv.pid === 'B' && rv.by === 'A', `hp=${B.hero.hp}`);
    // Dacă pleacă, progresul scade; fără coleg viu nu se ridică.
    const w2 = duo(52);
    w2.debugSkipTo('furnaces');
    w2.player('B')!.hero.alive = false; w2.player('B')!.hero.hp = 0;
    w2.player('A')!.hero.pos = { x: w2.player('B')!.hero.pos.x + 30, y: w2.player('B')!.hero.pos.y };
    for (let i = 0; i < 60; i++) { w2.step(DT, idle(w2)); w2.enemies = []; heal(w2); }
    w2.player('A')!.hero.pos = { x: 300, y: 300 };
    for (let i = 0; i < 90; i++) { w2.step(DT, idle(w2)); w2.enemies = []; heal(w2); }
    check('Ridicare: dacă plecă colegul, progresul scade și nu revine', !w2.player('B')!.hero.alive && (D(w2).revive['B'] ?? 0) === 0);
  }

  // ───────── Înfrângere ─────────
  {
    const w = duo(61);
    w.debugSkipTo('furnaces');
    w.player('A')!.hero.alive = false; w.player('A')!.hero.hp = 0;
    run(w, 0.1, () => input());
    check('Duo: un erou căzut nu înseamnă înfrângere', w.phase !== 'defeat');
    w.player('B')!.hero.alive = false; w.player('B')!.hero.hp = 0;
    let ev = false;
    w.step(DT, {});
    for (const e of w.drainEvents()) if (e.type === 'phase' && e.phase === 'defeat') ev = true;
    check('Duo: ambii eroi căzuți → phase defeat (eveniment emis)', w.phase === 'defeat' && ev);
    const s = new World(62);
    s.debugSkipTo('chains');
    s.hero.hp = 12;
    for (let i = 0; i < 60 * 120 && s.phase !== 'defeat'; i++) {
      s.step(DT, input({ aim: { x: 0, y: -200 } }));
      if (!D(s).needed) { /* nimic */ }
      for (const e of s.enemies) if (e.kind === 'dummy') damageEnemy(s, e, 999, 'return');
    }
    check('Înfrângere solo: eroul care stă pe loc în fața Zgurilor pierde (phase=defeat)', s.phase === 'defeat' && !s.hero.alive);
  }

  // ───────── Turnătorul: faza 1 (telegraph + vulnerable după fiecare atac) ─────────
  {
    const w = new World(9);
    w.debugSkipTo('boss');
    const boss = bossOf(w);
    w.hero.pos = { x: 200, y: 200 };
    let slamTgBefore = false, bellTgBefore = false, slams = 0, tolls = 0, waveSeen = false, ringOk = false, rectOk = false;
    let lastTg: Telegraph['kind'] | null = null;
    let slamsWithVuln = 0, bellsWithVuln = 0;
    let curAttack: 'slam' | 'bell' | null = null;
    for (let i = 0; i < 60 * 40; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 }, move: { x: 0, y: 0 } }));
      heal(w);
      w.hero.invuln = 10;
      if (boss.telegraph) {
        lastTg = boss.telegraph.kind;
        if (boss.telegraph.kind === 'rect') rectOk = true;
        if (boss.telegraph.kind === 'ring') ringOk = true;
      }
      for (const e of w.drainEvents() as GameEvent[]) {
        if (e.type === 'bossSlam') { slams++; if (lastTg === 'rect') slamTgBefore = true; curAttack = 'slam'; }
        if (e.type === 'bellToll' && w.time > 1.5 && e.pos.x === 0 && w.phase === 'boss') { tolls++; if (lastTg === 'ring') bellTgBefore = true; curAttack = 'bell'; }
      }
      if (w.hazards.some(h => h.kind === 'wave')) waveSeen = true;
      if (curAttack && boss.vulnerable) {
        if (curAttack === 'slam') slamsWithVuln++; else bellsWithVuln++;
        curAttack = null;
      }
    }
    check('Boss: lovitura frontală are telegraph rect înainte', slams > 0 && slamTgBefore && rectOk, `lovituri=${slams}`);
    check('Boss: după lovitura frontală e vulnerabil (ciocan înfipt)', slamsWithVuln === slams, `${slamsWithVuln}/${slams}`);
    check('Boss: lovirea clopotului are telegraph ring înainte și creează unda', tolls > 0 && bellTgBefore && ringOk && waveSeen, `bătăi=${tolls}`);
    check('Boss: după clopot e amețit/vulnerabil', bellsWithVuln === tolls, `${bellsWithVuln}/${tolls}`);
  }

  // ───────── Turnătorul: clopotul crapă la 50% ─────────
  {
    const w = new World(71);
    w.debugSkipTo('boss');
    const boss = bossOf(w);
    w.hero.pos = { x: 250, y: 250 };
    boss.hp = Math.floor(boss.maxHp * 0.49);
    let crack = false, ringBefore = false, vulnAfter = false, lastRing = false, bellR0 = w.geom.obstacles.find(o => o.kind === 'bell')!.r;
    for (let i = 0; i < 60 * 25 && !vulnAfter; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 } })); w.hero.hp = w.hero.maxHp; w.hero.invuln = 10;
      if (boss.state === 'crackWindup' && boss.telegraph?.kind === 'ring') lastRing = true;
      for (const e of w.drainEvents()) if (e.type === 'bellCrack') { crack = true; ringBefore = lastRing; }
      if (crack && boss.vulnerable) vulnAfter = true;
    }
    const bell = w.geom.obstacles.find(o => o.kind === 'bell')!;
    check('Boss: la 50% lovește clopotul — telegraph ring, apoi bellCrack, apoi vulnerabil', crack && ringBefore && vulnAfter);
    check('Boss: clopotul crăpat e mai mic și fragmentat', bell.r < bellR0 && w.geom.obstacles.filter(o => o.kind === 'pillar').length >= 2 && D(w).boss!.cracked && D(w).boss!.phase2);
  }

  // ───────── Turnătorul: faza a doua — atacuri noi cu telegraph și fereastră vulnerable ─────────
  {
    const w = new World(72);
    w.debugSkipTo('boss2');
    const boss = bossOf(w);
    w.hero.pos = { x: 200, y: 200 };
    let shardWarnBefore = 0, shardImpacts = 0, shardsWithVuln = 0, doubleTolls = 0, ringBeforeToll = 0, bell2Vuln = 0, slamTg = 0, slams = 0, slamVuln = 0;
    let shardTime = 0, shardPending = false, pendingKind: 'shard' | 'bell' | 'slam' | null = null;
    let tollTimes: number[] = [], seenWarnShard = false, ringSeen = false, rectSeen = false, windupMax = 0, windupT = 0;
    for (let i = 0; i < 60 * 70; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 } })); w.hero.hp = w.hero.maxHp; w.hero.invuln = 10;
      let batchDone = false;
      if (w.hazards.some(h => h.kind === 'shard' && h.state === 'warn')) seenWarnShard = true;
      if (boss.telegraph?.kind === 'ring') ringSeen = true;
      if (boss.telegraph?.kind === 'rect') { rectSeen = true; windupT += DT; } else if (windupT > 0) { windupMax = Math.max(windupMax, windupT); windupT = 0; }
      for (const e of w.drainEvents() as GameEvent[]) {
        if (e.type === 'shardImpact' && !batchDone) { batchDone = true; shardImpacts++; if (seenWarnShard) shardWarnBefore++; seenWarnShard = false; pendingKind = 'shard'; shardTime = w.time; }
        if (e.type === 'bellToll' && w.phase === 'boss') { if (ringSeen) ringBeforeToll++; ringSeen = false; tollTimes.push(w.time); pendingKind = 'bell'; }
        if (e.type === 'bossSlam') { slams++; if (rectSeen) slamTg++; rectSeen = false; pendingKind = 'slam'; }
      }
      if (pendingKind && boss.vulnerable && boss.state !== 'approach') {
        if (pendingKind === 'shard') shardsWithVuln++;
        else if (pendingKind === 'bell') bell2Vuln++;
        else slamVuln++;
        pendingKind = null;
      }
    }
    for (let i = 1; i < tollTimes.length; i++) if (tollTimes[i] - tollTimes[i - 1] < 1.4) doubleTolls++;
    void shardPending; void shardTime;
    check('Faza 2: ploaia de cioburi — cercuri warn (telegraph) înainte de fiecare impact', shardImpacts >= 2 && shardWarnBefore === shardImpacts, `impacturi=${shardImpacts}`);
    check('Faza 2: după cioburi e fereastră vulnerabilă', shardsWithVuln >= 2, `${shardsWithVuln}`);
    check('Faza 2: clopot dublu — două unde la ~1.1 s, fiecare cu ring telegraph, apoi amețit', doubleTolls >= 2 && ringBeforeToll >= tollTimes.length - 1 && bell2Vuln >= 2, `bătăi=${tollTimes.length} duble=${doubleTolls}`);
    check('Faza 2: lovitura rapidă are telegraph rect (≤0.75 s) și fereastră vulnerabilă', slams >= 2 && slamTg === slams && slamVuln >= 2 && windupMax <= 0.8, `windup=${windupMax.toFixed(2)}`);
    // Ciobii rănesc doar dacă stai în cerc la impact.
    const w2 = new World(73);
    w2.debugSkipTo('boss2');
    const hp0 = w2.hero.hp;
    let hurtShard = false, safeHurt = false;
    w2.hero.pos = { x: 250, y: 250 };
    for (let i = 0; i < 60 * 12; i++) {
      // Se mută mereu în afara oricărui cerc de ciob.
      const sh = w2.hazards.filter(h => h.kind === 'shard') as Extract<Hazard, { kind: 'shard' }>[];
      if (sh.length) {
        const bad = sh.some(s => dist(s.pos, w2.hero.pos) < s.radius + 30);
        if (bad) { for (const a of [0, 1, 2, 3, 4, 5, 6, 7]) { const p = { x: 280 * Math.cos(a), y: 280 * Math.sin(a) }; if (sh.every(s => dist(s.pos, p) > s.radius + 40)) { w2.hero.pos = p; break; } } }
      }
      w2.step(DT, input({ aim: { x: 0, y: 0 } })); w2.hero.hp = w2.hero.maxHp;
      for (const e of w2.drainEvents()) if (e.type === 'heroHurt' && e.source === 'shard') safeHurt = true;
    }
    void hurtShard; void hp0;
    check('Faza 2: ieșind din cercurile semnalizate ciobii nu rănesc', !safeHurt);
    const w3 = new World(74);
    w3.debugSkipTo('boss2');
    w3.hero.pos = { x: 250, y: 250 };
    let hurt = false;
    for (let i = 0; i < 60 * 12 && !hurt; i++) {
      w3.step(DT, input({ aim: { x: 0, y: 0 } })); w3.hero.hp = w3.hero.maxHp;
      for (const e of w3.drainEvents()) if (e.type === 'heroHurt' && e.source === 'shard') hurt = true;
    }
    check('Faza 2: stând sub un ciob ești lovit', hurt);
  }

  // ───────── Scalare solo / duo ─────────
  {
    const s = new World(81), d = duo(81);
    s.debugSkipTo('boss'); d.debugSkipTo('boss');
    check('Scalare: Turnătorul are ×1.9 viață în duo (5000 → 9500)', bossOf(s).maxHp === 5000 && bossOf(d).maxHp === 9500, `${bossOf(s).maxHp}/${bossOf(d).maxHp}`);
    s.debugSkipTo('furnaces'); d.debugSkipTo('furnaces');
    run(s, 6, () => input()); run(d, 6, () => input());
    const total = (w: World) => w.director.rt.totalGroup;
    check('Scalare: ~+40% inamici în duo (grupurile planificate)', total(d) > total(s) && Math.abs(total(d) / total(s) - 1.4) < 0.2, `solo=${total(s)} duo=${total(d)}`);
    const gHp = (w: World) => w.enemies.find(e => e.kind === 'grunt')?.maxHp;
    check('Scalare: Zgurile au +20% viață în duo', gHp(s) === 30 && gHp(d) === 36, `${gHp(s)}/${gHp(d)}`);
    check('Scalare: view.scale expune factorii', D(d).scale.players === 2 && D(d).scale.bossHpMul === 1.9 && D(s).scale.players === 1);
    d.player('B')!.connected = false;
    check('Scalare: contează doar jucătorii conectați', D(d).scale.players === 2 /* view-ul se reîmprospătează la pas */);
    d.step(DT, {});
    check('Scalare: după deconectare view.scale revine la 1 jucător', D(d).scale.players === 1);
  }

  // ───────── debugSkipTo: valori noi și vechi ─────────
  {
    const w = new World(14);
    const expect: Record<string, string> = { chains: 'chains', furnaces: 'furnaces', altar: 'altar', bell: 'bell', boss: 'bell', boss2: 'bell', tutorial: 'chains', wave1: 'chains', reward: 'furnaces', wave3: 'altar', bossIntro: 'bell' };
    for (const [k, room] of Object.entries(expect)) {
      w.debugSkipTo(k);
      run(w, 0.3);
      check(`debugSkipTo('${k}') → camera ${room}`, D(w).roomId === room && (k !== 'boss' && k !== 'boss2' || w.phase === 'boss'), `${D(w).roomId}:${w.phase}`);
    }
    w.debugSkipTo('boss2');
    check("debugSkipTo('boss2'): boss la 50% viață, clopot crăpat", bossOf(w).hp <= bossOf(w).maxHp * 0.5 + 1 && D(w).boss!.cracked);
    w.debugSkipTo('reward');
    run(w, 0.5);
    check("debugSkipTo('reward') duce relicva", w.pickups.some(p => p.kind === 'relic'));
    w.debugSkipTo('bell');
    check('Camera Clopotului: bossIntro apoi boss după ~2.5 s', w.phase === 'bossIntro' && (run(w, 3), w.phase === 'boss'));
    w.debugSkipTo('victory');
    check("debugSkipTo('victory')", w.phase === 'victory');
  }

  // ───────── Starea pentru UI/bot ─────────
  {
    const w = new World(15);
    const v = D(w);
    check('Dungeon view: câmpurile pentru UI/bot sunt prezente', v.roomIndex === 0 && v.roomCount === 4 && v.roomName === 'Sala Lanțurilor' && v.gateZoneRadius > 0 && v.exits.length === 1 && v.route.length >= 3 && v.nav.length >= 3 && v.progress.max > 0);
    w.debugSkipTo('altar');
    run(w, 0.1);
    check('Dungeon view: altar/nav în camera altarului', !!D(w).altar && D(w).nav.some(n => n.tag === 'altar') && D(w).route[0].y > 200);
  }

  // ───────── Atacurile inamicilor (teren curat: arena) ─────────
  const arena = (seed: number) => { const w = new World(seed); w.debugSkipTo('arena'); return w; };

  // Lovitura frontală: stând pe loc rănește, ieșind lateral nu.
  for (const lateral of [false, true]) {
    const w = new World(10);
    w.debugSkipTo('boss');
    const b = bossOf(w);
    b.pos = { x: 0, y: 300 }; b.state = 'approach'; b.stateT = 0; b.ai.cycle = 0;
    w.hero.pos = { x: 0, y: 140 };
    let hurt = false;
    for (let i = 0; i < 60 * 3 && b.state !== 'slamRecover'; i++) {
      w.step(DT, input({ aim: { x: 0, y: 300 }, move: lateral && b.state === 'slamWindup' ? { x: 1, y: 0 } : { x: 0, y: 0 } }));
      for (const e of w.drainEvents()) if (e.type === 'heroHurt' && e.source === 'slam') hurt = true;
    }
    run(w, 0.1);
    for (const e of w.drainEvents()) if (e.type === 'heroHurt' && e.source === 'slam') hurt = true;
    check(lateral ? 'Boss: ieșirea lateral din dreptunghi evită lovitura' : 'Boss: stând în dreptunghi eroul e lovit', lateral ? !hurt : hurt);
  }

  // Unda clopotului: stând pe loc rănește, eschiva PRIN undă o evită.
  for (const dodge of [false, true]) {
    const w = arena(11);
    w.hazards.push({ kind: 'wave', center: { x: 0, y: 0 }, r: 78, thickness: 46, speed: 330, maxR: 600, damage: 24, hitHero: false });
    w.hero.pos = { x: 300, y: 0 };
    const hp0 = w.hero.hp;
    let dashed = false;
    for (let i = 0; i < 60 * 2; i++) {
      const wave = w.hazards[0] as any;
      const press = dodge && !dashed && wave && wave.r >= 235;
      if (press) dashed = true;
      w.step(DT, input({ aim: { x: 0, y: 0 }, move: press ? { x: -1, y: 0 } : { x: 0, y: 0 }, dashPressed: press }));
    }
    check(dodge ? 'Unda: eschiva prin undă la timp nu rănește' : 'Unda: stând pe loc eroul e rănit', dodge ? w.hero.hp === hp0 : w.hero.hp < hp0, `hp=${w.hero.hp}`);
  }

  // Nituitorul: linia se blochează, ratează un erou care se mișcă lateral.
  for (const strafe of [false, true]) {
    const w = arena(12);
    const r = w.spawnEnemy('riveter', { x: 330, y: 300 });
    r.ai.cd = 0;
    w.hero.pos = { x: 0, y: 300 };
    let lockedSeen = false, fired = false, lineBefore = false, ticksLocked = 0;
    for (let i = 0; i < 60 * 4 && !fired; i++) {
      const tg = r.telegraph;
      const locked = !!tg && tg.kind === 'line' && tg.locked;
      if (locked) { lockedSeen = true; ticksLocked++; }
      if (tg && tg.kind === 'line') lineBefore = true;
      w.step(DT, input({ aim: { x: 330, y: 300 }, move: strafe && locked ? { x: 0, y: 1 } : { x: 0, y: 0 } }));
      for (const e of w.drainEvents()) { if (e.type === 'rivetFire') fired = true; }
      heal(w);
    }
    w.hero.hp = w.hero.maxHp;
    const hp0 = w.hero.hp;
    for (let i = 0; i < 60; i++) w.step(DT, input({ aim: { x: 330, y: 300 }, move: strafe ? { x: 0, y: 1 } : { x: 0, y: 0 } }));
    const hurt = w.hero.hp < hp0;
    if (!strafe) {
      check('Nituitor: linia se blochează (~0.3 s) înainte de tragere', lineBefore && lockedSeen && ticksLocked >= 12 && ticksLocked <= 24, `cadre blocat=${ticksLocked}`);
      check('Nituitor: stând pe loc eroul e lovit de nit', fired && hurt);
    } else check('Nituitor: ratează eroul care se deplasează lateral', fired && !hurt);
  }

  // Zgură: telegraph circle înainte de lovitură, fereastră după; stun și hooked respectate.
  {
    const w = arena(13);
    const g = w.spawnEnemy('grunt', { x: 200, y: 330 });
    w.hero.pos = { x: 200, y: 260 };
    let tg = false, vuln = false, hurt = false;
    for (let i = 0; i < 60 * 4; i++) {
      w.step(DT, input({ aim: { x: 200, y: 330 } }));
      if (g.telegraph && g.telegraph.kind === 'circle' && g.state === 'windup') tg = true;
      if (g.state === 'recover' && g.vulnerable) vuln = true;
      for (const e of w.drainEvents()) if (e.type === 'heroHurt') hurt = true;
      heal(w);
    }
    check('Zgură: telegraph circle înainte de lovitură', tg);
    check('Zgură: fereastră vulnerabilă după atac', vuln);
    check('Zgură: rănește eroul care nu se mișcă', hurt);
    g.stun = 1; g.state = 'chase'; g.telegraph = null;
    const p0 = { ...g.pos };
    w.hero.pos = { x: 200, y: 262 };
    run(w, 0.5);
    check('Zgură amețită (stun): nu atacă, nu se mișcă, e vulnerabilă', g.state === 'stunned' && g.vulnerable && !g.telegraph && Math.abs(g.pos.x - p0.x) < 1 && Math.abs(g.pos.y - p0.y) < 1);
    g.stun = 0; g.hooked = true;
    const p1 = { ...g.pos };
    run(w, 0.5);
    check('Inamic agățat (hooked) nu e mutat de AI', g.pos.x === p1.x && g.pos.y === p1.y);
  }
  // ───────── Echilibrare: altar cu Sigiliu, plafoane de viață ale bossului, supape blocate, durata cu botul ─────────
  {
    const mk = () => { const w = new World(33, { players: [{ id: 'A', name: 'A' }] }); w.debugSkipTo('altar'); return w; };
    const w = mk();
    const tg = w.enemies.find(e => e.ai.target)!;
    w.hero.pos = { x: 0, y: -100 }; run(w, 0.2);
    chooseRune(w, 'A', 'explosive_seal');
    // tick 'ember' fără sigiliu pe țintă (dâra suliței) nu contează
    damageEnemy(w, tg, 5, 'ember'); w.hitstop = 0; run(w, 0.2);
    check('Altar: tick ember fără Sigiliu pe țintă nu deschide poarta', !D(w).gateOpen);
    w.hazards.push({ kind: 'seal', pos: { ...tg.pos }, radius: 70, life: 3, maxLife: 4, owner: 'A', explosive: false, dmgMul: 1, tickCd: 0.4, ext: 0 });
    damageEnemy(w, tg, 5, 'ember'); w.hitstop = 0; run(w, 0.2);
    check('Altar: tick ember al Sigiliului pe țintă numără ca lovit cu magia', D(w).gateOpen);
  }
  {
    const w = new World(34); w.debugSkipTo('boss');
    const b = bossOf(w);
    for (let i = 0; i < 400; i++) { w.step(DT, input({ aim: { x: 0, y: 0 } })); w.hero.hp = w.hero.maxHp; w.hero.invuln = 10; b.vulnerable && damageEnemy(w, b, 400, 'melee'); w.hitstop = 0; if (!b.alive) break; }
    w.step(DT, input({ aim: { x: 0, y: 0 } }));
    check('Boss: nu coboară sub 50% până nu crapă clopotul (plafon pe fază 1)', b.alive && b.ai.phase2 === 1 && (b.hp >= b.maxHp * 0.5 - 1) , `hp=${b.hp}/${b.maxHp} cracked=${b.ai.cracked}`);
    let cracked = false;
    for (let i = 0; i < 60 * 40 && b.alive; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 } })); w.hero.hp = w.hero.maxHp; w.hero.invuln = 10; damageEnemy(w, b, 30, 'melee'); w.hitstop = 0;
      if (b.ai.cracked) cracked = true;
      if (cracked && b.ai.p2n < 3) { if (!b.alive) break; }
    }
    check('Boss: după crăpare nu moare până nu a făcut un ciclu complet al fazei 2 (3 atacuri)', b.ai.p2n >= 3 || !b.alive, `p2n=${b.ai.p2n} hp=${b.hp}`);
    check('Boss: moare totuși după ciclul fazei 2', !b.alive && b.ai.p2n >= 3, `p2n=${b.ai.p2n}`);
  }
  {
    const w = new World(35); w.debugSkipTo('furnaces');
    const valves = w.enemies.filter(e => e.ai.valve);
    for (const v of valves) damageEnemy(w, v, 60, 'melee');
    run(w, 0.1);
    check('Cuptoare: supapele sunt blocate până după primul val', valves.every(v => v.alive && v.ai.locked === 1) && D(w).progress.cur === 0);
  }
  {
    const { measure } = await import('./measure_nyx');
    const r = measure(1, ['p1']);
    check('Echilibru (bot perfect, solo): expediție ≥ 3 min, boss ≥ 60 s, faza 2 atinsă', r.phase === 'victory' && r.total >= 180 && r.dur.bell >= 60 && r.p2 > 0,
      `total=${r.total.toFixed(0)}s boss=${r.dur.bell.toFixed(0)}s faza2@${r.p2.toFixed(0)}s`);
  }
  await (await import('./extra_nyx2')).default(t); // etapa 2: expediții, Cripta, ramificație, Veteran
  void clearEnemies;
}
