// Variante de inamici pentru Cripta Ecourilor și ramificația Turnătoriei (Nyx):
//  • Ecou (echo) / Ecou mic (clone): umbre care se despart și lovesc din flanc (grunt de bază).
//  • Clopotarul spectral (bellringer): leagă aliații din jur (rază ~150). Aliații legați primesc reducere mare de daune
//    din față (față de e.facing). Îl poți TRAGE din formație cu Cârligul (legăturile se rup când iese din rază) sau ataca din flanc.
//  • Elita (elite): inamic mare cu aură de căldură, lovitură în cerc și încărcare — doar în ramificația „Elită”.
// Orice atac are telegraph (e.telegraph) și o fereastră de contraatac (e.vulnerable). `Enemy.ai` rămâne pe server:
// varianta și legăturile sunt oglindite pe câmpurile Enemy.variant / guardId / guardRadius / aura (ajung la client).
import { add, copy, dirTo, dist, dot, norm, perp, scale, sub } from '../math';
import { confineGeom } from '../geom';
import type { Enemy, EnemyVariant, Vec } from '../types';
import { damageHero, type World } from '../world';
import { scaleOf } from './scale';
import type { Scaling } from './types';

export const CR = {
  echo: {
    hp: 24, radius: 15, speed: 142, windup: 0.55, lungeSpeed: 650, lungeTime: 0.2, reach: 130, lineLen: 150, lineWidth: 44,
    damage: 12, recover: 1.0, cooldown: 1.3, splitRange: 300, splitTime: 0.75, cloneHp: 12, cloneLife: 9, flank: 135, maxAlive: 9, maxWindups: 2,
  },
  ringer: {
    hp: 150, radius: 22, speed: 70, guardRadius: 150, tollFirst: 6, tollEvery: 9, tollWindup: 0.95, recover: 1.5,
    /** Daune ramase (fracțiune) când lovitura vine din față: clopotarul însuși / aliatul legat. */
    front: 0.35, ally: 0.3, summonCap: 5, aggro: 210, turn: 1.8, slotR: 78,
  },
  elite: {
    hp: 260, radius: 26, speed: 108, aura: 85, auraDmg: 5, auraTick: 0.9,
    slamWindup: 0.85, slamRadius: 88, slamReach: 62, slamDamage: 20, slamRange: 105,
    chargeWindup: 0.8, chargeTrack: 0.5, chargeSpeed: 720, chargeTime: 0.4, chargeLen: 310, chargeWidth: 58, chargeDamage: 18,
    recover: 1.6, cooldown: 0.9,
  },
} as const;

type Said = Record<string, boolean>;
function sayOnce(w: World, key: string, text: string, duration = 5) {
  const rt = w.director.rt as { said?: Said };
  const s = (rt.said ??= {});
  if (s[key]) return;
  s[key] = true;
  w.emit({ type: 'message', text, duration });
}

function moveTo(e: Enemy, dir: Vec, speed: number, dt: number) {
  const m = (e as unknown as { slowT?: number }).slowT && (e as unknown as { slowT: number }).slowT > 0 ? 0.5 : 1;
  e.pos.x += dir.x * speed * m * dt; e.pos.y += dir.y * speed * m * dt;
  e.vel = scale(dir, speed * m);
}

function setSt(e: Enemy, s: string) { e.state = s; e.stateT = 0; }

/** Rotește e.facing spre `to` cu cel mult `maxAng` radiani. */
function turnToward(e: Enemy, to: Vec, maxAng: number) {
  const a = Math.atan2(e.facing.y, e.facing.x), b = Math.atan2(to.y, to.x);
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const s = Math.max(-maxAng, Math.min(maxAng, d));
  e.facing = { x: Math.cos(a + s), y: Math.sin(a + s) };
}

// ───────────────────────── apariție ─────────────────────────

