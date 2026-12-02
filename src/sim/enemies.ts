// Inamici (Nyx): Zgură (grunt) — grup, atac de aproape semnalizat; Nituitor (riveter) — la distanță, linie blocată.
// Stările AI (e.state) sunt expuse randării. Orice atac are telegraph și o fereastră de contraatac (vulnerable).
import { CFG } from './config';
import { copy, dirTo, dist, len, norm, rot, scale, sub, add } from './math';
import type { Enemy, EnemyKind, Vec } from './types';
import { damageHero, type World } from './world';
import { initBoss, updateBoss } from './boss';
import { enemySpeedMul } from './skills/common';
import { updateGuards, updateVariant } from './dungeon/variants';

/** Tuning inamici. */
export const EN = {
  grunt: {
    speed: 118, windupRange: 74, windup: 0.45, circleRadius: 50, circleReach: 42, damage: 11,
    recover: 0.8, cooldown: 1.1, maxWindups: 2, swerve: 0.55, swerveUntil: 150,
  },
  riveter: {
    speed: 100, minDist: 300, maxDist: 420, aim: 1.0, lockBefore: 0.3, rivetSpeed: 1100, rivetDamage: 12,
    rivetRadius: 7, rivetLife: 1.3, fireHold: 0.08, recover: 0.9, cooldown: 1.3, lineLength: 760, lineWidth: 24,
  },
} as const;

const STATS: Record<EnemyKind, { hp: number; radius: number; light: boolean }> = {
  dummy: { hp: 26, radius: 20, light: false },
  grunt: { hp: 30, radius: 17, light: true },
  riveter: { hp: 26, radius: 17, light: true },
  boss: { hp: 5000, radius: 46, light: false },
};

export function makeEnemy(w: World, kind: EnemyKind, pos: Vec): Enemy {
  const st = STATS[kind];
  const e: Enemy = {
    id: w.id(), kind, pos: copy(pos), vel: { x: 0, y: 0 }, facing: { x: 1, y: 0 },
    radius: st.radius, hp: st.hp, maxHp: st.hp, alive: true, light: st.light,
    state: 'idle', stateT: 0, telegraph: null, vulnerable: false, stun: 0, hitFlash: 0,
    knock: { x: 0, y: 0 }, hooked: false, emberCd: 0, returnOnly: kind === 'dummy', ai: {},
  };
  if (kind === 'grunt') {
    e.state = 'chase';
    e.ai.side = w.rng() < 0.5 ? -1 : 1;          // de ce parte înconjoară
    e.ai.cd = 0.4 + w.rng() * 1.2;               // pauză înainte de primul atac
    e.ai.speedMul = 0.9 + w.rng() * 0.2;
  } else if (kind === 'riveter') {
    e.state = 'reposition';
    e.ai.cd = 0.8 + w.rng() * 1.0;
    e.ai.strafe = w.rng() < 0.5 ? -1 : 1;
  } else if (kind === 'boss') initBoss(e);
  return e;
}

export function setState(e: Enemy, s: string) {
  e.state = s;
  e.stateT = 0;
}

export function updateEnemies(w: World, dt: number) {
  updateGuards(w);
  for (const e of w.enemies) {
    if (!e.alive) continue;
    // Fiecare inamic urmărește eroul viu cel mai apropiat (devine „jucătorul curent” pentru AI).
    w.cur = w.nearestPlayer(e.pos);
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.stateT += dt;
    if (e.hooked) { e.telegraph = null; e.vulnerable = false; continue; }
    // Împingerea din lovituri, amortizată.
    e.pos.x += e.knock.x * dt; e.pos.y += e.knock.y * dt;
    const damp = Math.exp(-10 * dt);
    e.knock.x *= damp; e.knock.y *= damp;
    e.vel.x = 0; e.vel.y = 0;
    if (e.kind === 'dummy') { e.knock.x = 0; e.knock.y = 0; continue; }
    if (e.kind === 'boss') { updateBoss(w, e, dt); continue; }
    if (e.variant) { if (e.state === 'hooked') setState(e, 'chase'); }
    else if (e.state === 'hooked') setState(e, 'chase'); // eliberat fără amețire (siguranță)
    // Amețit („Cârlig despicat”): fără atac, fără mișcare, vulnerabil.
    if (e.stun > 0) {
      e.stun -= dt;
      e.telegraph = null;
      e.vulnerable = true;
      e.state = 'stunned';
      if (e.stun <= 0) { e.vulnerable = false; setState(e, e.kind === 'grunt' ? 'chase' : 'reposition'); e.ai.cd = 0.6; }
      continue;
    }
    if (!w.hero.alive) continue;
    if (e.variant) updateVariant(w, e, dt);
    else if (e.kind === 'grunt') updateGrunt(w, e, dt);
    else if (e.kind === 'riveter') updateRiveter(w, e, dt);
  }
}

