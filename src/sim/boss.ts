// Turnătorul (Nyx): bossul expediției. Fiecare atac are telegraph vizibil și o fereastră de contraatac (vulnerable).
// FAZA 1 (peste 50% viață), ciclul: lovitură frontală, lovitură frontală, clopot.
//  (a) lovitura frontală: slamWindup (telegraph rect) → bossSlam → slamRecover (ciocan înfipt, vulnerable)
//  (b) lovirea clopotului: toBell → bellWindup (telegraph ring) → bellToll + undă → stunned (vulnerable)
// LA 50%: Turnătorul lovește clopotul cu toată forța (crackWindup, ring mare): clopotul CRAPĂ (bellCrack), se micșorează și
//  se fragmentează, apar ajutoare, apoi e amețit (vulnerable). Ciclul FAZEI 2: lovitură rapidă, ploaie de cioburi, clopot dublu.
//  (c) ploaia de cioburi: shardWindup (cercuri 'shard' în starea warn ~1.2 s, la fel ca un telegraph) → impact → shardRecover (vulnerable)
//  (d) clopot dublu: bellWindup (ring) → undă → bellGap (al doilea ring) → a doua undă → stunned (vulnerable); eschiva prin fiecare undă
// Stări (e.state): spawn | approach | slamWindup | slamRecover | toBell | bellWindup | bellGap | crackWindup | shardWindup | shardRecover | stunned
// Randarea citește e.state, e.telegraph, e.vulnerable, e.ai.phase2 (1 sub 50% HP) și e.ai.cracked.
import { CFG } from './config';
import { copy, dirTo, dist, dot, len, scale, sub, add } from './math';
import type { Enemy, Vec } from './types';
import { damageHero, type World } from './world';
import { scaledCount, spawnScaled } from './dungeon/scale';
import { addHotSector } from './dungeon/hazards';
import { updateCantor } from './boss_cantor';
import { enemySpeedMul } from './skills/common';

export const BOSS = {
  speed: 92, bellSpeed: 150,
  spawnTime: 1.4,
  slamRange: 190, approachMax: 3.2,
  slamWindup: 0.9, slamTrack: 0.5, slamLength: 240, slamWidth: 150, slamDamage: 28, slamRecover: 1.4,
  /** Lovitura din faza a doua: mai rapidă (dar tot semnalizată). */
  slamWindup2: 0.7, slamTrack2: 0.32,
  bellWindup: 1.0, bellRingExtra: 34,
  waveSpeed: 330, waveThickness: 46, waveDamage: 24,
  /** Pauza dintre cele două unde ale clopotului dublu (> dashCd, ca eschiva să poată fi repetată). */
  waveGap: 1.15,
  stunTime: 2.2,
  crackWindup: 1.7, crackStun: 2.8,
  shardWarn: 1.2, shardImpact: 0.35, shardRadius: 62, shardDamage: 22, shardRecover: 2.0, shardBase: 5,
  phase2Hp: 0.5, addsMin: 2, addsMax: 3,
  crackedBellRadius: 54,
  /** Plafoane de daune pe fază: sub prag viața nu coboară până nu s-a încheiat secvența fazei (crăparea; un ciclu complet al fazei 2). */
  phase1Floor: 0.5, phase2Floor: 0.12, phase2Attacks: 3, minFloorHp: 90,
} as const;

export function initBoss(e: Enemy) {
  e.state = 'spawn';
  e.ai = { cycle: 0, p2n: 0, phase2: 0, cracked: 0, crackNext: 0, sawSlam: 0, sawBell: 0, sawShard: 0, sawBell2: 0, dx: 1, dy: 0 };
}

/** Încheie un atac: următorul din ciclu; în faza 2 numără atacurile (pentru plafonul de viață). */
function endAttack(A: Record<string, number>) {
  A.cycle++;
  if (A.cracked) A.p2n++;
}

/**
 * Plafonul de daune: până la crăpare Turnătorul nu coboară sub 50%; după crăpare nu coboară sub ~12% până nu a făcut
 * un ciclu complet al fazei 2 (ploaie de cioburi, clopot dublu, lovitură). Se aplică la fiecare pas (loviturile unui cadru sunt mici).
 */
export function bossFloor(e: Enemy): number {
  const A = e.ai;
  if (!A.cracked) return Math.max(BOSS.minFloorHp, Math.floor(e.maxHp * BOSS.phase1Floor));
  if (A.p2n < BOSS.phase2Attacks) return Math.max(BOSS.minFloorHp, Math.ceil(e.maxHp * BOSS.phase2Floor));
  return 0;
}

function setSt(e: Enemy, s: string) { e.state = s; e.stateT = 0; }