/** Configurează un inamic nou-creat (grunt sau riveter) ca variantă. Nu scalează viața (vezi spawnVariant). */
export function applyVariant(e: Enemy, v: EnemyVariant) {
  e.variant = v;
  if (v === 'echo' || v === 'clone') {
    const C = CR.echo;
    e.radius = C.radius; e.hp = e.maxHp = v === 'echo' ? C.hp : C.cloneHp; e.light = true;
    e.ai.echo = 1; e.ai.cd = 0.7 + (e.id % 4) * 0.2; e.ai.speedMul = 0.92 + (e.id % 5) * 0.03;
    if (v === 'clone') { e.ai.clone = 1; e.ai.split = 1; e.ai.life = C.cloneLife; }
  } else if (v === 'bellringer') {
    const C = CR.ringer;
    e.kind = 'riveter';
    e.radius = C.radius; e.hp = e.maxHp = C.hp; e.light = true;
    e.ai.bellringer = 1; e.ai.bound = 0; e.ai.cd = C.tollFirst; e.ai.guardRadius = C.guardRadius;
    e.guardRadius = C.guardRadius;
    e.state = 'hold';
  } else if (v === 'elite') {
    const C = CR.elite;
    e.radius = C.radius; e.hp = e.maxHp = C.hp; e.light = false;
    e.ai.elite = 1; e.ai.aura = C.aura; e.ai.cd = 1.2; e.ai.atk = 0;
    e.aura = C.aura;
  }
}

export function spawnVariant(w: World, v: 'echo' | 'clone' | 'bellringer' | 'elite', pos: Vec, sc?: Scaling): Enemy {
  const e = w.spawnEnemy(v === 'bellringer' ? 'riveter' : 'grunt', pos);
  applyVariant(e, v);
  const m = scaleOf(w, sc).hpMul;
  if (m !== 1) { e.maxHp = Math.round(e.maxHp * m); e.hp = e.maxHp; }
  return e;
}

// ───────────────────────── legături ale clopotarului ─────────────────────────

/** Recalculează legăturile: aliații (nu boss/manechin/clopotar) din raza unui clopotar viu sunt legați de el. Apelat o dată pe pas. */
export function updateGuards(w: World) {
  let any = false;
  for (const r of w.enemies) if (r.alive && r.variant === 'bellringer') { any = true; r.ai.bound = 0; }
  const ringers = any ? w.enemies.filter(r => r.alive && r.variant === 'bellringer') : [];
  for (const a of w.enemies) {
    if (!a.alive || a.kind === 'boss' || a.kind === 'dummy' || a.variant === 'bellringer') continue;
    if (a.guardId !== undefined) {
      const r = ringers.find(x => x.id === a.guardId);
      if (!r || dist(a.pos, r.pos) > (r.guardRadius ?? CR.ringer.guardRadius) + 6) {
        w.emit({ type: 'guardBreak', pos: copy(a.pos), enemyId: a.id });
        delete a.guardId; delete a.ai.guardId;
      } else { r.ai.bound++; continue; }
    }
    let best: Enemy | null = null, bd = Infinity;
    for (const r of ringers) {
      const d = dist(a.pos, r.pos);
      if (d <= (r.guardRadius ?? CR.ringer.guardRadius) && d < bd) { bd = d; best = r; }
    }
    if (best) { a.guardId = best.id; a.ai.guardId = best.id; best.ai.bound++; }
  }
}

/** Unde e „atacatorul” față de inamic, pentru testul scutului: sulița (aruncare/retur) vine din direcția ei de mers, restul de la erou. */
function attackerPos(w: World, e: Enemy, source: string): Vec {
  if (source === 'return' || source === 'throw') {
    const d = w.cur.spear.dir;
    return { x: e.pos.x - d.x * 60, y: e.pos.y - d.y * 60 };
  }
  return w.cur.hero.pos;
}

/**
 * Reducerea de daune a scutului (apelată din damageEnemy). Un aliat legat și clopotarul (cât are aliați legați) primesc
 * doar o fracțiune din daunele venite din FAȚĂ (față de e.facing); din flanc / spate trec întregi.
 */
export function guardMitigate(w: World, e: Enemy, amount: number, source: string): number {
  let mul = 1;
  if (e.guardId !== undefined) {
    const r = w.enemyById(e.guardId);
    if (r && r.alive) mul = CR.ringer.ally;
  } else if (e.variant === 'bellringer' && (e.ai.bound ?? 0) > 0) mul = CR.ringer.front;
  if (mul === 1) return amount;
  const to = dirTo(e.pos, attackerPos(w, e, source));
  if (dot(e.facing, to) <= 0.15) return amount; // flanc / spate
  return Math.max(1, amount * mul);
}

// ───────────────────────── pasul variantelor ─────────────────────────

