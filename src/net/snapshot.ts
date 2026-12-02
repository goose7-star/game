// Serializarea World → snapshot compact (server) și WorldView (client) cu interpolare. (Nexus)
//
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// PENTRU RANDARE / HUD (Iris): pe client nu mai există World, ci un WorldView cu ACEEAȘI formă de citire:
//
//   view.players: ViewPlayer[]   — TOȚI eroii din partidă (desenează-i pe toți de aici), fiecare cu:
//        id, slot (0 = gazda/primul → culoarea de accent), name, connected (false = deconectat, eroul stă pe loc
//        până la 30 s), choosingMod, mod, isLocal (true = jucătorul acestui browser), hero: Hero, spear: Spear, stats
//   view.hero / view.spear / view.mod / view.choosingMod  — ale jucătorului LOCAL (getter-e; la fel ca în World)
//   view.local                   — ViewPlayer-ul local (sau undefined înainte de „welcome”)
//   view.enemies: Enemy[]        — obiecte STABILE per id (aceeași referință de la un cadru la altul)
//   view.projectiles, view.hazards, view.pickups
//   view.phase, view.over, view.time, view.stats (statisticile echipei), view.enemyById(id)
//   view.drainEvents()           — evenimentele World, eliberate sincron cu starea interpolată; fiecare are `pid?`
//                                  (cine a produs lovitura / cine a fost rănit). Filtrează după pid pentru efecte
//                                  personale (ex. `heroHurt` doar pentru eroul lui e.pid; vignetă roșie doar dacă
//                                  e.pid === view.pid).
//   view.pid, view.code, view.gen (crește la restart → apelează renderer.reset)
//
// Câmpuri care NU vin pe fir (au valori implicite pe client): hero.comboT, meleeBuf, dashBuf, spear.remaining,
// trailAcc, returnDist, hitIds (gol), enemy.knock, emberCd, ai ({}). Randarea actuală nu le citește.
// Interpolare: starea afișată e cu ~100 ms (rețea) / ~33 ms (local) în urma serverului; pozițiile se interpolează
// liniar între două snapshot-uri, restul câmpurilor (viață, stări, faze) vin din snapshot-ul mai vechi.
// Nu există predicție locală: și eroul propriu e afișat cu întârzierea de interpolare (doar ținta cursorului
// e suprascrisă local, ca reticulul să nu întârzie).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
import type {
  Enemy, EnemyKind, GameEvent, Hazard, Hero, ModId, Phase, Pickup, Projectile, RunStats, Spear, SpearState, SpearSurface, Telegraph, Vec,
} from '../sim/types';
import type { World } from '../sim/world';
import { CFG } from '../sim/config';
import { TICK_HZ, type WireSnapshot } from './protocol';

const PHASES: Phase[] = ['tutorial', 'wave1', 'wave2', 'reward', 'wave3', 'bossIntro', 'boss', 'victory', 'defeat'];
const MODS: ModId[] = ['none', 'split_hook', 'ember_chain'];
const KINDS: EnemyKind[] = ['dummy', 'grunt', 'riveter', 'boss'];
const SSTATES: SpearState[] = ['held', 'flying', 'embedded', 'returning'];
const SURF: SpearSurface[] = ['floor', 'wall', 'bell'];
const TG = ['line', 'rect', 'circle', 'ring'] as const;

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const ix = <T>(arr: readonly T[], v: T) => Math.max(0, arr.indexOf(v));

/** Rotunjește recursiv numerele dintr-un obiect (pentru evenimente). */
function roundDeep(x: unknown): unknown {
  if (typeof x === 'number') return r1(x);
  if (Array.isArray(x)) return x.map(roundDeep);
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) o[k] = roundDeep(v);
    return o;
  }
  return x;
}

export type WireEvent = GameEvent & { n: number };
export function encodeEvent(e: GameEvent, n: number): WireEvent {
  return { ...(roundDeep(e) as GameEvent), n };
}

function encTelegraph(t: Telegraph | null): unknown {
  if (!t) return 0;
  switch (t.kind) {
    case 'line': return [0, r1(t.from.x), r1(t.from.y), r2(t.dir.x), r2(t.dir.y), r1(t.length), r1(t.width), r2(t.progress), t.locked ? 1 : 0];
    case 'rect': return [1, r1(t.origin.x), r1(t.origin.y), r2(t.dir.x), r2(t.dir.y), r1(t.length), r1(t.width), r2(t.progress)];
    case 'circle': return [2, r1(t.center.x), r1(t.center.y), r1(t.radius), r2(t.progress)];
    case 'ring': return [3, r1(t.center.x), r1(t.center.y), r1(t.radius), r2(t.progress)];
  }
}

