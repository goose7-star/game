// Serializarea World → snapshot compact (server) și WorldView (client) cu interpolare. (Nexus)
//
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// PENTRU RANDARE / HUD (Iris): pe client nu mai există World, ci un WorldView cu ACEEAȘI formă de citire.
// Serializarea e GENERICĂ (copiere structurată + rotunjirea numerelor): orice câmp nou adăugat în sim pe
// Player / Hero / Spear / Enemy / Projectile / Hazard / Pickup sau pe World (ex. geom, dungeon) ajunge automat
// pe client, cu același nume. Rămân doar pe server: rng, director (în afară de director.dungeon, expus ca
// view.dungeon dacă World nu are deja `dungeon`), cur, events, nextId, lastInput, enemy.ai/knock/emberCd,
// spear.hitIds/trailAcc/remaining/returnDist (au valori implicite pe client). Lista e în SKIP de mai jos.
//
//   view.players: ViewPlayer[]   — TOȚI jucătorii (desenează toți eroii de aici). ViewPlayer = Player-ul din sim
//        (id, slot — 0 = gazda/primul → culoarea de accent, name, connected — false = deconectat, eroul stă pe loc
//        până la 30 s, choosingMod, mod, runes, choosingRune, mode, botStatus, loadout, stats, hero, spear …)
//        + isLocal (true = jucătorul acestui browser).
//   view.hero / view.spear / view.mod / view.choosingMod — ale jucătorului LOCAL (getter-e, ca în World)
//   view.local                   — ViewPlayer-ul local (sau undefined înainte de „welcome”)
//   view.enemies, view.projectiles, view.pickups — obiecte STABILE per id (aceeași referință între cadre)
//   view.hazards                 — listă nouă la fiecare snapshot
//   view.phase, view.over, view.time, view.stats (echipa), view.geom, view.dungeon, alte câmpuri World → view[nume]
//   view.enemyById(id), view.player(pid)
//   view.drainEvents()           — evenimentele World, eliberate sincron cu starea interpolată; fiecare are `pid?`
//                                  (cine a lovit / cine a fost rănit). Filtrează după pid efectele personale
//                                  (ex. vigneta roșie doar dacă e.type==='heroHurt' && e.pid === view.pid).
//   view.pid, view.code, view.gen (crește la restart → GameScene apelează renderer.reset)
//
// Interpolare: starea afișată e cu ~100 ms (rețea) / ~33 ms (local) în urma serverului. Se interpolează liniar
// vectorii pos/prev/facing/aim/center/from/origin (fără salturi > 200 u) și câmpurile numerice r/meleeSwing/time;
// restul (viață, stări, faze, cooldown-uri) vine din snapshot-ul mai vechi.
// Fără predicție locală: eroul propriu e afișat tot cu întârzierea de interpolare (doar ținta cursorului e
// suprascrisă local, ca reticulul să nu întârzie).
//
// Formatul de pe fir: fiecare obiect devine [idSchemă, v1, v2, …], unde schema (lista cheilor) e trimisă în `sc`
// într-un mesaj separat {t:'sc'} prima dată când apare (pe transport cu pierderi: de 3 ori + periodic).
// Array-urile reale: [-1, …elemente]. Booleenii din obiecte: 1/0 cu cheia marcată „?” în schemă.
// Câmpurile World vin ca obiect {cheie: valoare} și doar când se schimbă (clientul le păstrează pe celelalte).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
import type { Enemy, GameEvent, Hazard, Hero, ModId, Phase, Pickup, Projectile, RunStats, Spear, Vec } from '../sim/types';
import type { Player, World } from '../sim/world';
import type { RoomGeom } from '../sim/geom';
import { CFG } from '../sim/config';
import { TICK_HZ, type WireSnapshot } from './protocol';

/** Chei care rămân pe server, pe tip de obiect (după cheia-părinte). */
const SKIP: Record<string, Set<string>> = {
  world: new Set(['players', 'cur', 'enemies', 'projectiles', 'hazards', 'pickups', 'events', 'rng', 'director', 'nextId', 'hitstop']),
  player: new Set(['lastInput']),
  enemy: new Set(['ai', 'knock', 'emberCd']),
  spear: new Set(['hitIds', 'trailAcc', 'remaining', 'returnDist']),
};