function toward(e: Enemy, dir: Vec, speed: number, dt: number) {
  speed *= enemySpeedMul(e);
  e.pos.x += dir.x * speed * dt;
  e.pos.y += dir.y * speed * dt;
  e.vel = scale(dir, speed);
}

function say(w: World, text: string, duration = 4.5) { w.emit({ type: 'message', text, duration }); }

/** Raza curentă a clopotului (se micșorează după crăpătură). */
export function bellRadius(w: World): number {
  return w.geom.obstacles.find(o => o.kind === 'bell')?.r ?? CFG.arena.bellRadius;
}

/** Clopotul crapă: obstacolul se micșorează și se fragmentează în doi stâlpi mici. Idempotent. */
export function applyBellCrack(w: World, e?: Enemy) {
  const bell = w.geom.obstacles.find(o => o.kind === 'bell');
  if (bell && bell.r > BOSS.crackedBellRadius) {
    bell.r = BOSS.crackedBellRadius;
    for (const a of [0.7, Math.PI + 0.7]) {
      w.geom.obstacles.push({ pos: { x: Math.cos(a) * 118, y: Math.sin(a) * 118 }, r: 20, kind: 'pillar' });
    }
  }
  if (e) { e.ai.cracked = 1; e.ai.phase2 = 1; e.ai.crackNext = 0; }
  w.emit({ type: 'bellCrack', pos: { x: 0, y: 0 } });
}

function nextAttack(A: Record<string, number>): 'slam' | 'shard' | 'bell' | 'bell2' {
  if (A.phase2) return (['slam', 'shard', 'bell2'] as const)[A.cycle % 3];
  return A.cycle % 3 === 2 ? 'bell' : 'slam';
}

/** Lovește toți eroii vii din dreptunghiul frontal (fiecare cu propriul w.cur). */
function slamHit(w: World, e: Enemy, dir: Vec) {
  const saved = w.cur;
  for (const pl of w.players) {
    const h = pl.hero;
    if (!h.alive) continue;
    const rel = sub(h.pos, e.pos);
    const fwd = dot(rel, dir);
    const lat = Math.abs(rel.x * -dir.y + rel.y * dir.x);
    if (fwd > -h.radius * 0.5 && fwd < BOSS.slamLength + h.radius * 0.5 && lat < BOSS.slamWidth / 2 + h.radius * 0.5) {
      w.cur = pl;
      damageHero(w, BOSS.slamDamage, 'slam', e.pos);
    }
  }
  w.cur = saved;
}

function spawnAdds(w: World, base: number) {
  const h = w.hero;
  const n = scaledCount(w, base);
  const alive = w.enemies.filter(o => o.alive && o.kind === 'grunt').length;
  const cap = 5 + 2 * (w.players.filter(p => p.connected).length - 1);
  for (let i = 0; i < Math.min(n, Math.max(0, cap - alive)); i++) {
    const ang = Math.atan2(h.pos.y, h.pos.x) + Math.PI + (i - (n - 1) / 2) * 0.5;
    const r = CFG.arena.radius - 40;
    spawnScaled(w, 'grunt', { x: Math.cos(ang) * r, y: Math.sin(ang) * r });
  }
}

function launchWave(w: World) {
  w.emit({ type: 'bellToll', pos: { x: 0, y: 0 }, strong: true });
  w.hazards.push({
    kind: 'wave', center: { x: 0, y: 0 }, r: bellRadius(w), thickness: BOSS.waveThickness,
    speed: BOSS.waveSpeed, maxR: CFG.arena.radius + 60, damage: BOSS.waveDamage, hitHero: false,
  });
}

/** Cercurile ciobului: unul sub fiecare erou viu + altele, la distanță între ele (rămâne mereu loc liber). */
function spawnShards(w: World) {
  const spots: Vec[] = [];
  for (const pl of w.players) if (pl.hero.alive) spots.push(copy(pl.hero.pos));
  const total = BOSS.shardBase + 2 * (w.players.filter(p => p.connected).length - 1);
  const minGap = BOSS.shardRadius * 2.1;
  const br = bellRadius(w);
  for (let tries = 0; spots.length < total && tries < 80; tries++) {
    const a = w.rng() * Math.PI * 2, r = br + 70 + w.rng() * (CFG.arena.radius - 90 - br - 70);
    const p = { x: Math.cos(a) * r, y: Math.sin(a) * r };
    if (spots.every(s => dist(s, p) >= minGap)) spots.push(p);
  }
  for (const p of spots) {
    w.hazards.push({ kind: 'shard', pos: p, radius: BOSS.shardRadius, state: 'warn', t: 0, warn: BOSS.shardWarn, damage: BOSS.shardDamage, r: 0, maxR: 1e9 });
  }
}