export function updateVariant(w: World, e: Enemy, dt: number) {
  if (e.variant === 'echo' || e.variant === 'clone') updateEcho(w, e, dt);
  else if (e.variant === 'bellringer') updateRinger(w, e, dt);
  else if (e.variant === 'elite') updateElite(w, e, dt);
}

const echoCount = (w: World) => w.enemies.filter(o => o.alive && o.ai.echo === 1).length;

function updateEcho(w: World, e: Enemy, dt: number) {
  const C = CR.echo, h = w.hero;
  const d = dist(e.pos, h.pos);
  const toHero = dirTo(e.pos, h.pos);
  e.ai.cd = Math.max(0, (e.ai.cd ?? 0) - dt);
  if (e.hp < (e.ai.lastHp ?? e.maxHp)) e.ai.aggro = 3;
  e.ai.lastHp = e.hp;
  e.ai.aggro = Math.max(0, (e.ai.aggro ?? 0) - dt);
  if (e.ai.clone) {
    e.ai.life -= dt;
    if (e.ai.life <= 0 && e.state !== 'lunge') { e.alive = false; return; }
  }
  switch (e.state) {
    case 'chase': {
      e.facing = toHero;
      e.vulnerable = false;
      // Formația: aliatul legat stă lângă clopotar până se apropie cineva (sau e lovit).
      const r = e.guardId !== undefined ? w.enemyById(e.guardId) : undefined;
      if (r && r.alive && e.ai.aggro <= 0) {
        const hd = Math.min(...w.players.filter(p => p.hero.alive).map(p => dist(p.hero.pos, r.pos)));
        if (hd > CR.ringer.aggro) {
          const ang = (e.id % 7) * (Math.PI * 2 / 7);
          const slot = { x: r.pos.x + Math.cos(ang) * CR.ringer.slotR, y: r.pos.y + Math.sin(ang) * CR.ringer.slotR };
          if (dist(e.pos, slot) > 8) moveTo(e, dirTo(e.pos, slot), C.speed * 0.7, dt);
          break;
        }
      }
      // Flancul: ocolește spre partea laterală a eroului, apoi lovește.
      const hf = norm(h.facing);
      const flank = add(h.pos, scale(perp(hf), e.ai.side * C.flank));
      const tgt = d > 210 ? flank : h.pos;
      const dir = dirTo(e.pos, tgt);
      if (d > C.reach * 0.75) moveTo(e, dir, C.speed * (e.ai.speedMul ?? 1), dt);
      if (!e.ai.split && e.variant === 'echo' && d < C.splitRange && e.ai.cd <= 0 && echoCount(w) < C.maxAlive) {
        setSt(e, 'split');
        const spot = add(h.pos, scale(perp(hf), -e.ai.side * 150));
        confineGeom(w.geom, spot, 22);
        e.ai.sx = spot.x; e.ai.sy = spot.y;
        e.telegraph = { kind: 'circle', center: spot, radius: 30, progress: 0 };
        w.emit({ type: 'telegraph', pos: copy(spot), kind: 'circle', enemyId: e.id });
        sayOnce(w, 'split', 'Ecoul se desparte: unul ține fața, celălalt apare în flancul tău. Mută-te pe lateral.', 5);
        break;
      }
      if (d <= C.reach && e.ai.cd <= 0) {
        const busy = w.enemies.filter(o => o.alive && o.ai.echo === 1 && o.state === 'windup').length;
        if (busy < C.maxWindups) {
          setSt(e, 'windup');
          e.ai.dx = toHero.x; e.ai.dy = toHero.y;
          e.telegraph = { kind: 'rect', origin: copy(e.pos), dir: toHero, length: C.lineLen, width: C.lineWidth, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'rect', enemyId: e.id });
        } else e.ai.cd = 0.3;
      }
      break;
    }
    case 'split': {
      e.vulnerable = false;
      e.facing = toHero;
      if (e.telegraph && e.telegraph.kind === 'circle') e.telegraph.progress = Math.min(1, e.stateT / C.splitTime);
      if (e.stateT >= C.splitTime) {
        const c = spawnVariant(w, 'clone', { x: e.ai.sx, y: e.ai.sy });
        c.ai.side = -e.ai.side; c.ai.cd = 0.35;
        e.ai.split = 1;
        e.telegraph = null;
        e.ai.cd = 0.4;
        setSt(e, 'chase');
      }
      break;
    }
    case 'windup': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'rect') { setSt(e, 'chase'); break; }
      tg.progress = Math.min(1, e.stateT / C.windup);
      tg.origin = copy(e.pos);
      if (e.stateT < C.windup * 0.6) { tg.dir = toHero; e.ai.dx = toHero.x; e.ai.dy = toHero.y; }
      e.facing = tg.dir;
      if (e.stateT >= C.windup) { setSt(e, 'lunge'); e.ai.hit = 0; }
      break;
    }
    case 'lunge': {
      e.telegraph = null;
      const dir = { x: e.ai.dx, y: e.ai.dy };
      moveTo(e, dir, C.lungeSpeed, dt);
      if (!e.ai.hit && d < e.radius + h.radius + 4) { e.ai.hit = 1; damageHero(w, C.damage, 'enemy', e.pos); }
      if (e.stateT >= C.lungeTime) { setSt(e, 'recover'); e.vulnerable = true; }
      break;
    }
    case 'recover': {
      e.vulnerable = true;
      if (e.stateT >= C.recover) { e.vulnerable = false; e.ai.cd = C.cooldown; setSt(e, 'chase'); }
      break;
    }
    default: setSt(e, 'chase');
  }
}

