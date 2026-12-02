// Teste Nyx, etapa 2: expediții (startExpedition), Cripta Ecourilor, ramificația Turnătoriei, Veteran, scalare.
// Apelat din extra_nyx.ts (la sfârșit). Rulează cu: npm run test:sim
import { World, damageEnemy, damageHero } from '../../src/sim/world';
import type { Enemy, GameEvent, Hazard, Vec } from '../../src/sim/types';
import { dist } from '../../src/sim/math';
import { addEcho, inEcho, inHotSector, plateStep } from '../../src/sim/dungeon/hazards';
import { DUNGEONS, DUNGEON_LIST } from '../../src/sim/dungeon/registry';

type Echo = Extract<Hazard, { kind: 'echo' }>;
type Plate = Extract<Hazard, { kind: 'plate' }>;
type Hot = Extract<Hazard, { kind: 'hot_sector' }>;

export default async function (t: any) {
  const { check, input, run, clearEnemies, DT } = t;
  const D = (w: World) => w.director.dungeon;
  const idle = (w: World) => Object.fromEntries(w.players.map(p => [p.id, input({ aim: { x: 0, y: -200 } })]));
  const bossOf = (w: World) => w.enemies.find(e => e.kind === 'boss')!;
  const solo = (seed = 5) => new World(seed, { players: [{ id: 'p1', name: 'p1' }] });
  const duo = (seed: number) => new World(seed, { players: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] });
  const stay = (w: World, sec: number) => { for (let i = 0; i < Math.round(sec * 60); i++) w.step(DT, idle(w)); };
  const evs = (w: World) => w.drainEvents() as GameEvent[];

  // ───────── API + metadate ─────────
  {
    const w = solo();
    check('Metadate: 2 dungeonuri cu descriere, mecanică, loot, Veteran', DUNGEON_LIST.length === 2 && DUNGEON_LIST.every(i => i.desc && i.special && i.loot.length && i.veteran.reward && i.veteran.hpMul === 1.3 && i.veteran.dmgMul === 1.3));
    check('Metadate: Turnătoria are ramificația cu etichete', DUNGEONS.foundry.info.branch!.elite === 'Elită — echipament' && DUNGEONS.foundry.info.branch!.challenge === 'Provocare de poziționare — recompensă magică');
    check('World fără opțiuni = Turnătoria normală, 4 camere', D(w).dungeonId === 'foundry' && D(w).difficulty === 'normal' && D(w).roomCount === 4 && !!D(w).special);
    w.startExpedition('crypt', 'normal');
    check('startExpedition(crypt): view + camere + sulița în mână + faza expedition', D(w).dungeonId === 'crypt' && D(w).name === 'Cripta Ecourilor' && D(w).roomCount === 4 && D(w).roomId === 'gallery' && w.phase === 'expedition' && w.spear.state === 'held' && D(w).special.includes('Ecouri'));
    w.hero.hp = 3; w.startExpedition('foundry', 'veteran');
    check('startExpedition resetează eroul și setează Veteran', w.hero.hp === w.hero.maxHp && D(w).difficulty === 'veteran' && D(w).dungeonId === 'foundry' && D(w).scale.vetMul === 1.3);
    w.enterHub();
    const inHub = w.phase === 'hub';
    w.startExpedition('crypt');
    check('Din piață: startExpedition → faza expedition', inHub && w.phase === 'expedition' && D(w).dungeonId === 'crypt');
    const v = solo(6); v.debugSkipTo('veteran_bell'); run(v, 0.1);
    const n = solo(6); n.debugSkipTo('boss'); run(n, 0.1);
    check('Veteran: viața bossului +30%', bossOf(v).maxHp === Math.round(5000 * 1.3) && bossOf(n).maxHp === 5000, `${bossOf(v).maxHp}`);
    const hp0 = v.hero.hp; v.hero.invuln = 0;
    damageHero(v, 10, 'enemy', { x: 0, y: 0 });
    check('Veteran: daunele inamicilor +30% (10 → 13)', hp0 - v.hero.hp === 13, `${hp0 - v.hero.hp}`);
    const q = solo(); q.phase = 'defeat'; q.hero.alive = false; q.startExpedition('foundry');
    check('Reluare: startExpedition după înfrângere → eroul viu, faza expedition', q.phase === 'expedition' && q.hero.alive);
  }

  // ───────── Clopotarul spectral ─────────
  {
    const w = solo(21); w.debugSkipTo('crypt_ossuary'); w.hitstop = 0;
    run(w, 2.2);
    const ringer = w.enemies.find(e => e.variant === 'bellringer')!;
    const allies = w.enemies.filter(e => e.variant === 'echo' && e.guardId === ringer.id);
    check('Clopotar: leagă aliații din rază (guardId pe aliați, guardRadius pe clopotar)', !!ringer && ringer.guardRadius === 150 && ringer.ai.guardRadius === 150 && allies.length >= 3 && allies.every(a => a.ai.guardId === ringer.id), `legați=${allies.length}`);
    check('Clopotar: aliații legați sunt în rază', allies.every(a => dist(a.pos, ringer.pos) <= 156));
    const a = allies[0];
    const dealt = (e: Enemy, place: () => void) => { place(); e.vulnerable = false; const h0 = e.hp; damageEnemy(w, e, 20, 'melee'); w.hitstop = 0; const d = h0 - e.hp; e.hp = h0; return d; };
    const dFront = dealt(a, () => { w.hero.pos = { x: a.pos.x + a.facing.x * 60, y: a.pos.y + a.facing.y * 60 }; });
    const dBack = dealt(a, () => { w.hero.pos = { x: a.pos.x - a.facing.x * 60, y: a.pos.y - a.facing.y * 60 }; });
    check('Clopotar: aliat legat ia mult mai puține daune din față, întregi din flanc', dFront <= 7 && dBack === 20, `față=${dFront} flanc=${dBack}`);
    const rFront = dealt(ringer, () => { w.hero.pos = { x: ringer.pos.x + ringer.facing.x * 60, y: ringer.pos.y + ringer.facing.y * 60 }; });
    const rFlank = dealt(ringer, () => { w.hero.pos = { x: ringer.pos.x - ringer.facing.x * 60, y: ringer.pos.y - ringer.facing.y * 60 }; });
    check('Clopotar: scutul blochează doar frontal — din flanc trece', rFront < 10 && rFlank === 20, `față=${rFront} flanc=${rFlank}`);
    let broke = 0; ringer.pos = { x: ringer.pos.x - 330, y: ringer.pos.y };
    for (let i = 0; i < 6; i++) { w.step(DT, idle(w)); for (const e of evs(w)) if (e.type === 'guardBreak') broke++; }
    check('Clopotar: tras din formație, legăturile se rup (guardBreak, guardId dispare)', broke >= 3 && allies.every(x => x.guardId === undefined && x.ai.guardId === undefined), `rupte=${broke}`);
    const dFree = dealt(a, () => { w.hero.pos = { x: a.pos.x + a.facing.x * 60, y: a.pos.y + a.facing.y * 60 }; });
    check('Clopotar: aliatul dezlegat primește daune întregi și din față', dFree === 20, `${dFree}`);
    check('Clopotar: poate fi tras cu Cârligul (light)', ringer.light === true && allies.every(x => x.light));
    const w2 = solo(22); w2.debugSkipTo('crypt_ossuary'); w2.hitstop = 0;
    let tg = false, vuln = false; const spawned = new Set<number>();
    for (let i = 0; i < 60 * 12; i++) {
      w2.step(DT, idle(w2)); w2.hero.hp = w2.hero.maxHp; w2.hitstop = 0;
      const r = w2.enemies.find(e => e.variant === 'bellringer');
      if (r && r.state === 'toll' && r.telegraph?.kind === 'ring') tg = true;
      if (r && r.state === 'recover' && r.vulnerable) vuln = true;
      for (const e of evs(w2)) if (e.type === 'spawn') spawned.add(e.enemyId);
    }
    check('Clopotar: bătaia are telegraph (ring) și fereastră vulnerabilă; cheamă ecouri', tg && vuln && spawned.size >= 5, `spawn=${spawned.size}`);
  }

  // ───────── Ecoul inamic ─────────
  {
    const w = solo(23); w.debugSkipTo('crypt'); w.hitstop = 0;
    let split = false, tgRect = false, vuln = false, clone = false, hurt = false;
    for (let i = 0; i < 60 * 25; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp;
      for (const e of w.enemies) {
        if (e.variant === 'echo' && e.state === 'split' && e.telegraph?.kind === 'circle') split = true;
        if (e.ai.echo && e.state === 'windup' && e.telegraph?.kind === 'rect') tgRect = true;
        if (e.ai.echo && e.state === 'recover' && e.vulnerable) vuln = true;
        if (e.variant === 'clone') clone = true;
      }
      for (const e of evs(w)) if (e.type === 'heroHurt') hurt = true;
    }
    check('Ecou: se desparte (telegraph), clona apare în flanc, atacă cu telegraph și fereastră, rănește', split && clone && tgRect && vuln && hurt);
  }

  // ───────── Camera Conductoarelor ─────────
  {
    const w = solo(24); w.debugSkipTo('crypt_conductors'); w.hitstop = 0;
    let discharge = 0, pts = 0;
    stay(w, 3); for (const e of evs(w)) if (e.type === 'conductorDischarge') { discharge++; pts = e.points.length; }
    check('Conductoare: descărcare demonstrativă prin 3 conductoare + 3 ținte de probă', discharge >= 1 && pts === 3 && w.geom.obstacles.filter(o => o.kind === 'conductor').length === 3 && w.enemies.filter(e => e.ai.probe).length === 3);
    check('Conductoare: Furtuna nedescoperită, poarta închisă', !w.player('p1')!.unlockedSkills.includes('storm') && !D(w).gateOpen);
    w.hero.pos = { x: 0, y: 10 }; stay(w, 0.3);
    let unl = false, msgS = false; for (const e of evs(w)) { if (e.type === 'skillUnlocked' && e.skill === 'storm') unl = true; if (e.type === 'message' && e.text.includes('Furtuna')) msgS = true; }
    check('Conductoare: atingerea mijlocului deblochează Furtuna + mesaj', unl && msgS && w.player('p1')!.unlockedSkills.includes('storm') && D(w).storm.discovered);
    stay(w, 5);
    check('Conductoare: poarta așteaptă Furtuna (nu se deschide înainte de timp)', !D(w).gateOpen && D(w).storm.fallbackLeft > 10);
    w.emit({ type: 'stormPlace', pos: { x: 0, y: 0 }, rods: [], delay: 0.5, pid: 'p1' } as GameEvent); stay(w, 0.2);
    check('Conductoare: după stormPlace al jucătorului poarta se deschide', D(w).gateOpen && D(w).storm.used.p1 === true);
    const f = solo(25); f.debugSkipTo('crypt_conductors'); f.hero.pos = { x: 0, y: 0 }; stay(f, 0.3); stay(f, 26);
    check('Conductoare: după 25 s fără Furtună poarta se deschide oricum', D(f).gateOpen);
    const d2 = duo(26); d2.debugSkipTo('crypt_conductors'); d2.players[0].hero.pos = { x: 0, y: 0 }; stay(d2, 0.3);
    check('Conductoare (duo): Furtuna se deblochează pentru fiecare jucător', d2.players.every(p => p.unlockedSkills.includes('storm')));
    d2.emit({ type: 'stormPlace', pos: { x: 0, y: 0 }, rods: [], delay: 0.5, pid: 'A' } as GameEvent); stay(d2, 0.2);
    check('Conductoare (duo): cu un singur jucător care a folosit Furtuna poarta rămâne închisă', !D(d2).gateOpen);
    d2.emit({ type: 'stormPlace', pos: { x: 0, y: 0 }, rods: [], delay: 0.5, pid: 'B' } as GameEvent); stay(d2, 0.2);
    check('Conductoare (duo): după ambii jucători poarta se deschide', D(d2).gateOpen);
  }

  // ───────── Ecoul (hazard) lovește doar după întârziere ─────────
  {
    const w = solo(27); w.debugSkipTo('crypt_conductors'); w.hitstop = 0; clearEnemies(w);
    const hz = addEcho(w, { shape: 'circle', path: [{ x: 300, y: 0 }], radius: 60, damage: 20 });
    let hurtT = -1, strikes = 0;
    for (let i = 0; i < 60 * 3 && hurtT < 0; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.pos = { x: 300, y: 0 };
      for (const e of evs(w)) { if (e.type === 'heroHurt' && hurtT < 0) hurtT = w.time; if (e.type === 'echoStrike') strikes++; }
    }
    check('Ecou: nu rănește cât e fantomă (mark), lovește după ~1,6 s', hurtT > 1.55 && hurtT < 2.2 && hz.delay === 1.6 && strikes === 1, `hurt@${hurtT.toFixed(2)}`);
    const w2 = solo(28); w2.debugSkipTo('crypt_conductors'); clearEnemies(w2); w2.hitstop = 0;
    const hz2 = addEcho(w2, { shape: 'line', path: [{ x: 0, y: 200 }, { x: 400, y: 200 }], width: 70, damage: 20 });
    let hurt2 = false; for (let i = 0; i < 60 * 3; i++) { w2.step(DT, idle(w2)); w2.hitstop = 0; w2.hero.pos = { x: 300, y: 0 }; for (const e of evs(w2)) if (e.type === 'heroHurt') hurt2 = true; }
    check('Ecou: cine nu stă pe traseu nu e lovit; hazardul dispare după lovitură', !hurt2 && !w2.hazards.includes(hz2) && inEcho(hz2, { x: 200, y: 200 }, 16) && !inEcho(hz2, { x: 200, y: 0 }, 16));
  }

  // ───────── Cantorul: atacuri măsurabile ─────────
  {
    const w = solo(29); w.debugSkipTo('cantor'); w.hitstop = 0;
    const b = bossOf(w);
    const S = { noteTg: false, noteDmg: false, noteVuln: false, noteEcho: 0, chordTg: 0, chordDmg: false, chordVuln: false, chordEcho: 0 };
    let prev = '', t0 = 0, windup = 0, delayOk = true;
    for (let i = 0; i < 60 * 30; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.invuln = 0; w.hero.pos = { x: 0, y: 230 };
      if (b.state === 'noteWindup' && b.telegraph?.kind === 'rect') { S.noteTg = true; if (prev !== 'noteWindup') t0 = w.time; windup = w.time - t0; }
      if (b.state === 'noteRecover' && b.vulnerable) S.noteVuln = true;
      if (b.state === 'chordRecover' && b.vulnerable) S.chordVuln = true;
      if (b.state === 'chordWindup') S.chordTg = Math.max(S.chordTg, w.hazards.filter(h => h.kind === 'shard' && h.state === 'warn').length);
      for (const e of evs(w)) {
        if (e.type === 'heroHurt' && e.source === 'beam') S.noteDmg = true;
        if (e.type === 'heroHurt' && e.source === 'shard') S.chordDmg = true;
        if (e.type === 'echoMark') { if (e.shape === 'line') S.noteEcho++; else S.chordEcho++; }
      }
      for (const h of w.hazards) if (h.kind === 'echo' && h.n === 0 && h.state === 'strike' && Math.abs(h.delay - 1.6) > 0.01) delayOk = false;
      prev = b.state;
    }
    check('Cantor: nota — telegraph rect (~1 s), daune, fereastră vulnerabilă, ecou linie', S.noteTg && S.noteDmg && S.noteVuln && S.noteEcho >= 1 && windup >= 0.9 && windup <= 1.1, `windup=${windup.toFixed(2)}`);
    check('Cantor: acordul — cercuri semnalizate (≥4), daune, fereastră vulnerabilă, ecouri cerc', S.chordTg >= 4 && S.chordDmg && S.chordVuln && S.chordEcho >= 4, `cercuri=${S.chordTg}`);
    check('Cantor: ecourile au întârziere 1,6 s', delayOk);
  }
  {
    const w = solo(30); w.debugSkipTo('cantor'); w.hitstop = 0;
    let hz: Echo | undefined, markT = 0, strikeT = 0;
    for (let i = 0; i < 60 * 15 && !strikeT; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.invuln = 10; w.hero.pos = { x: 0, y: 440 };
      if (!hz) { hz = w.hazards.find(h => h.kind === 'echo') as Echo | undefined; if (hz) markT = w.time; } else if (hz.state === 'strike') strikeT = w.time;
    }
    check('Cantor: ecoul notei repetă traseul și lovește la ~1,6 s după lovitură', !!hz && Math.abs(strikeT - markT - 1.6) < 0.1 && hz.path.length === 2, `Δ=${(strikeT - markT).toFixed(2)}`);
  }
  {
    const w = solo(31); w.debugSkipTo('cantor'); w.hitstop = 0; const b = bossOf(w);
    let cry = false, stunV = false, dbl = 0, single = 0;
    for (let i = 0; i < 60 * 12; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.pos = { x: 0, y: 440 };
      if (i === 120) b.hp = Math.floor(b.maxHp * 0.49);
      if (b.state === 'cryWindup' && b.telegraph?.kind === 'circle') cry = true;
      if (b.state === 'stunned' && b.vulnerable) stunV = true;
    }
    check('Cantor: la 50% strigăt cu telegraph, apoi amețit/vulnerabil; faza 2 în view', cry && stunV && D(w).boss!.phase2 && b.ai.cried === 1);
    for (let i = 0; i < 60 * 14; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.pos = { x: 0, y: 440 };
      for (const h of w.hazards) if (h.kind === 'echo' && h.t < 0.02 && h.n === 0 && h.state === 'mark') { if (h.repeats === 2) dbl++; else single++; }
    }
    check('Cantor faza 2: ecourile se dublează (repeats=2)', dbl >= 2 && single === 0, `duble=${dbl} simple=${single}`);
    const w2 = solo(32); w2.debugSkipTo('cantor2'); w2.hitstop = 0; let strikes = 0;
    for (let i = 0; i < 60 * 16 && strikes < 2; i++) { w2.step(DT, idle(w2)); w2.hitstop = 0; w2.hero.hp = w2.hero.maxHp; w2.hero.pos = { x: 0, y: 440 }; for (const e of evs(w2)) if (e.type === 'echoStrike') strikes++; }
    check('Cantor faza 2: același ecou lovește de două ori', strikes >= 2);
  }
  {
    const w = solo(33); w.debugSkipTo('cantor'); w.hitstop = 0; const b = bossOf(w);
    let done: any = null, victory = false, lastMsg = '';
    for (let i = 0; i < 60 * 120 && !w.over; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.invuln = 10; w.hero.pos = { x: 0, y: 440 };
      if (b.vulnerable) { damageEnemy(w, b, 250, 'melee'); w.hitstop = 0; }
      for (const e of evs(w)) { if (e.type === 'expeditionComplete') done = e; if (e.type === 'phase' && e.phase === 'victory') victory = true; if (e.type === 'message') lastMsg = e.text; }
    }
    check('Cantor: victorie → phase victory + expeditionComplete {crypt, normal}', victory && w.phase === 'victory' && done?.dungeonId === 'crypt' && done?.difficulty === 'normal' && done.branch === undefined, JSON.stringify(done));
    check('Cantor: nu moare înainte de strigăt/faza 2 (plafon), mesaj final', b.ai.cried === 1 && b.ai.p2n >= 3 && lastMsg.includes('Cantorul'), `cried=${b.ai.cried} p2n=${b.ai.p2n} msg=${lastMsg}`);
  }

  // ───────── Cripta completă cu botul ─────────
  {
    const { measure } = await import('./measure_nyx');
    const r = measure(1, ['p1'], { dungeon: 'crypt', immortal: true });
    check('Cripta (bot solo, nemuritor): gallery>ossuary>conductors>choir → victorie + expeditionComplete, 200–360 s', r.phase === 'victory' && r.complete && Object.keys(r.dur).join('>') === 'gallery>ossuary>conductors>choir' && r.total >= 200 && r.total <= 360, `total=${r.total.toFixed(0)} ${JSON.stringify(r.dur)}`);
    const d2 = measure(11, ['A', 'B'], { dungeon: 'crypt', immortal: true });
    check('Cripta (bot duo, nemuritor): victorie fără blocaje', d2.phase === 'victory' && d2.complete, `total=${d2.total.toFixed(0)}`);
  }

  // ───────── Ramificația Turnătoriei ─────────
  {
    const w = solo(34); w.startExpedition('foundry', 'normal', { branch: true });
    check('Ramificație: roomCount 5 când e activă', D(w).roomCount === 5);
    w.debugSkipTo('branch'); w.hitstop = 0; run(w, 0.1);
    const ex = D(w).exits;
    check('Ramificație: două ieșiri deschise, semnalizate cu etichete', ex.length === 2 && ex[0].kind === 'elite' && ex[0].label === 'Elită — echipament' && ex[1].kind === 'challenge' && ex[1].label === 'Provocare de poziționare — recompensă magică' && ex.every(e => e.open) && D(w).gateOpen);
    check('Ramificație: graful de navigare duce la prima ieșire (bot) și conține a doua', D(w).route[D(w).route.length - 1].x === ex[0].pos.x && D(w).nav.some(n => n.id === 'gate_challenge'));
    w.hero.pos = { ...ex[0].pos }; let chosen = ''; stay(w, 1.2); for (const e of evs(w)) if (e.type === 'branchChosen') chosen = e.kind;
    check('Ramificație: poarta stângă = Elită (branchChoice, eveniment)', chosen === 'elite' && D(w).branchChoice === 'elite' && D(w).roomId === 'branch_elite' && D(w).roomCount === 5);
    stay(w, 2.5);
    const el = w.enemies.find(e => e.variant === 'elite')!;
    check('Elită: e.ai.elite=1, aură, mult HP', !!el && el.ai.elite === 1 && el.aura! > 0 && el.maxHp >= 400);
    const atk = { slam: false, charge: false, vuln: 0 }; let auraHurt = false, bd: any = null;
    for (let i = 0; i < 60 * 40 && el.alive; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp;
      if (el.state === 'slamWindup' && el.telegraph?.kind === 'circle') atk.slam = true;
      if (el.state === 'chargeWindup' && el.telegraph?.kind === 'rect') atk.charge = true;
      if (el.state === 'recover' && el.vulnerable) atk.vuln++;
      if (i === 60 * 20) w.hero.pos = { x: el.pos.x + 20, y: el.pos.y };
      for (const e of w.drainEvents() as GameEvent[]) { if (e.type === 'heroHurt' && e.source === 'enemy') auraHurt = true; if (e.type === 'branchDone') bd = e; }
      if (i > 60 * 24) el.hp = Math.max(0, el.hp - 5);
      if (el.hp <= 0 && el.alive) damageEnemy(w, el, 1, 'melee');
    }
    for (let i = 0; i < 30; i++) { w.step(DT, idle(w)); for (const e of w.drainEvents() as GameEvent[]) if (e.type === 'branchDone') bd = e; }
    check('Elită: atacuri semnalizate (cerc + încărcare) cu fereastră de contraatac; aura rănește', atk.slam && atk.charge && atk.vuln > 30 && auraHurt, JSON.stringify(atk));
    check('Elită: branchDone {kind:elite} la moartea ei, poarta se deschide', !!bd && bd.kind === 'elite' && D(w).branchDone === 'elite' && D(w).gateOpen, JSON.stringify(bd));
  }
  {
    const w = solo(35); w.debugSkipTo('branch'); w.hitstop = 0; run(w, 0.1);
    w.hero.pos = { ...D(w).exits[1].pos }; stay(w, 1.2);
    check('Ramificație: poarta dreaptă = Provocare', D(w).branchChoice === 'challenge' && D(w).roomId === 'branch_plates' && !!D(w).challenge);
    const pl = w.director.rt.def.plates!;
    check('Provocare: 9 plăci, tipare cu ≥3 plăci libere în fiecare pas', w.hazards.filter(h => h.kind === 'plate').length === 9 && (() => { for (let k = 0; k < 60; k++) { if (9 - plateStep(pl, k * 2.4 + 0.1).lit.length < 3) return false; } return true; })());
    let warn = 0, lit = 0, litHurt = false, bd: any = null;
    w.hero.pos = { x: -300, y: 0 };
    for (let i = 0; i < 60 * 36 && !bd; i++) {
      const all = w.hazards.filter(h => h.kind === 'plate') as Plate[];
      const bad = all.filter(h => h.state !== 'idle');
      const dMin = (p: Plate) => Math.min(999, ...bad.map(x => dist(x.pos, p.pos)));
      const free = all.filter(h => !bad.includes(h)).sort((a, b) => dMin(b) - dMin(a));
      if (i > 60 * 3 && free[0]) w.hero.pos = { ...free[0].pos };
      w.step(DT, idle(w)); w.hitstop = 0;
      if (bad.some(h => h.state === 'warn')) warn++;
      if (bad.some(h => h.state === 'lit')) lit++;
      for (const e of evs(w)) { if (e.type === 'heroHurt' && e.source === 'plate') litHurt = true; if (e.type === 'branchDone') bd = e; }
    }
    check('Provocare: plăcile avertizează înainte să lovească; 30 s pe plăci stinse → branchDone {challenge}', warn > 60 && lit > 30 && !litHurt && !!bd && bd.kind === 'challenge' && D(w).gateOpen, `warn=${warn} lit=${lit} hurt=${litHurt}`);
    const w2 = solo(36); w2.debugSkipTo('branch'); w2.hero.pos = { ...D(w2).exits[1].pos }; stay(w2, 1.2); w2.hitstop = 0;
    let hurt = false;
    for (let i = 0; i < 60 * 12 && !hurt; i++) {
      const p0 = w2.hazards.find(h => h.kind === 'plate' && h.state === 'lit') as Plate | undefined; if (p0) w2.hero.pos = { ...p0.pos };
      w2.step(DT, idle(w2)); w2.hitstop = 0; for (const e of evs(w2)) if (e.type === 'heroHurt' && e.source === 'plate') hurt = true;
    }
    check('Provocare: o placă aprinsă rănește (source plate)', hurt);
  }
  {
    // Victorie după ramificație: expeditionComplete poartă ramificația
    const w = solo(37); w.startExpedition('foundry', 'normal', { branch: true }); w.debugSkipTo('boss'); w.director.branchDone = 'elite'; w.hitstop = 0;
    const b = bossOf(w); let done: any = null;
    for (let i = 0; i < 60 * 200 && !w.over; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.invuln = 10;
      if (b.vulnerable) { damageEnemy(w, b, 300, 'melee'); w.hitstop = 0; }
      for (const e of evs(w)) if (e.type === 'expeditionComplete') done = e;
    }
    check('Victorie Turnătorie: expeditionComplete {foundry, normal, branch:elite}', w.phase === 'victory' && done?.dungeonId === 'foundry' && done?.difficulty === 'normal' && done?.branch === 'elite', JSON.stringify(done));
  }

  // ───────── Veteran ─────────
  {
    const w = solo(38); w.debugSkipTo('veteran_bell'); w.hitstop = 0;
    let sector: Hot | undefined;
    for (let i = 0; i < 60 * 45 && !sector; i++) { w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.pos = { x: 0, y: -300 }; sector = w.hazards.find(h => h.kind === 'hot_sector') as Hot | undefined; }
    check('Veteran Turnător: prima undă lasă un sector încins (arc de cerc)', !!sector && sector.rOut > sector.rIn && sector.a1 > sector.a0);
    let warnSeen = false, hotHurt = false, viewAvoid = false;
    const avoidFree = !!sector && sector.avoid.length >= 3 && sector.avoid.every(p => !inHotSector(sector!, p, 0));
    for (let i = 0; i < 60 * 12 && sector; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp;
      const sec = w.hazards.find(h => h.kind === 'hot_sector') as Hot | undefined;
      if (!sec) break;
      if (sec.state === 'warn') warnSeen = true;
      if (D(w).veteran?.kind === 'hot_sector') viewAvoid = D(w).veteran!.avoidPath.length >= 3 && D(w).veteran!.avoidPath.every(p => !inHotSector(sec, p, 0));
      const mid = (sec.a0 + sec.a1) / 2;
      w.hero.pos = sec.state === 'hot' ? { x: Math.cos(mid) * 300, y: Math.sin(mid) * 300 } : { x: Math.cos(mid + 3) * 300, y: Math.sin(mid + 3) * 300 };
      if (sec.state === 'hot') w.hero.invuln = 0;
      for (const e of evs(w)) if (e.type === 'heroHurt' && e.source === 'hot') hotHurt = true;
    }
    check('Veteran Turnător: sector cu avertizare, rănește când e hot, cale de evitare liberă și vizibilă în view', warnSeen && hotHurt && avoidFree && viewAvoid, `warn=${warnSeen} hurt=${hotHurt} avoid=${avoidFree} view=${viewAvoid}`);
  }
  {
    const w = solo(39); w.debugSkipTo('cantor_veteran'); w.hitstop = 0;
    let extra: Echo | undefined, main: Echo | undefined, viewOk = false;
    for (let i = 0; i < 60 * 20 && !extra; i++) {
      w.step(DT, idle(w)); w.hitstop = 0; w.hero.hp = w.hero.maxHp; w.hero.invuln = 10; w.hero.pos = { x: 120, y: 200 };
      extra = w.hazards.find(h => h.kind === 'echo' && h.extra) as Echo | undefined;
      main = w.hazards.find(h => h.kind === 'echo' && !h.extra && h.shape === 'line') as Echo | undefined;
      if (extra && D(w).veteran) viewOk = D(w).veteran!.kind === 'echo_extra' && D(w).veteran!.avoidPath.length === 2;
    }
    const clear = !!extra && !!main && extra.avoid!.every(p => !inEcho(extra!, p, 16) && !inEcho(main!, p, 16));
    check('Veteran Cantor: ecou suplimentar pe ruta de retragere, cu cale liberă (view.veteran.avoidPath)', !!extra && extra.delay > main!.delay && clear && viewOk, `extra=${!!extra} clear=${clear} view=${viewOk}`);
    check('Veteran Cantor: viața ×1.3', bossOf(w).maxHp === Math.round(7500 * 1.3));
    const n = solo(40); n.debugSkipTo('cantor'); n.hitstop = 0; let ex = false;
    for (let i = 0; i < 60 * 20; i++) { n.step(DT, idle(n)); n.hitstop = 0; n.hero.hp = n.hero.maxHp; n.hero.invuln = 10; if (n.hazards.some(h => h.kind === 'echo' && h.extra)) ex = true; }
    check('Normal: fără ecoul suplimentar', !ex);
  }

  // ───────── Scalare duo în Criptă + încetinire ─────────
  {
    const w = duo(41); w.startExpedition('crypt'); w.debugSkipTo('cantor'); run(w, 0.1);
    check('Cripta: scalare duo (boss ×1.9)', bossOf(w).maxHp === Math.round(7500 * 1.9) && D(w).scale.players === 2);
    const a = duo(42); a.startExpedition('crypt'); const b2 = solo(42); b2.startExpedition('crypt'); stay(a, 20); stay(b2, 20);
    check('Cripta: mai mulți inamici în duo (+40%)', a.enemies.length > b2.enemies.length, `${a.enemies.length}/${b2.enemies.length}`);
    const s = solo(43); s.debugSkipTo('arena'); clearEnemies(s);
    const g = s.spawnEnemy('grunt', { x: 300, y: 0 }); s.hero.pos = { x: -300, y: 0 };
    const p0 = g.pos.x; stay(s, 0.5); const free = p0 - g.pos.x;
    g.pos.x = 300; g.slow = 0.5; g.slowT = 5; stay(s, 0.5); const slowed = 300 - g.pos.x;
    check('Încetinire: grunt încetinit (slow/slowT) se mișcă ~jumătate', slowed < free * 0.7 && slowed > 0, `liber=${free.toFixed(0)} lent=${slowed.toFixed(0)}`);
  }
  void ({} as Vec);
}