/** Câmpurile vectoriale interpolate și câmpurile numerice interpolate. */
const LERP_VEC = new Set(['pos', 'prev', 'facing', 'aim', 'center', 'from', 'origin']);
const LERP_NUM = new Set(['r', 'meleeSwing', 'time']);
const TELEPORT = 200;

/** Rotunjire: |n| < 2 → 2 zecimale (direcții, timere scurte), < 50 → 1 zecimală, altfel întreg (poziții, viteze). */
const roundN = (n: number) => {
  if (Number.isInteger(n)) return n;
  const a = Math.abs(n);
  return a < 2 ? Math.round(n * 100) / 100 : a < 50 ? Math.round(n * 10) / 10 : Math.round(n);
};

// ───────────────────────────────────────────── server ─────────────────────────────────────────────

/** Encoder per partidă: ține tabelul de scheme (liste de chei) stabil pe toată durata partidei. */
export class SnapshotEncoder {
  private schemaIds = new Map<string, number>();
  schemas: string[][] = [];
  /** Schemele folosite în ultimul encode. */
  used = new Set<number>();

  private schema(keys: string[]): number {
    const sig = keys.join('|');
    let id = this.schemaIds.get(sig);
    if (id === undefined) { id = this.schemas.length; this.schemas.push(keys); this.schemaIds.set(sig, id); }
    this.used.add(id);
    return id;
  }

  /** Codifică generic o valoare (obiecte → [schemă, …valori], array-uri → [-1, …]). */
  enc(x: unknown, kind = ''): unknown {
    if (typeof x === 'number') return Number.isFinite(x) ? roundN(x) : 0;
    if (x === null || typeof x === 'string' || typeof x === 'boolean') return x;
    if (Array.isArray(x)) return [-1, ...x.map(v => this.enc(v))];
    if (x instanceof Set) return [-1, ...[...x].map(v => this.enc(v))];
    if (x instanceof Map) return this.enc(Object.fromEntries(x));
    if (typeof x === 'object') {
      const skip = SKIP[kind];
      const keys: string[] = [], vals: unknown[] = [];
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
        if (v === undefined || typeof v === 'function' || (skip && skip.has(k))) continue;
        // Booleenii devin 1/0, cu cheia marcată „?” în schemă.
        if (typeof v === 'boolean') { keys.push('?' + k); vals.push(v ? 1 : 0); continue; }
        keys.push(k);
        vals.push(this.enc(v, k === 'spear' ? 'spear' : ''));
      }
      return [this.schema(keys), ...vals];
    }
    return null;
  }

  /** Starea World (fără evenimente) ca snapshot. */
  encodeWorld(w: World, k: number, gen: number): WireSnapshot {
    this.used = new Set();
    const wf: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(w)) if (!SKIP.world.has(key) && v !== undefined && typeof v !== 'function') wf[key] = v;
    const dir = (w as unknown as { director?: { dungeon?: unknown } }).director;
    if (!('dungeon' in wf) && dir && dir.dungeon !== undefined) wf.dungeon = dir.dungeon;
    // Câmpurile World: obiect simplu cheie → valoare codificată (serverul omite câmpurile neschimbate).
    const wo: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(wf)) wo[key] = this.enc(v);
    return {
      t: 's', k, g: gen,
      w: wo,
      p: w.players.map(p => this.enc(p, 'player')),
      e: w.enemies.map(e => this.enc(e, 'enemy')),
      pr: w.projectiles.map(q => this.enc(q)),
      hz: w.hazards.map(z => this.enc(z)),
      pk: w.pickups.map(q => this.enc(q)),
    };
  }

  encodeEvent(e: GameEvent, n: number): unknown {
    return this.enc({ ...e, n });
  }

  /** Tabelul de scheme pentru id-urile date. */
  table(ids: Iterable<number>): Record<number, string[]> {
    const o: Record<number, string[]> = {};
    for (const id of ids) o[id] = this.schemas[id];
    return o;
  }
}

/** Mărimea JSON a unui mesaj (octeți UTF-8). */
export function jsonBytes(x: unknown): number {
  const s = JSON.stringify(x);
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += c > 2047 ? 2 : 1; }
  return n;
}

