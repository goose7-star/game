// Starea completă a unei partide + bucla de simulare (deținut de Atlas).
import { CFG } from './config';
import { makeRng, v, copy, len, dist, norm, sub, scale, add } from './math';
import type {
  DamageSource, Enemy, EnemyKind, GameEvent, Hazard, Hero, InputState, ModId, Phase, Pickup, Projectile, RunStats, Spear, Vec,
} from './types';
import { updateHero } from './hero';
import { updateSpear } from './spear';
import { updateHazards } from './mods';
import { updateEnemies, makeEnemy } from './enemies';
import { updateDirector, initDirector, debugSkipTo, type DirectorState } from './director';

export class World {
  hero: Hero;
  spear: Spear;
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  hazards: Hazard[] = [];
  pickups: Pickup[] = [];
  events: GameEvent[] = [];
  phase: Phase = 'tutorial';
  mod: ModId = 'none';
  /** Obiectul de modificare a fost ridicat și jocul așteaptă alegerea (simularea e înghețată). */
  choosingMod = false;
  /** Îngheț scurt la impact („hitstop”). */
  hitstop = 0;
  time = 0;
  stats: RunStats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
  rng: () => number;
  director: DirectorState;
  private nextId = 1;

  constructor(seed = 1234, opts: { mod?: ModId } = {}) {
    this.rng = makeRng(seed);
    const s = CFG.arena.heroSpawn;
    this.hero = {
      pos: v(s.x, s.y), vel: v(), facing: norm(v(-1, -1)), aim: v(0, 0), radius: CFG.hero.radius,
      hp: CFG.hero.maxHp, maxHp: CFG.hero.maxHp, alive: true,
      dashT: 0, dashCd: 0, dashDir: v(), invuln: 0, meleeCd: 0, meleeSwing: 0, meleeDir: v(-1, 0),
      hurtFlash: 0, speedMul: 1,
    };
    this.spear = {
      state: 'held', pos: copy(this.hero.pos), prev: copy(this.hero.pos), dir: v(1, 0), remaining: 0,
      surface: 'floor', hitIds: [], hookedId: null, trailAcc: 0, stateT: 0, returnDist: 0,
    };
    if (opts.mod) this.mod = opts.mod;
    this.director = initDirector(this);
  }

  id() { return this.nextId++; }

  emit(e: GameEvent) { this.events.push(e); }

  /** Golește evenimentele (le consumă randarea/sunetul). */
  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  get over() { return this.phase === 'victory' || this.phase === 'defeat'; }

  spawnEnemy(kind: EnemyKind, pos: Vec): Enemy {
    const e = makeEnemy(this, kind, pos);
    this.enemies.push(e);
    this.emit({ type: 'spawn', pos: copy(pos), kind, enemyId: e.id });
    return e;
  }

  enemyById(id: number) { return this.enemies.find(e => e.id === id); }

  /** Doar pentru testare: sare direct la o fază a partidei. */
  debugSkipTo(phase: string) { debugSkipTo(this, phase); }

  chooseMod(mod: ModId) {
    if (!this.choosingMod) return;
    this.mod = mod;
    this.choosingMod = false;
    this.emit({ type: 'modChosen', mod });
  }

  step(dt: number, input: InputState) {
    dt = Math.min(dt, 1 / 30);
    if (this.choosingMod || this.over) {
      // Simularea e oprită, dar consumăm input-ul pe front ca să nu „explodeze” la reluare.
      return;
    }
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return;
    }
    this.time += dt;
    this.stats.time = this.time;

    updateHero(this, input, dt);
    updateSpear(this, input, dt);
    updateEnemies(this, dt);
    updateProjectiles(this, dt);
    updateHazards(this, dt);
    updatePickups(this, dt);
    resolveCollisions(this);
    updateDirector(this, dt);

    this.enemies = this.enemies.filter(e => e.alive);
    if (!this.hero.alive && this.phase !== 'defeat') {
      this.phase = 'defeat';
      this.emit({ type: 'phase', phase: 'defeat' });
    }
  }
}

/** Ține un punct în arenă și în afara clopotului. Returnează true dacă a fost corectat de perete. */
export function confine(p: Vec, r: number): boolean {
  let hit = false;
  const R = CFG.arena.radius - r;
  const d = len(p);
  if (d > R) {
    p.x *= R / d; p.y *= R / d;
    hit = true;
  }
  const B = CFG.arena.bellRadius + r;
  const db = len(p);
  if (db < B) {
    const n = db > 1e-3 ? scale(p, 1 / db) : v(1, 0);
    p.x = n.x * B; p.y = n.y * B;
  }
  return hit;
}

function updateProjectiles(w: World, dt: number) {
  const h = w.hero;
  for (const p of w.projectiles) {
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    p.life -= dt;
    if (len(p.pos) > CFG.arena.radius || len(p.pos) < CFG.arena.bellRadius) p.life = 0;
    if (p.life > 0 && h.alive && dist(p.pos, h.pos) < p.radius + h.radius) {
      if (damageHero(w, p.damage, 'rivet', p.pos)) p.life = 0;
      else if (h.invuln > 0) { /* trece prin erou în timpul eschivei */ }
    }
  }
  w.projectiles = w.projectiles.filter(p => p.life > 0);
}