function updateRinger(w: World, e: Enemy, dt: number) {
  const C = CR.ringer, h = w.hero;
  const d = dist(e.pos, h.pos);
  const toHero = dirTo(e.pos, h.pos);
  e.guardRadius = C.guardRadius;
  e.ai.cd = Math.max(0, (e.ai.cd ?? 0) - dt);
  switch (e.state) {
    case 'hold': {
      e.vulnerable = false;
      turnToward(e, toHero, C.turn * dt);
      const bound = e.ai.bound ?? 0;
      // Se ține la distanță: se retrage încet de erou (mai repede când a rămas singur).
      if (d < 170) moveTo(e, scale(toHero, -1), bound > 0 ? C.speed * 0.6 : C.speed * 1.5, dt);
      const alive = echoCount(w);
      if (e.ai.cd <= 0) {
        if (alive >= C.summonCap) e.ai.cd = 1.5;
        else {
          setSt(e, 'toll');
          e.telegraph = { kind: 'ring', center: copy(e.pos), radius: C.guardRadius, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'ring', enemyId: e.id });
          sayOnce(w, 'toll', 'Clopotarul bate: cheamă un Ecou și întărește legăturile. Aliații legați primesc puțin din față — separă-i: trage-l afară cu Cârligul sau lovește din flanc.', 6);
        }
      }
      break;
    }
    case 'toll': {
      e.vulnerable = false;
      if (e.telegraph && e.telegraph.kind === 'ring') e.telegraph.progress = Math.min(1, e.stateT / C.tollWindup);
      if (e.stateT >= C.tollWindup) {
        const away = scale(toHero, -1);
        const spot = add(e.pos, scale(perp(away), (e.id % 2 ? 1 : -1) * 70));
        confineGeom(w.geom, spot, 22);
        spawnVariant(w, 'echo', spot);
        w.emit({ type: 'bellToll', pos: copy(e.pos), strong: false });
        e.telegraph = null;
        setSt(e, 'recover');
        e.vulnerable = true;
      }
      break;
    }
    case 'recover': {
      e.vulnerable = true;
      if (e.stateT >= C.recover) { e.vulnerable = false; e.ai.cd = C.tollEvery; setSt(e, 'hold'); }
      break;
    }
    default: setSt(e, 'hold');
  }
}

function auraTick(w: World, e: Enemy, dt: number) {
  const C = CR.elite;
  const saved = w.cur;
  for (const pl of w.players) {
    const h = pl.hero;
    if (!h.alive) continue;
    const k = 'au' + pl.slot;
    if (dist(h.pos, e.pos) > C.aura + h.radius) { e.ai[k] = C.auraTick * 0.5; continue; }
    e.ai[k] = (e.ai[k] ?? C.auraTick * 0.5) - dt;
    if (e.ai[k] <= 0) { e.ai[k] += C.auraTick; w.cur = pl; damageHero(w, C.auraDmg, 'enemy', e.pos); }
  }
  w.cur = saved;
}