function decTelegraph(a: unknown): Telegraph | null {
  if (!Array.isArray(a)) return null;
  const k = TG[a[0]] ?? 'circle';
  if (k === 'line') return { kind: 'line', from: { x: a[1], y: a[2] }, dir: { x: a[3], y: a[4] }, length: a[5], width: a[6], progress: a[7], locked: !!a[8] };
  if (k === 'rect') return { kind: 'rect', origin: { x: a[1], y: a[2] }, dir: { x: a[3], y: a[4] }, length: a[5], width: a[6], progress: a[7] };
  return { kind: k, center: { x: a[1], y: a[2] }, radius: a[3], progress: a[4] };
}

const encStats = (s: RunStats) => [r1(s.time), s.kills, s.returnHits, Math.round(s.damageTaken)];
const decStats = (a: number[] = [0, 0, 0, 0]): RunStats => ({ time: a[0], kills: a[1], returnHits: a[2], damageTaken: a[3] });

/** Starea (fără evenimente) a unui World ca snapshot compact. Evenimentele le adaugă serverul (`ev`). */
export function encodeWorld(w: World, k: number, gen: number): WireSnapshot {
  const p = w.players.map(pl => {
    const h = pl.hero, s = pl.spear;
    return [
      pl.id, pl.slot, pl.name, (pl.connected ? 1 : 0) | (pl.choosingMod ? 2 : 0) | (h.alive ? 4 : 0), ix(MODS, pl.mod),
      r1(h.pos.x), r1(h.pos.y), r1(h.vel.x), r1(h.vel.y), r2(h.facing.x), r2(h.facing.y), Math.round(h.aim.x), Math.round(h.aim.y),
      r1(h.hp), h.maxHp, r2(h.dashT), r2(h.dashCd), r2(h.invuln), r2(h.meleeSwing), r2(h.meleeDir.x), r2(h.meleeDir.y),
      r2(h.hurtFlash), r2(h.speedMul), h.combo ?? 0,
      ix(SSTATES, s.state), r1(s.pos.x), r1(s.pos.y), r1(s.prev.x), r1(s.prev.y), r2(s.dir.x), r2(s.dir.y), ix(SURF, s.surface),
      s.hookedId ?? -1, r2(s.stateT),
      encStats(pl.stats), r2(h.meleeCd), r2(h.dashDir.x), r2(h.dashDir.y),
    ];
  });
  const e = w.enemies.map(en => [
    en.id, ix(KINDS, en.kind), r1(en.pos.x), r1(en.pos.y), r1(en.vel.x), r1(en.vel.y), r2(en.facing.x), r2(en.facing.y), en.radius,
    r1(en.hp), en.maxHp,
    (en.alive ? 1 : 0) | (en.light ? 2 : 0) | (en.vulnerable ? 4 : 0) | (en.hooked ? 8 : 0) | (en.returnOnly ? 16 : 0),
    en.state, r2(en.stateT), r2(en.stun), r2(en.hitFlash), encTelegraph(en.telegraph),
  ]);
  const pr = w.projectiles.map(q => [q.id, r1(q.pos.x), r1(q.pos.y), r1(q.vel.x), r1(q.vel.y), q.radius, q.damage, r2(q.life)]);
  const hz = w.hazards.map(z => z.kind === 'ember'
    ? [0, r1(z.pos.x), r1(z.pos.y), r1(z.radius), r2(z.life), r2(z.maxLife), z.owner ?? '']
    : [1, r1(z.center.x), r1(z.center.y), r1(z.r), r1(z.thickness), r1(z.maxR), r1(z.speed), z.damage]);
  const pk = w.pickups.map(q => [q.id, q.kind === 'relic' ? 1 : 0, r1(q.pos.x), r1(q.pos.y), r2(q.t)]);
  return { t: 's', k, g: gen, ph: ix(PHASES, w.phase), tm: r2(w.time), st: encStats(w.stats), p, e, pr, hz, pk };
}

// ───────────────────────────────────────────── client ─────────────────────────────────────────────

export interface ViewPlayer {
  id: string;
  slot: number;
  name: string;
  connected: boolean;
  choosingMod: boolean;
  mod: ModId;
  isLocal: boolean;
  hero: Hero;
  spear: Spear;
  stats: RunStats;
}