function updatePickups(w: World, dt: number) {
  const h = w.hero;
  for (const p of w.pickups) {
    p.t += dt;
    const d = dist(p.pos, h.pos);
    if (p.kind === 'heal' && d < 120 && p.t > 0.4) {
      // Ușor magnetism ca să fie satisfăcător.
      const pull = norm(sub(h.pos, p.pos));
      p.pos = add(p.pos, scale(pull, Math.min(d, 380 * dt)));
    }
    if (d < h.radius + 18 && p.t > 0.3) {
      if (p.kind === 'heal') {
        h.hp = Math.min(h.maxHp, h.hp + 18);
      } else if (p.kind === 'relic') {
        w.choosingMod = true;
      }
      p.t = -999;
      w.emit({ type: 'pickup', pos: copy(p.pos), kind: p.kind });
    }
  }
  w.pickups = w.pickups.filter(p => p.t > -1);
}

function resolveCollisions(w: World) {
  const live = w.enemies.filter(e => e.alive && !e.hooked);
  // Separare între inamici.
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
      const d = Math.hypot(dx, dy), min = a.radius + b.radius;
      if (d < min && d > 1e-3) {
        const push = (min - d) / 2;
        const wa = a.kind === 'boss' ? 0.1 : 1, wb = b.kind === 'boss' ? 0.1 : 1;
        a.pos.x -= (dx / d) * push * wa; a.pos.y -= (dy / d) * push * wa;
        b.pos.x += (dx / d) * push * wb; b.pos.y += (dy / d) * push * wb;
      }
    }
  }
  // Eroul nu trece prin inamici (în afara eschivei).
  const h = w.hero;
  if (h.dashT <= 0) {
    for (const e of live) {
      if (e.kind === 'dummy') continue;
      const d = dist(h.pos, e.pos), min = h.radius + e.radius;
      if (d < min && d > 1e-3) {
        const n = scale(sub(h.pos, e.pos), 1 / d);
        const push = min - d;
        const share = e.kind === 'boss' ? 1 : 0.6;
        h.pos.x += n.x * push * share; h.pos.y += n.y * push * share;
        e.pos.x -= n.x * push * (1 - share); e.pos.y -= n.y * push * (1 - share);
      }
    }
  }
  for (const e of w.enemies) if (!e.hooked) confine(e.pos, e.radius);
  confine(h.pos, h.radius);
}

/** Aplică daune unui inamic. Toate sursele trec pe aici ca regulile să fie unitare. */
export function damageEnemy(w: World, e: Enemy, amount: number, source: DamageSource, knockDir?: Vec, knock = 0) {
  if (!e.alive) return;
  if (e.returnOnly && source !== 'return') {
    w.emit({ type: 'immune', pos: copy(e.pos), enemyId: e.id });
    return;
  }
  let dmg = amount;
  const heavy = e.vulnerable || source === 'return';
  if (e.vulnerable) dmg *= 1.5;
  dmg = Math.round(dmg);
  e.hp -= dmg;
  e.hitFlash = 0.12;
  if (knockDir && knock > 0) {
    const k = e.kind === 'boss' ? knock * 0.12 : knock;
    e.knock.x += knockDir.x * k; e.knock.y += knockDir.y * k;
  }
  if (source === 'return') w.stats.returnHits++;
  const killed = e.hp <= 0;
  w.emit({ type: 'hit', pos: copy(e.pos), amount: dmg, source, enemyId: e.id, heavy, killed });
  if (source !== 'ember') w.hitstop = Math.max(w.hitstop, heavy ? CFG.hitstop.heavy : CFG.hitstop.light);
  if (killed) {
    e.alive = false;
    e.hp = 0;
    if (e.kind !== 'dummy') w.stats.kills++;
    w.emit({ type: 'kill', pos: copy(e.pos), kind: e.kind, enemyId: e.id });
    if (w.spear.hookedId === e.id) w.spear.hookedId = null;
    // Recompensă mică: globuri de viață din Zgură, uneori.
    if ((e.kind === 'grunt' && w.rng() < 0.22) || (e.kind === 'riveter' && w.rng() < 0.45)) {
      w.pickups.push({ id: w.id(), kind: 'heal', pos: copy(e.pos), t: 0 });
      w.emit({ type: 'drop', pos: copy(e.pos), kind: 'heal' });
    }
  }
}

/** Aplică daune eroului. Returnează true dacă lovitura a intrat (nu era invulnerabil). */
export function damageHero(w: World, amount: number, source: DamageSource, from: Vec): boolean {
  const h = w.hero;
  if (!h.alive || h.invuln > 0) return false;
  h.hp -= amount;
  h.invuln = CFG.hero.hurtInvuln;
  h.hurtFlash = 0.25;
  w.stats.damageTaken += amount;
  const kb = norm(sub(h.pos, from));
  h.vel.x += kb.x * 260; h.vel.y += kb.y * 260;
  w.emit({ type: 'heroHurt', pos: copy(h.pos), amount, source });
  if (h.hp <= 0) {
    h.hp = 0;
    h.alive = false;
  }
  return true;
}