function moveToward(e: Enemy, dir: Vec, speed: number, dt: number) {
  speed *= enemySpeedMul(e);
  e.vel = scale(dir, speed);
  e.pos.x += dir.x * speed * dt;
  e.pos.y += dir.y * speed * dt;
}

function updateGrunt(w: World, e: Enemy, dt: number) {
  const C = EN.grunt;
  const h = w.hero;
  const d = dist(e.pos, h.pos);
  const toHero = dirTo(e.pos, h.pos);
  e.ai.cd = Math.max(0, (e.ai.cd ?? 0) - dt);
  switch (e.state) {
    case 'chase': {
      e.facing = toHero;
      e.vulnerable = false;
      // Departe: abatere laterală (înconjoară); aproape: drept spre erou.
      const sw = d > C.swerveUntil ? C.swerve * e.ai.side * Math.min(1, (d - C.swerveUntil) / 200) : 0;
      const dir = rot(toHero, sw);
      if (d > C.windupRange * 0.8) moveToward(e, dir, C.speed * e.ai.speedMul, dt);
      if (d <= C.windupRange && e.ai.cd <= 0) {
        // Cel mult C.maxWindups Zgură atacă simultan; restul așteaptă (nu toți odată).
        const busy = w.enemies.filter(o => o.alive && o.kind === 'grunt' && o.state === 'windup').length;
        if (busy < C.maxWindups) {
          setState(e, 'windup');
          const center = add(e.pos, scale(toHero, C.circleReach));
          e.ai.cx = center.x; e.ai.cy = center.y;
          e.telegraph = { kind: 'circle', center, radius: C.circleRadius, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(center), kind: 'circle', enemyId: e.id });
        } else e.ai.cd = 0.35;
      }
      break;
    }
    case 'windup': {
      e.facing = norm(sub({ x: e.ai.cx, y: e.ai.cy }, e.pos));
      if (e.telegraph && e.telegraph.kind === 'circle') e.telegraph.progress = Math.min(1, e.stateT / C.windup);
      if (e.stateT >= C.windup) {
        const c = { x: e.ai.cx, y: e.ai.cy };
        if (dist(h.pos, c) < C.circleRadius + h.radius * 0.6) damageHero(w, C.damage, 'enemy', e.pos);
        e.telegraph = null;
        setState(e, 'recover');
        e.vulnerable = true;
      }
      break;
    }
    case 'recover': {
      if (e.stateT >= C.recover) {
        e.vulnerable = false;
        e.ai.cd = C.cooldown;
        setState(e, 'chase');
      }
      break;
    }
    default: setState(e, 'chase');
  }
}

function updateRiveter(w: World, e: Enemy, dt: number) {
  const C = EN.riveter;
  const h = w.hero;
  const d = dist(e.pos, h.pos);
  const toHero = dirTo(e.pos, h.pos);
  e.ai.cd = Math.max(0, (e.ai.cd ?? 0) - dt);
  switch (e.state) {
    case 'reposition': {
      e.facing = toHero;
      e.vulnerable = false;
      if (d < C.minDist) moveToward(e, scale(toHero, -1), C.speed, dt);
      else if (d > C.maxDist) moveToward(e, toHero, C.speed, dt);
      else moveToward(e, rot(toHero, (Math.PI / 2) * e.ai.strafe), C.speed * 0.45, dt);
      if (e.ai.cd <= 0 && d <= C.maxDist + 60 && d >= C.minDist - 60) {
        setState(e, 'aim');
        e.telegraph = {
          kind: 'line', from: copy(e.pos), dir: toHero, length: C.lineLength, width: C.lineWidth, progress: 0, locked: false,
        };
        w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'line', enemyId: e.id });
      }
      break;
    }
    case 'aim': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'line') { setState(e, 'reposition'); break; }
      tg.from = copy(e.pos);
      tg.progress = Math.min(1, e.stateT / C.aim);
      if (!tg.locked && e.stateT >= C.aim - C.lockBefore) tg.locked = true;
      if (!tg.locked) { tg.dir = toHero; }
      e.facing = tg.dir;
      if (e.stateT >= C.aim) {
        w.projectiles.push({
          id: w.id(), pos: add(e.pos, scale(tg.dir, e.radius + 4)), vel: scale(tg.dir, C.rivetSpeed),
          radius: C.rivetRadius, damage: C.rivetDamage, life: C.rivetLife,
        });
        w.emit({ type: 'rivetFire', pos: copy(e.pos), dir: copy(tg.dir) });
        setState(e, 'recover');
        e.vulnerable = true;
        e.telegraph = null;
      }
      break;
    }
    case 'recover': {
      if (e.stateT >= C.recover) {
        e.vulnerable = false;
        e.ai.cd = C.cooldown;
        e.ai.strafe = -e.ai.strafe;
        setState(e, 'reposition');
      }
      break;
    }
    default: setState(e, 'reposition');
  }
  void len;
}