/** Ce citesc randarea și HUD-ul. Implementat de WorldView (client) și compatibil cu World. */
export interface WorldLike {
  players: ViewPlayer[] | World['players'];
  hero: Hero; spear: Spear; mod: ModId; choosingMod: boolean;
  enemies: Enemy[]; projectiles: Projectile[]; hazards: Hazard[]; pickups: Pickup[];
  phase: Phase; over: boolean; time: number; stats: RunStats;
  enemyById(id: number): Enemy | undefined;
}

type Arr = any[]; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Decoded {
  k: number; g: number; st: number;
  raw: WireSnapshot;
  players: Map<string, Arr>;
  enemies: Map<number, Arr>;
  projectiles: Map<number, Arr>;
  events: WireEvent[];
}

function blankHero(): Hero {
  const z = () => ({ x: 0, y: 0 });
  return {
    pos: { x: CFG.arena.heroSpawn.x, y: CFG.arena.heroSpawn.y }, vel: z(), facing: { x: -0.7, y: -0.7 }, aim: z(), radius: CFG.hero.radius,
    hp: CFG.hero.maxHp, maxHp: CFG.hero.maxHp, alive: true, dashT: 0, dashCd: 0, dashDir: z(), invuln: 0, meleeCd: 0,
    meleeSwing: 0, meleeDir: { x: -1, y: 0 }, hurtFlash: 0, speedMul: 1, combo: 0, comboT: 0, meleeBuf: 0, dashBuf: 0,
  };
}
function blankSpear(): Spear {
  return {
    state: 'held', pos: { x: 0, y: 0 }, prev: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, remaining: 0, surface: 'floor', hitIds: [],
    hookedId: null, trailAcc: 0, stateT: 0, returnDist: 0,
  };
}
function blankEnemy(id: number): Enemy {
  return {
    id, kind: 'grunt', pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, facing: { x: 1, y: 0 }, radius: 20, hp: 1, maxHp: 1, alive: true,
    light: false, state: '', stateT: 0, telegraph: null, vulnerable: false, stun: 0, hitFlash: 0, knock: { x: 0, y: 0 },
    hooked: false, emberCd: 0, returnOnly: false, ai: {},
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const setV = (v: Vec, x: number, y: number) => { v.x = x; v.y = y; };

export class WorldView implements WorldLike {
  pid: string | null = null;
  code = '';
  players: ViewPlayer[] = [];
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  hazards: Hazard[] = [];
  pickups: Pickup[] = [];
  phase: Phase = 'tutorial';
  time = 0;
  stats: RunStats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
  gen = -1;
  /** Tick-ul serverului afișat acum (snapshot-ul A). */
  tick = 0;
  /** Ultimul tick primit. */
  latestTick = 0;
  ready = false;
  /** Țintă locală a cursorului (suprascrie hero.aim al jucătorului local la afișare). */
  localAim: Vec | null = null;
  /** Generația s-a schimbat de la ultima citire (restart) — GameScene resetează randarea. */
  genChanged = false;

  private buf: Decoded[] = [];
  private rt = NaN;
  private lastEventN = 0;
  private pendingEvents: { k: number; e: WireEvent }[] = [];
  private outEvents: GameEvent[] = [];
  private enemyObjs = new Map<number, Enemy>();
  private projObjs = new Map<number, Projectile>();
  private playerObjs = new Map<string, ViewPlayer>();
  private spare: ViewPlayer = { id: '', slot: 0, name: '', connected: true, choosingMod: false, mod: 'none', isLocal: true, hero: blankHero(), spear: blankSpear(), stats: decStats() };

  /** delay = întârzierea de interpolare (s). */
  constructor(public delay = 0.1) {}

  get local(): ViewPlayer | undefined { return this.players.find(p => p.isLocal); }
  get hero(): Hero { return (this.local ?? this.players[0] ?? this.spare).hero; }
  get spear(): Spear { return (this.local ?? this.players[0] ?? this.spare).spear; }
  get mod(): ModId { return (this.local ?? this.spare).mod; }
  get choosingMod(): boolean { return this.local?.choosingMod ?? false; }
  get over() { return this.phase === 'victory' || this.phase === 'defeat'; }
  enemyById(id: number) { return this.enemyObjs.get(id); }
  player(id: string) { return this.playerObjs.get(id); }

  /** Primește un snapshot de pe fir. */
  push(s: WireSnapshot) {
    const k = s.k, g = s.g;
    if (g !== this.gen) {
      // Partidă nouă (restart): golim tot.
      if (g < this.gen && this.buf.length) return; // snapshot întârziat din generația veche
      this.gen = g; this.genChanged = true;
      this.buf = []; this.pendingEvents = []; this.rt = NaN;
      this.enemyObjs.clear(); this.projObjs.clear();
    } else if (this.buf.length && k <= this.buf[this.buf.length - 1].k) {
      return; // duplicat sau în afara ordinii
    }
    const d: Decoded = {
      k, g, st: k / TICK_HZ, raw: s,
      players: new Map(((s.p as Arr) ?? []).map(a => [String(a[0]), a])),
      enemies: new Map(((s.e as Arr) ?? []).map(a => [a[0] as number, a])),
      projectiles: new Map(((s.pr as Arr) ?? []).map(a => [a[0] as number, a])),
      events: [],
    };
    for (const e of ((s.ev as WireEvent[]) ?? [])) {
      if (typeof e?.n !== 'number' || e.n <= this.lastEventN) continue;
      this.lastEventN = e.n;
      this.pendingEvents.push({ k, e });
    }
    this.buf.push(d);
    if (this.buf.length > 30) this.buf.shift();
    this.latestTick = k;
    if (!this.ready) { this.ready = true; this.apply(d, d, 0); }
  }

  /** Avansează ceasul de afișare și recalculează starea interpolată. */
  update(dt: number) {
    if (!this.buf.length) return;
    const latest = this.buf[this.buf.length - 1];
    const target = latest.st - this.delay;
    if (!Number.isFinite(this.rt) || Math.abs(this.rt - target) > 0.6) this.rt = target;
    else {
      this.rt += dt;
      this.rt += (target - this.rt) * Math.min(1, dt * 3);
    }
    if (this.rt > latest.st) this.rt = latest.st;
    let a = this.buf[0], b = this.buf[0];
    for (let i = 0; i < this.buf.length; i++) {
      if (this.buf[i].st <= this.rt) { a = this.buf[i]; b = this.buf[i + 1] ?? a; }
    }
    const alpha = b === a ? 0 : Math.max(0, Math.min(1, (this.rt - a.st) / (b.st - a.st)));
    this.apply(a, b, alpha);
    // Evenimentele se eliberează când starea afișată ajunge la tick-ul lor.
    while (this.pendingEvents.length && this.pendingEvents[0].k <= a.k) this.outEvents.push(this.pendingEvents.shift()!.e);
    // Snapshot-urile vechi nu mai trebuie.
    while (this.buf.length > 2 && this.buf[1].st <= this.rt) this.buf.shift();
  }

  drainEvents(): GameEvent[] {
    const e = this.outEvents;
    this.outEvents = [];
    return e;
  }

  private apply(A: Decoded, B: Decoded, t: number) {
    const s = A.raw as Record<string, Arr | number>;
    this.tick = A.k;
    this.phase = PHASES[s.ph as number] ?? 'tutorial';
    this.time = lerp(s.tm as number, (B.raw as Record<string, number>).tm, t);
    this.stats = decStats(s.st as number[]);

    // Jucători
    const players: ViewPlayer[] = [];
    for (const [id, a] of A.players) {
      let vp = this.playerObjs.get(id);
      if (!vp) { vp = { id, slot: 0, name: '', connected: true, choosingMod: false, mod: 'none', isLocal: false, hero: blankHero(), spear: blankSpear(), stats: decStats() }; this.playerObjs.set(id, vp); }
      const b = B.players.get(id) ?? a;
      const L = (i: number) => lerp(a[i], b[i], t);
      vp.slot = a[1]; vp.name = a[2]; vp.connected = !!(a[3] & 1); vp.choosingMod = !!(a[3] & 2); vp.mod = MODS[a[4]] ?? 'none';
      vp.isLocal = id === this.pid;
      const h = vp.hero;
      h.alive = !!(a[3] & 4);
      setV(h.pos, L(5), L(6)); setV(h.vel, a[7], a[8]); setV(h.facing, L(9), L(10)); setV(h.aim, L(11), L(12));
      if (vp.isLocal && this.localAim) setV(h.aim, this.localAim.x, this.localAim.y);
      h.hp = a[13]; h.maxHp = a[14]; h.dashT = a[15]; h.dashCd = a[16]; h.invuln = a[17]; h.meleeSwing = L(18);
      setV(h.meleeDir, a[19], a[20]); h.hurtFlash = a[21]; h.speedMul = a[22]; h.combo = a[23];
      h.meleeCd = a[35] ?? 0; setV(h.dashDir, a[36] ?? 0, a[37] ?? 0);
      const sp = vp.spear;
      sp.state = SSTATES[a[24]] ?? 'held';
      const sameState = b[24] === a[24];
      setV(sp.pos, sameState ? L(25) : a[25], sameState ? L(26) : a[26]);
      setV(sp.prev, sameState ? L(27) : a[27], sameState ? L(28) : a[28]);
      setV(sp.dir, a[29], a[30]); sp.surface = SURF[a[31]] ?? 'floor';
      sp.hookedId = a[32] >= 0 ? a[32] : null; sp.stateT = a[33];
      vp.stats = decStats(a[34]);
      players.push(vp);
    }
    for (const id of [...this.playerObjs.keys()]) if (!A.players.has(id)) this.playerObjs.delete(id);
    players.sort((x, y) => x.slot - y.slot);
    this.players = players;

    // Inamici (obiecte stabile per id)
    const enemies: Enemy[] = [];
    for (const [id, a] of A.enemies) {
      let en = this.enemyObjs.get(id);
      if (!en) { en = blankEnemy(id); this.enemyObjs.set(id, en); }
      const b = B.enemies.get(id) ?? a;
      const L = (i: number) => lerp(a[i], b[i], t);
      en.kind = KINDS[a[1]] ?? 'grunt';
      setV(en.pos, L(2), L(3)); setV(en.vel, a[4], a[5]); setV(en.facing, L(6), L(7)); en.radius = a[8];
      en.hp = a[9]; en.maxHp = a[10];
      en.alive = !!(a[11] & 1); en.light = !!(a[11] & 2); en.vulnerable = !!(a[11] & 4); en.hooked = !!(a[11] & 8); en.returnOnly = !!(a[11] & 16);
      en.state = a[12]; en.stateT = a[13]; en.stun = a[14]; en.hitFlash = a[15]; en.telegraph = decTelegraph(a[16]);
      enemies.push(en);
    }
    for (const id of [...this.enemyObjs.keys()]) if (!A.enemies.has(id)) this.enemyObjs.delete(id);
    this.enemies = enemies;

    // Proiectile
    const prs: Projectile[] = [];
    for (const [id, a] of A.projectiles) {
      let q = this.projObjs.get(id);
      if (!q) { q = { id, pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, radius: 8, damage: 0, life: 0 }; this.projObjs.set(id, q); }
      const b = B.projectiles.get(id) ?? a;
      setV(q.pos, lerp(a[1], b[1], t), lerp(a[2], b[2], t)); setV(q.vel, a[3], a[4]); q.radius = a[5]; q.damage = a[6]; q.life = a[7];
      prs.push(q);
    }
    for (const id of [...this.projObjs.keys()]) if (!A.projectiles.has(id)) this.projObjs.delete(id);
    this.projectiles = prs;

    // Pericole (fără id: undele se interpolează după index)
    const hzA = (s.hz as Arr) ?? [], hzB = ((B.raw as Record<string, Arr>).hz) ?? [];
    this.hazards = hzA.map((z: Arr, i: number): Hazard => {
      if (z[0] === 0) return { kind: 'ember', pos: { x: z[1], y: z[2] }, radius: z[3], life: z[4], maxLife: z[5], owner: z[6] || undefined };
      const zb = hzB[i] && hzB[i][0] === 1 ? hzB[i] : z;
      return { kind: 'wave', center: { x: z[1], y: z[2] }, r: lerp(z[3], zb[3], t), thickness: z[4], maxR: z[5], speed: z[6], damage: z[7], hitHero: false };
    });
    this.pickups = ((s.pk as Arr) ?? []).map((q: Arr): Pickup => ({ id: q[0], kind: q[1] === 1 ? 'relic' : 'heal', pos: { x: q[2], y: q[3] }, t: q[4] }));
  }
}

/** Mărimea JSON a unui mesaj (octeți UTF-8 aproximativi). */
export function jsonBytes(x: unknown): number {
  const s = JSON.stringify(x);
  let n = s.length;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) n += s.charCodeAt(i) > 2047 ? 2 : 1;
  return n;
}
