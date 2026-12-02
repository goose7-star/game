// Teste Nyx: ritmul partidei, Zgură/Nituitor, Turnătorul, unda clopotului, înfrângere.
import { World, damageEnemy } from '../../src/sim/world';
import type { GameEvent, Phase, Telegraph } from '../../src/sim/types';

export default async function (t: any) {
  const { check, input, run, clearEnemies, DT } = t;
  const heal = (w: World) => { w.hero.hp = w.hero.maxHp; };

  // ───────── Partida completă scriptată: tutorial → … → victory ─────────
  {
    const w = new World(7);
    const phases: Phase[] = ['tutorial'];
    const born = new Map<number, number>();
    let sawRelic = false, modChosenOk = false, bossSeen = false;
    for (let i = 0; i < 60 * 900 && !w.over; i++) {
      w.step(DT, input({ aim: { x: 0, y: -200 } }));
      heal(w);
      for (const e of w.drainEvents()) {
        if (e.type === 'phase') phases.push(e.phase);
      }
      for (const e of w.enemies) {
        if (!born.has(e.id)) born.set(e.id, w.time);
        if (e.kind === 'dummy') { if (w.time > 1) damageEnemy(w, e, 999, 'return'); }
        else if (e.kind === 'boss') {
          bossSeen = true;
          if (e.vulnerable && Math.floor(w.time * 60) % 18 === 0) damageEnemy(w, e, 30, 'melee');
        } else if (w.time - born.get(e.id)! > 3) damageEnemy(w, e, 999, 'melee');
      }
      if (w.phase === 'reward' && !w.choosingMod) {
        const relic = w.pickups.find(p => p.kind === 'relic');
        if (relic) { sawRelic = true; w.hero.pos = { x: relic.pos.x, y: relic.pos.y }; }
      }
      if (w.choosingMod) { w.chooseMod('split_hook'); modChosenOk = w.mod === 'split_hook'; }
    }
    const order = ['tutorial', 'wave1', 'wave2', 'reward', 'wave3', 'bossIntro', 'boss', 'victory'];
    check('Partida scriptată ajunge la victory prin toate fazele în ordine', w.phase === 'victory' && JSON.stringify(phases.filter((p, i) => i === 0 || p !== phases[i - 1])) === JSON.stringify(order),
      `faze=${phases.join('>')} t=${w.time.toFixed(0)}s`);
    check('Relicva apare în reward și alegerea modificatorului deblochează wave3', sawRelic && modChosenOk);
    check('Turnătorul apare și moare', bossSeen);
  }

  // ───────── Înfrângere ─────────
  {
    const w = new World(8);
    w.debugSkipTo('wave1');
    w.hero.hp = 15;
    let phaseEv = false;
    for (let i = 0; i < 60 * 90 && w.phase !== 'defeat'; i++) {
      w.step(DT, input({ aim: { x: 0, y: -200 } }));
      for (const e of w.drainEvents()) if (e.type === 'phase' && e.phase === 'defeat') phaseEv = true;
    }
    check('Înfrângere: eroul stând pe loc pierde și phase=defeat', w.phase === 'defeat' && phaseEv && !w.hero.alive);
  }

  // ───────── Turnătorul: telegraph înainte și fereastră vulnerabilă după fiecare atac ─────────
  {
    const w = new World(9);
    w.debugSkipTo('boss');
    const boss = w.enemies.find(e => e.kind === 'boss')!;
    w.hero.pos = { x: 200, y: 200 };
    let slamTg = false, bellTg = false, slamTgBefore = false, bellTgBefore = false;
    let slamVuln = false, bellVuln = false, slams = 0, tolls = 0, waveSeen = false, ringOk = false, rectOk = false;
    let lastTg: Telegraph['kind'] | null = null;
    let slamsWithVuln = 0, bellsWithVuln = 0;
    let curAttack: 'slam' | 'bell' | null = null;
    for (let i = 0; i < 60 * 40; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 }, move: { x: 0, y: 0 } }));
      heal(w);
      w.hero.invuln = 10; // doar observăm
      if (boss.telegraph) {
        lastTg = boss.telegraph.kind;
        if (boss.telegraph.kind === 'rect') rectOk = true;
        if (boss.telegraph.kind === 'ring') ringOk = true;
      }
      for (const e of w.drainEvents() as GameEvent[]) {
        if (e.type === 'bossSlam') { slams++; if (lastTg === 'rect') slamTgBefore = true; curAttack = 'slam'; slamTg = true; }
        if (e.type === 'bellToll' && w.time > 1.5) { tolls++; if (lastTg === 'ring') bellTgBefore = true; curAttack = 'bell'; bellTg = true; }
      }
      if (w.hazards.some(h => h.kind === 'wave')) waveSeen = true;
      if (curAttack && boss.vulnerable) {
        if (curAttack === 'slam') { slamsWithVuln++; slamVuln = true; } else { bellsWithVuln++; bellVuln = true; }
        curAttack = null;
      }
    }
    check('Boss: lovitura frontală are telegraph rect înainte', slams > 0 && slamTgBefore && rectOk, `lovituri=${slams}`);
    check('Boss: după lovitura frontală e vulnerabil (ciocan înfipt)', slamVuln && slamsWithVuln === slams, `${slamsWithVuln}/${slams}`);
    check('Boss: lovirea clopotului are telegraph ring înainte și creează unda', tolls > 0 && bellTgBefore && ringOk && waveSeen, `bătăi=${tolls}`);
    check('Boss: după clopot e amețit/vulnerabil', bellVuln && bellsWithVuln === tolls && bellTg, `${bellsWithVuln}/${tolls}`);
  }

  // ───────── Lovitura frontală: stând pe loc rănește, ieșind lateral nu ─────────
  for (const lateral of [false, true]) {
    const w = new World(10);
    w.debugSkipTo('boss');
    const b = w.enemies.find(e => e.kind === 'boss')!;
    b.pos = { x: 0, y: 300 }; b.state = 'approach'; b.stateT = 0; b.ai.cycle = 0;
    w.hero.pos = { x: 0, y: 140 };
    let hurt = false;
    for (let i = 0; i < 60 * 3 && b.state !== 'slamRecover'; i++) {
      w.step(DT, input({ aim: { x: 0, y: 300 }, move: lateral && b.state === 'slamWindup' ? { x: 1, y: 0 } : { x: 0, y: 0 } }));
      for (const e of w.drainEvents()) if (e.type === 'heroHurt' && e.source === 'slam') hurt = true;
    }
    run(w, 0.1);
    for (const e of w.drainEvents()) if (e.type === 'heroHurt' && e.source === 'slam') hurt = true;
    check(lateral ? 'Boss: ieșirea lateral din dreptunghi evită lovitura' : 'Boss: stând în dreptunghi eroul e lovit',
      lateral ? !hurt : hurt);
  }

  // ───────── Unda clopotului: stând pe loc rănește, eschiva PRIN undă o evită ─────────
  for (const dodge of [false, true]) {
    const w = new World(11);
    clearEnemies(w);
    w.phase = 'wave1';
    w.director.queue = [{ t: 1e9, kind: 'grunt', angle: 0 }]; // menține faza deschisă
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
    check(dodge ? 'Unda: eschiva prin undă la timp nu rănește' : 'Unda: stând pe loc eroul e rănit',
      dodge ? w.hero.hp === hp0 : w.hero.hp < hp0, `hp=${w.hero.hp}`);
  }

  // ───────── Nituitorul: telegraph line se blochează, ratează un erou care se mișcă lateral ─────────
  for (const strafe of [false, true]) {
    const w = new World(12);
    clearEnemies(w);
    w.phase = 'wave2';
    w.director.queue = [{ t: 1e9, kind: 'grunt', angle: 0 }]; // menține valul „deschis”
    const r = w.spawnEnemy('riveter', { x: 330, y: 300 });
    r.ai.cd = 0;
    w.hero.pos = { x: 0, y: 300 };
    let lockedSeen = false, fired = false, hurt = false, lineBefore = false, ticksLocked = 0;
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
    hurt = w.hero.hp < hp0;
    if (!strafe) {
      check('Nituitor: linia se blochează (~0.3 s) înainte de tragere', lineBefore && lockedSeen && ticksLocked >= 12 && ticksLocked <= 24, `cadre blocat=${ticksLocked}`);
      check('Nituitor: stând pe loc eroul e lovit de nit', fired && hurt);
    } else check('Nituitor: ratează eroul care se deplasează lateral', fired && !hurt);
  }

  // ───────── Zgură: telegraph circle înainte de lovitură, fereastră după; stun și hooked respectate ─────────
  {
    const w = new World(13);
    clearEnemies(w);
    w.phase = 'wave1';
    w.director.queue = [{ t: 1e9, kind: 'grunt', angle: 0 }];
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

  // ───────── debugSkipTo ─────────
  {
    const w = new World(14);
    const seen: string[] = [];
    for (const p of ['wave1', 'wave2', 'reward', 'wave3', 'boss']) {
      w.debugSkipTo(p);
      run(w, 0.5);
      seen.push(`${p}:${w.phase}:${w.enemies.length}`);
      const ok = w.phase === p;
      check(`debugSkipTo('${p}')`, ok, seen[seen.length - 1]);
    }
    w.debugSkipTo('reward');
    check('debugSkipTo reward lasă o relicvă', w.pickups.some(p => p.kind === 'relic'));
  }
}