/** Schemele folosite într-o valoare codificată (pentru evenimente). */
export function schemasIn(x: unknown, out: Set<number>) {
  if (!Array.isArray(x) || !x.length) return;
  if (x[0] !== -1 && typeof x[0] === 'number') out.add(x[0]);
  for (let i = 1; i < x.length; i++) schemasIn(x[i], out);
}

// ───────────────────────────────────────────── client ─────────────────────────────────────────────

export type ViewPlayer = Omit<Player, 'lastInput'> & { isLocal: boolean };

/** Ce citesc randarea și HUD-ul. Implementat de WorldView (client) și, structural, de World. */
export interface WorldLike {
  players: (ViewPlayer | Player)[];
  hero: Hero; spear: Spear; mod: ModId; choosingMod: boolean;
  enemies: Enemy[]; projectiles: Projectile[]; hazards: Hazard[]; pickups: Pickup[];
  phase: Phase; over: boolean; time: number; stats: RunStats; geom: RoomGeom;
  enemyById(id: number): Enemy | undefined;
}

type Obj = Record<string, unknown>;

class SchemaMissing extends Error {}

function decode(x: unknown, sc: Map<number, string[]>): unknown {
  if (!Array.isArray(x)) return x;
  if (x[0] === -1) return x.slice(1).map(v => decode(v, sc));
  const keys = sc.get(x[0] as number);
  if (!keys) throw new SchemaMissing();
  const o: Obj = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.charCodeAt(0) === 63 /* ? */) o[k.slice(1)] = !!x[i + 1];
    else o[k] = decode(x[i + 1], sc);
  }
  return o;
}

interface Decoded {
  k: number; g: number; st: number;
  world: Obj;
  players: Map<string, Obj>;
  enemies: Map<number, Obj>;
  projectiles: Map<number, Obj>;
  pickups: Map<number, Obj>;
  hazards: Obj[];
}

const isVec = (v: unknown): v is Vec => !!v && typeof v === 'object' && typeof (v as Vec).x === 'number' && typeof (v as Vec).y === 'number' && Object.keys(v as object).length === 2;
const isPlain = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Scrie în `dst` valorile din `a`, interpolate spre `b`, păstrând referințele obiectelor imbricate existente
 * (ex. hero, spear, pos rămân aceleași obiecte). Cheile dispărute din `a` sunt șterse.
 */
function lerpInto(dst: Obj, a: Obj, b: Obj | undefined, t: number) {
  const canLerp = !!b && t > 0;
  for (const k of Object.keys(dst)) if (!(k in a)) delete dst[k];
  for (const [k, va] of Object.entries(a)) {
    const vb = b ? b[k] : undefined;
    if (isPlain(va)) {
      let d = dst[k];
      if (!isPlain(d)) { d = {}; dst[k] = d; }
      if (canLerp && LERP_VEC.has(k) && isVec(va) && isVec(vb)) {
        // Salturi mari (teleport, cameră nouă) nu se interpolează.
        const far = Math.abs(vb.x - va.x) + Math.abs(vb.y - va.y) > TELEPORT;
        (d as Obj).x = far ? va.x : lerp(va.x, vb.x, t); (d as Obj).y = far ? va.y : lerp(va.y, vb.y, t);
      } else {
        lerpInto(d as Obj, va, isPlain(vb) ? vb : undefined, canLerp ? t : 0);
      }
    } else if (canLerp && typeof va === 'number' && typeof vb === 'number' && LERP_NUM.has(k)) {
      dst[k] = lerp(va, vb, t);
    } else {
      dst[k] = va;
    }
  }
}