/** Ciobii: warn (semnalizat) → impact (rănește o dată) → dispar. Apelat o dată pe pas din director. */
export function updateShards(w: World, dt: number) {
  const saved = w.cur;
  for (const hz of w.hazards) {
    if (hz.kind !== 'shard') continue;
    hz.t += dt;
    if (hz.state === 'warn' && hz.t >= hz.warn) {
      hz.state = 'impact'; hz.t = 0;
      w.emit({ type: 'shardImpact', pos: copy(hz.pos), radius: hz.radius });
      for (const pl of w.players) {
        const h = pl.hero;
        if (!h.alive || dist(h.pos, hz.pos) >= hz.radius + h.radius * 0.6) continue;
        w.cur = pl;
        damageHero(w, hz.damage, 'shard', hz.pos);
      }
    }
  }
  w.cur = saved;
  w.hazards = w.hazards.filter(hz => !(hz.kind === 'shard' && hz.state === 'impact' && hz.t >= BOSS.shardImpact));
}

/**
 * Veteran: prima unda a clopotului lasa un sector incins (arc de cerc, semnalizat ~0,9 s, apoi arde ~7 s) pe partea unde stau eroii.
 * Influenteaza traseul pana la a doua unda; calea de evitare e expusa in hazard (`avoid`) si in w.dungeon.veteran.
 */
function veteranSector(w: World) {
  if (!w.director.vet) return;
  const h = w.hero;
  const br = bellRadius(w);
  const shift = (w.rng() - 0.5) * 0.7;
  addHotSector(w, { x: 0, y: 0 }, br + 14, CFG.arena.radius - 6, Math.atan2(h.pos.y, h.pos.x) + shift);
  w.emit({ type: 'message', text: 'Veteran: unda a lăsat un sector încins. Rămâi pe calea marcată, în afara arcului roșu, până la a doua undă.', duration: 5 });
}