function updateElite(w: World, e: Enemy, dt: number) {
  const C = CR.elite, h = w.hero;
  const d = dist(e.pos, h.pos);
  const toHero = dirTo(e.pos, h.pos);
  e.aura = C.aura;
  e.ai.cd = Math.max(0, (e.ai.cd ?? 0) - dt);
  auraTick(w, e, dt);
  switch (e.state) {
    case 'chase': {
      e.facing = toHero;
      e.vulnerable = false;
      if (d > C.slamRange * 0.8) moveTo(e, toHero, C.speed, dt);
      if (e.ai.cd <= 0) {
        // Alternează: lovitură în cerc de aproape, încărcare de la distanță.
        const wantCharge = e.ai.atk % 2 === 1 && d >= 150;
        if (d <= C.slamRange && !wantCharge) {
          setSt(e, 'slamWindup');
          const center = add(e.pos, scale(toHero, C.slamReach));
          e.ai.cx = center.x; e.ai.cy = center.y;
          e.telegraph = { kind: 'circle', center, radius: C.slamRadius, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(center), kind: 'circle', enemyId: e.id });
          sayOnce(w, 'elite_slam', 'Elita: cercul roșu cade după o clipă; aura îl arde pe cine stă lipit. Lovește-l când rămâne deschis.', 5);
        } else if (d >= 150 && d <= C.chargeLen + 30) {
          setSt(e, 'chargeWindup');
          e.ai.dx = toHero.x; e.ai.dy = toHero.y;
          e.telegraph = { kind: 'rect', origin: copy(e.pos), dir: toHero, length: C.chargeLen, width: C.chargeWidth, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'rect', enemyId: e.id });
          sayOnce(w, 'elite_charge', 'Elita se pregătește să se repeadă în linie dreaptă: ieși din bandă. După ea rămâne amețită.', 5);
        }
      }
      break;
    }
    case 'slamWindup': {
      e.facing = norm(sub({ x: e.ai.cx, y: e.ai.cy }, e.pos));
      if (e.telegraph && e.telegraph.kind === 'circle') e.telegraph.progress = Math.min(1, e.stateT / C.slamWindup);
      if (e.stateT >= C.slamWindup) {
        const c = { x: e.ai.cx, y: e.ai.cy };
        const saved = w.cur;
        for (const pl of w.players) {
          if (pl.hero.alive && dist(pl.hero.pos, c) < C.slamRadius + pl.hero.radius * 0.6) { w.cur = pl; damageHero(w, C.slamDamage, 'slam', e.pos); }
        }
        w.cur = saved;
        w.emit({ type: 'bossSlam', pos: c, dir: copy(e.facing) });
        e.telegraph = null; e.ai.atk++;
        setSt(e, 'recover'); e.vulnerable = true;
      }
      break;
    }
    case 'chargeWindup': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'rect') { setSt(e, 'chase'); break; }
      tg.progress = Math.min(1, e.stateT / C.chargeWindup);
      tg.origin = copy(e.pos);
      if (e.stateT < C.chargeTrack) { tg.dir = toHero; e.ai.dx = toHero.x; e.ai.dy = toHero.y; }
      e.facing = tg.dir;
      if (e.stateT >= C.chargeWindup) { setSt(e, 'charge'); e.ai.hit = 0; e.telegraph = null; }
      break;
    }
    case 'charge': {
      moveTo(e, { x: e.ai.dx, y: e.ai.dy }, C.chargeSpeed, dt);
      const saved = w.cur;
      for (const pl of w.players) {
        if (!e.ai['ch' + pl.slot] && pl.hero.alive && dist(pl.hero.pos, e.pos) < e.radius + pl.hero.radius + 4) {
          e.ai['ch' + pl.slot] = 1; w.cur = pl; damageHero(w, C.chargeDamage, 'enemy', e.pos);
        }
      }
      w.cur = saved;
      if (e.stateT >= C.chargeTime) {
        for (const pl of w.players) e.ai['ch' + pl.slot] = 0;
        e.ai.atk++;
        setSt(e, 'recover'); e.vulnerable = true;
      }
      break;
    }
    case 'recover': {
      e.vulnerable = true;
      e.telegraph = null;
      if (e.stateT >= C.recover) { e.vulnerable = false; e.ai.cd = C.cooldown; setSt(e, 'chase'); }
      break;
    }
    default: setSt(e, 'chase');
  }
}