function blankHero(): Hero {
  const z = () => ({ x: 0, y: 0 });
  return {
    pos: { x: CFG.arena.heroSpawn.x, y: CFG.arena.heroSpawn.y }, vel: z(), facing: { x: -0.7, y: -0.7 }, aim: z(), radius: CFG.hero.radius,
    hp: CFG.hero.maxHp, maxHp: CFG.hero.maxHp, alive: true, dashT: 0, dashCd: 0, dashDir: z(), invuln: 0, meleeCd: 0,
    meleeSwing: 0, meleeDir: { x: -1, y: 0 }, hurtFlash: 0, speedMul: 1,
  };
}
function blankSpear(): Spear {
  return { state: 'held', pos: { x: 0, y: 0 }, prev: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, remaining: 0, surface: 'floor', hitIds: [], hookedId: null, trailAcc: 0, stateT: 0, returnDist: 0 };
}
/** Completează câmpurile care nu vin pe fir. */
function fillPlayer(p: Obj) {
  const s = p.spear as Obj | undefined;
  if (s) { s.hitIds ??= []; s.trailAcc ??= 0; s.remaining ??= 0; s.returnDist ??= 0; }
}
function fillEnemy(e: Obj) { e.ai ??= {}; e.knock ??= { x: 0, y: 0 }; e.emberCd ??= 0; }

export class WorldView implements WorldLike {
  [key: string]: unknown;
  pid: string | null = null;
  /** Id-ul jucătorului local, citit de HUD, randare și sunet (altfel ar cădea pe players[0] = gazda). */
  get localPid(): string | undefined { return this.pid ?? undefined; }
  code = '';
  players: ViewPlayer[] = [];
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  hazards: Hazard[] = [];
  pickups: Pickup[] = [];
  phase: Phase = 'tutorial';
  time = 0;
  stats: RunStats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
  geom!: RoomGeom;
  gen = -1;
  /** Tick-ul serverului afișat acum (snapshot-ul A) și ultimul primit. */
  tick = 0;
  latestTick = 0;
  ready = false;
  /** Țintă locală a cursorului (suprascrie hero.aim al jucătorului local la afișare). */
  localAim: Vec | null = null;
  /** Generația s-a schimbat de la ultima citire (restart) — GameScene resetează randarea. */
  genChanged = false;

  private sc = new Map<number, string[]>();
  /** Câmpurile World primite (serverul trimite doar ce s-a schimbat). */
  private worldState: Obj = {};
  private buf: Decoded[] = [];
  private rt = NaN;
  private lastEventN = 0;
  private pendingEvents: { k: number; e: GameEvent }[] = [];
  private outEvents: GameEvent[] = [];
  private objs = { p: new Map<string, Obj>(), e: new Map<number, Obj>(), pr: new Map<number, Obj>(), pk: new Map<number, Obj>() };
  private spare = { hero: blankHero(), spear: blankSpear(), mod: 'none' as ModId };

  /** delay = întârzierea de interpolare (s). */
  constructor(public delay = 0.1) {}

  get local(): ViewPlayer | undefined { return this.players.find(p => p.isLocal); }
  get hero(): Hero { return (this.local ?? this.players[0] ?? this.spare).hero; }
  get spear(): Spear { return (this.local ?? this.players[0] ?? this.spare).spear; }
  get mod(): ModId { return (this.local ?? this.spare).mod; }
  get choosingMod(): boolean { return this.local?.choosingMod ?? false; }
  get over() { return this.phase === 'victory' || this.phase === 'defeat'; }
  enemyById(id: number) { return this.objs.e.get(id) as Enemy | undefined; }
  player(id: string) { return this.objs.p.get(id) as ViewPlayer | undefined; }

  /** Primește scheme (mesajul „sc”). */
  addSchemas(sc: Record<string, unknown>) {
    for (const [id, keys] of Object.entries(sc ?? {})) if (Array.isArray(keys)) this.sc.set(Number(id), keys.map(String));
  }