export function updateBoss(w: World, e: Enemy, dt: number) {
  if (e.variant === 'cantor') { updateCantor(w, e, dt); return; }
  const h = w.hero;
  const A = e.ai;
  if (e.alive) { const f = bossFloor(e); if (f > 0 && e.hp < f) e.hp = f; }
  if (!A.phase2 && e.hp <= e.maxHp * BOSS.phase2Hp) {
    A.phase2 = 1;
    A.crackNext = 1;
    say(w, 'Turnătorul se înfurie! Se îndreaptă spre clopot.', 3.5);
  }
  const toHero = dirTo(e.pos, h.pos);

  switch (e.state) {
    case 'spawn': {
      e.vulnerable = false;
      if (e.stateT >= BOSS.spawnTime) { A.cycle = 0; setSt(e, 'approach'); }
      break;
    }
    case 'approach': {
      e.vulnerable = false;
      e.facing = toHero;
      if (A.crackNext) { setSt(e, 'toBell'); break; }
      const atk = nextAttack(A);
      if (atk === 'bell' || atk === 'bell2') { setSt(e, 'toBell'); break; }
      if (atk === 'shard') {
        setSt(e, 'shardWindup');
        spawnShards(w);
        if (!A.sawShard) {
          A.sawShard = 1;
          say(w, 'Cioburi cad pe cercurile roșii: ieși din cerc înainte să se umple. Apoi Turnătorul e deschis!');
        }
        break;
      }
      const d = dist(e.pos, h.pos);
      if (d > BOSS.slamRange * 0.8) toward(e, toHero, BOSS.speed, dt);
      if (d <= BOSS.slamRange || e.stateT >= BOSS.approachMax) {
        setSt(e, 'slamWindup');
        A.dx = toHero.x; A.dy = toHero.y;
        e.telegraph = { kind: 'rect', origin: copy(e.pos), dir: toHero, length: BOSS.slamLength, width: BOSS.slamWidth, progress: 0 };
        w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'rect', enemyId: e.id });
        if (!A.sawSlam) {
          A.sawSlam = 1;
          say(w, 'Ciocanul cade în dreptunghi: ieși într-o parte sau eschivează (Spațiu). Apoi e deschis!');
        }
      }
      break;
    }
    case 'slamWindup': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'rect') { setSt(e, 'approach'); break; }
      const wind = A.phase2 ? BOSS.slamWindup2 : BOSS.slamWindup;
      const track = A.phase2 ? BOSS.slamTrack2 : BOSS.slamTrack;
      tg.progress = Math.min(1, e.stateT / wind);
      tg.origin = copy(e.pos);
      if (e.stateT < track) { tg.dir = toHero; A.dx = toHero.x; A.dy = toHero.y; }
      e.facing = tg.dir;
      if (e.stateT >= wind) {
        const dir = { x: A.dx, y: A.dy };
        slamHit(w, e, dir);
        w.emit({ type: 'bossSlam', pos: add(e.pos, scale(dir, BOSS.slamLength * 0.7)), dir: copy(dir) });
        e.telegraph = null;
        setSt(e, 'slamRecover');
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'slamRecover': {
      e.vulnerable = true;
      if (e.stateT >= BOSS.slamRecover) { e.vulnerable = false; setSt(e, 'approach'); }
      break;
    }
    case 'toBell': {
      e.vulnerable = false;
      const br = bellRadius(w);
      const stand = br + e.radius + 10;
      const dBell = len(e.pos);
      e.facing = dirTo(e.pos, { x: 0, y: 0 });
      if (dBell > stand) toward(e, e.facing, BOSS.bellSpeed, dt);
      if (dBell <= stand + 6 || e.stateT > 4) {
        if (A.crackNext) {
          setSt(e, 'crackWindup');
          e.telegraph = { kind: 'ring', center: { x: 0, y: 0 }, radius: br + BOSS.bellRingExtra + 26, progress: 0 };
          w.emit({ type: 'telegraph', pos: { x: 0, y: 0 }, kind: 'ring', enemyId: e.id });
          say(w, 'Turnătorul ridică ciocanul asupra clopotului! Depărtează-te de inel: clopotul va crăpa.', 3.5);
          break;
        }
        setSt(e, 'bellWindup');
        e.telegraph = { kind: 'ring', center: { x: 0, y: 0 }, radius: br + BOSS.bellRingExtra, progress: 0 };
        w.emit({ type: 'telegraph', pos: { x: 0, y: 0 }, kind: 'ring', enemyId: e.id });
        if (!A.sawBell) {
          A.sawBell = 1;
          say(w, 'Clopotul bate: eschivează PRIN undă (Spațiu) exact când te atinge. Apoi e amețit!');
        }
        if (nextAttack(A) === 'bell2' && !A.sawBell2) {
          A.sawBell2 = 1;
          say(w, 'Clopot dublu: eschivează prin prima undă, apoi încă o dată prin a doua. Între ele ai ~1 secundă.', 5);
        }
      }
      break;
    }
    case 'crackWindup': {
      const tg = e.telegraph;
      if (tg && tg.kind === 'ring') tg.progress = Math.min(1, e.stateT / BOSS.crackWindup);
      if (e.stateT >= BOSS.crackWindup) {
        applyBellCrack(w, e);
        say(w, 'Clopotul a crăpat! Acum cad cioburi pe cercurile roșii, iar unda vine de două ori. Lovește-l cât e amețit!', 5.5);
        spawnAdds(w, BOSS.addsMin);
        e.telegraph = null;
        A.cycle = 1; // primul atac nou: ploaia de cioburi
        setSt(e, 'stunned');
        e.ai.stunLen = BOSS.crackStun;
        e.vulnerable = true;
      }
      break;
    }
    case 'bellWindup': {
      const tg = e.telegraph;
      if (tg && tg.kind === 'ring') tg.progress = Math.min(1, e.stateT / BOSS.bellWindup);
      if (e.stateT >= BOSS.bellWindup) {
        launchWave(w);
        veteranSector(w);
        const double = A.phase2 && nextAttack(A) === 'bell2';
        if (double) {
          setSt(e, 'bellGap');
          e.telegraph = { kind: 'ring', center: { x: 0, y: 0 }, radius: bellRadius(w) + BOSS.bellRingExtra, progress: 0 };
          w.emit({ type: 'telegraph', pos: { x: 0, y: 0 }, kind: 'ring', enemyId: e.id });
          break;
        }
        if (A.phase2) spawnAdds(w, BOSS.addsMin);
        e.telegraph = null;
        setSt(e, 'stunned');
        e.ai.stunLen = BOSS.stunTime;
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'bellGap': {
      e.vulnerable = false;
      const tg = e.telegraph;
      if (tg && tg.kind === 'ring') tg.progress = Math.min(1, e.stateT / BOSS.waveGap);
      if (e.stateT >= BOSS.waveGap) {
        launchWave(w);
        spawnAdds(w, BOSS.addsMin);
        e.telegraph = null;
        setSt(e, 'stunned');
        e.ai.stunLen = BOSS.stunTime;
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'shardWindup': {
      e.vulnerable = false;
      e.facing = toHero;
      if (e.stateT >= BOSS.shardWarn + BOSS.shardImpact) {
        setSt(e, 'shardRecover');
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'shardRecover': {
      e.vulnerable = true;
      if (e.stateT >= BOSS.shardRecover) { e.vulnerable = false; setSt(e, 'approach'); }
      break;
    }
    case 'stunned': {
      e.vulnerable = true;
      if (e.stateT >= (e.ai.stunLen || BOSS.stunTime)) { e.vulnerable = false; e.ai.stunLen = 0; setSt(e, 'approach'); }
      break;
    }
    default: setSt(e, 'approach');
  }
}