  /** Primește un snapshot de pe fir. Returnează false dacă a fost ignorat. */
  push(s: WireSnapshot): boolean {
    if (s.sc) this.addSchemas(s.sc as Record<string, unknown>);
    const k = s.k, g = s.g;
    if (g !== this.gen) {
      if (g < this.gen && this.buf.length) return false; // snapshot întârziat din generația veche
    } else if (this.buf.length && k <= this.buf[this.buf.length - 1].k) {
      return false; // duplicat sau în afara ordinii
    }
    let d: Decoded, events: GameEvent[];
    try {
      const byId = <K>(arr: unknown, key: (o: Obj) => K) => new Map(((arr as unknown[]) ?? []).map(x => { const o = decode(x, this.sc) as Obj; return [key(o), o] as [K, Obj]; }));
      d = {
        k, g, st: k / TICK_HZ,
        world: {},
        players: byId(s.p, o => String(o.id)),
        enemies: byId(s.e, o => o.id as number),
        projectiles: byId(s.pr, o => o.id as number),
        pickups: byId(s.pk, o => o.id as number),
        hazards: ((s.hz as unknown[]) ?? []).map(x => decode(x, this.sc) as Obj),
      };
      events = ((s.ev as unknown[]) ?? []).map(x => decode(x, this.sc) as GameEvent);
      const wo: Obj = {};
      for (const [key, v] of Object.entries((s.w as Obj) ?? {})) wo[key] = decode(v, this.sc);
      d.world = wo;
    } catch (err) {
      if (err instanceof SchemaMissing) return false; // schema vine într-un snapshot următor
      throw err;
    }
    if (g !== this.gen) {
      // Partidă nouă (restart): golim tot.
      this.gen = g; this.genChanged = true;
      this.buf = []; this.pendingEvents = []; this.rt = NaN;
      for (const m of Object.values(this.objs)) m.clear();
      this.worldState = {};
    }
    this.worldState = { ...this.worldState, ...d.world };
    d.world = this.worldState;
    for (const e of events) {
      const n = (e as { n?: number }).n;
      if (typeof n !== 'number' || n <= this.lastEventN) continue;
      this.lastEventN = n;
      this.pendingEvents.push({ k, e });
    }
    this.buf.push(d);
    if (this.buf.length > 30) this.buf.shift();
    this.latestTick = k;
    if (!this.ready) { this.ready = true; this.apply(d, d, 0); }
    return true;
  }

  /** Avansează ceasul de afișare și recalculează starea interpolată. */
  update(dt: number) {
    if (!this.buf.length) return;
    const latest = this.buf[this.buf.length - 1];
    const target = latest.st - this.delay;
    if (!Number.isFinite(this.rt) || Math.abs(this.rt - target) > 0.3) this.rt = target;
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
    while (this.buf.length > 2 && this.buf[1].st <= this.rt) this.buf.shift();
  }

  drainEvents(): GameEvent[] {
    const e = this.outEvents;
    this.outEvents = [];
    return e;
  }

  private sync<K>(map: Map<K, Obj>, A: Map<K, Obj>, B: Map<K, Obj>, t: number, fill?: (o: Obj) => void): Obj[] {
    const out: Obj[] = [];
    for (const [id, a] of A) {
      let o = map.get(id);
      if (!o) { o = {}; map.set(id, o); }
      lerpInto(o, a, B.get(id), t);
      fill?.(o);
      out.push(o);
    }
    for (const id of [...map.keys()]) if (!A.has(id)) map.delete(id);
    return out;
  }

  private apply(A: Decoded, B: Decoded, t: number) {
    this.tick = A.k;
    // Câmpurile World (phase, time, stats, geom, dungeon, … orice câmp nou) → direct pe view.
    const wv: Obj = {};
    lerpInto(wv, A.world, B.world, t);
    for (const [k, v] of Object.entries(wv)) {
      if (k in WorldView.prototype) continue; // nu suprascriem getter-e / metode
      (this as Obj)[k] = v;
    }

    const players = this.sync(this.objs.p, A.players, B.players, t, fillPlayer) as unknown as ViewPlayer[];
    for (const p of players) {
      p.isLocal = p.id === this.pid;
      if (p.isLocal && this.localAim) { p.hero.aim.x = this.localAim.x; p.hero.aim.y = this.localAim.y; }
    }
    players.sort((x, y) => x.slot - y.slot);
    this.players = players;
    this.enemies = this.sync(this.objs.e, A.enemies, B.enemies, t, fillEnemy) as unknown as Enemy[];
    this.projectiles = this.sync(this.objs.pr, A.projectiles, B.projectiles, t) as unknown as Projectile[];
    this.pickups = this.sync(this.objs.pk, A.pickups, B.pickups, t) as unknown as Pickup[];
    // Pericolele n-au id: se interpolează după index dacă au același tip.
    this.hazards = A.hazards.map((z, i) => {
      const o: Obj = {};
      const zb = B.hazards[i];
      lerpInto(o, z, zb && zb.kind === z.kind ? zb : undefined, t);
      return o as unknown as Hazard;
    });
  }
}
