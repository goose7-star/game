import { EFFECT_NAMES } from './content/catalog';
// Directorul expediției (Nyx): rulează orice DungeonDef (vezi dungeon/foundry.ts) cameră cu cameră.
// Fiecare cameră: geometrie → obiectiv → poartă (toți eroii vii și conectați în zonă) → camera următoare.
// Camera finală are bossul; victoria = bossul învins. Starea pentru UI/bot: w.director.dungeon (vezi DungeonView).
import { CFG } from './config';
import { confineGeom } from './geom';
import { copy, dist, dot, sub } from './math';
import type { Enemy, Hazard, RuneId, Vec } from './types';
import type { World } from './world';
import { damageHero } from './world';
import { updateShards, applyBellCrack } from './boss';
import { DEFAULT_DUNGEON, DUNGEONS } from './dungeon/registry';
import type { BranchGate, DungeonDef, NavNode, RoomDef } from './dungeon/types';
import { scaleOf, scaledCount, spawnScaled, type ScaleInfo } from './dungeon/scale';
import { spawnVariant } from './dungeon/variants';
import { updateEchoes, updateHotSectors, updatePlates, plateStep } from './dungeon/hazards';
import { spawnCantor } from './boss_cantor';

/** Tuning ritm. */
export const DIR = {
  bellIntro: 2.5,
  tutorialHintAt: 28,
  /** Cât trebuie să stea toți eroii în zona porții înainte de trecere (s). */
  gateHold: 0.8,
  reviveTime: 2.0,
  reviveRadius: 80,
  reviveHp: 0.4,
  /** Binecuvântarea clopotului: multiplicator de daune magice când ambele rune sunt deja permanente. */
  altarBonus: 1.25,
  altarTouch: 30,
} as const;

export const RUNE_NAMES: Record<RuneId, string> = EFFECT_NAMES;
const ALL_RUNES: RuneId[] = ['chain_bolt', 'explosive_seal'];

interface QItem { t: number; kind: 'grunt' | 'riveter' | 'echo' | 'bellringer' | 'elite'; pos: Vec; wave: number }

export type Difficulty = 'normal' | 'veteran';
export type BranchKind = 'elite' | 'challenge';

/** Starea expusă UI-ului și botului (obiect stabil, actualizat pe loc la fiecare pas). */
export interface DungeonView {
  id: string;
  /** Identificatorul dungeonului ('foundry' | 'crypt') — la fel ca `id`, sub numele cerut de client/server. */
  dungeonId: string;
  difficulty: Difficulty;
  /** Mecanica specială a dungeonului (text pentru Poarta Expedițiilor / HUD). */
  special: string;
  /** Ramificația: ieșirea aleasă de grup (null până atunci) și dacă a fost încheiată. */
  branchChoice: BranchKind | null;
  branchDone: BranchKind | null;
  /** Veteran: modificarea activă și calea de evitare vizibilă (polilinie de puncte), dacă există acum un tipar cu cale de evitare. */
  veteran: null | { kind: 'hot_sector' | 'echo_extra'; avoidPath: Vec[] };
  /** Camera Conductoarelor: cine a folosit Furtuna (pid → true) și dacă Furtuna a fost descoperită. */
  storm: { discovered: boolean; used: Record<string, boolean>; fallbackLeft: number };
  /** Provocarea de poziționare: secunde rămase. */
  challenge: null | { left: number; total: number };
  name: string;
  roomIndex: number;
  roomCount: number;
  roomId: string;
  roomName: string;
  /** Textul scurt al obiectivului curent (română). */
  objective: string;
  progress: { cur: number; max: number };
  gateOpen: boolean;
  gatePos: Vec | null;
  gateZoneRadius: number;
  /** Câți eroi vii și conectați sunt în zona porții / câți trebuie să fie. HUD: inGate < needed → „Așteaptă colegul”. */
  inGate: number;
  needed: number;
  /** Progresul trecerii (0..1) cât toți sunt în zonă. */
  gateHold: number;
  /** Id-urile eroilor care încă nu sunt în zona porții. */
  waiting: string[];
  exits: { pos: Vec; radius: number; open: boolean; kind?: BranchKind; label?: string }[];
  /** Graful de navigare al camerei și traseul recomandat (puncte de trecut, în ordine) pentru auto-dungeon. */
  nav: NavNode[];
  route: Vec[];
  /** Ridicarea colegilor: pid-ul căzut → progres 0..1 (apare doar cât e în curs). */
  revive: Record<string, number>;
  /** Altarul Runelor (doar în camera altarului). */
  altar: null | { pos: Vec; target: Vec; offers: Record<string, RuneId[]>; chosen: Record<string, boolean>; hit: Record<string, boolean> };
  scale: ScaleInfo;
  /** Bossul: viața 0..1 și faza a doua / clopotul crăpat. */
  boss: null | { hpFrac: number; phase2: boolean; cracked: boolean };
}

interface Rt {
  def: RoomDef;
  t: number;
  fixedIds: number[];
  groupsStarted: boolean;
  groupsT0: number;
  fixedClearT: number;
  totalGroup: number;
  stage: 'fight' | 'sweep' | 'relic' | 'open';
  open: boolean;
  gateHold: number;
  jets: { hz: Extract<Hazard, { kind: 'firejet' }>; offset: number }[];
  jetsOff: boolean;
  targetId: number | null;
  chosen: Record<string, boolean>;
  hit: Record<string, boolean>;
  offers: Record<string, RuneId[]>;
  bossId: number | null;
  hinted: boolean;
  relicT: number;
  evRef: unknown;
  said: Record<string, boolean>;
  /** Camera Conductoarelor. */
  discovered: boolean;
  stormUsed: Record<string, boolean>;
  discoveredT: number;
  demoT: number;
  /** Provocarea de plăci: secunde de la început, pași deja loviți. */
  plateT: number;
  plateHit: Record<string, number>;
  /** Ultima poziție a unui inamic de elită (pentru branchDone). */
  lastElite: Vec;
  gateIdx: number;
}

export interface DirectorState {
  def: DungeonDef;
  /** Camerele rulate acum (def.rooms + camera de ramificație inserată după alegere). */
  rooms: RoomDef[];
  difficulty: Difficulty;
  vet: boolean;
  /** Multiplicatori Veteran (viață / daune ale inamicilor). */
  vetHp: number;
  vetDmg: number;
  /** Ramificația e activă în această expediție (serverul o trimite după prima victorie). */
  branch: boolean;
  branchChoice: BranchKind | null;
  branchDone: BranchKind | null;
  t: number;
  /** Timpul de la intrarea în camera curentă (s). */
  phaseT: number;
  queue: QItem[];
  relicDropped: boolean;
  relicTaken: boolean;
  bossId: number | null;
  /** (compat) nefolosit de simulare. */
  clearT: number;
  roomIndex: number;
  dungeon: DungeonView;
  placed: string[];
  revive: Record<string, number>;
  /** Teren de joc fără întâlniri (doar pentru teste: debugSkipTo('arena')). */
  sandbox: boolean;
  rt: Rt;
}

function msg(w: World, text: string, duration = 4) { w.emit({ type: 'message', text, duration }); }

const SLOT_OFF: Vec[] = [{ x: 0, y: 0 }, { x: 0, y: -70 }, { x: 0, y: 70 }, { x: -60, y: 0 }];

function placeHero(w: World, p: World['players'][number], room: RoomDef) {
  const off = SLOT_OFF[p.slot] ?? SLOT_OFF[p.slot % SLOT_OFF.length];
  const pos = { x: room.entry.x + off.x, y: room.entry.y + off.y };
  confineGeom(w.geom, pos, p.hero.radius + 2);
  const h = p.hero;
  h.pos = pos; h.vel = { x: 0, y: 0 }; h.dashT = 0; h.speedMul = 1;
  p.spear = {
    state: 'held', pos: copy(pos), prev: copy(pos), dir: { x: 1, y: 0 }, remaining: 0, surface: 'floor', hitIds: [],
    hookedId: null, trailAcc: 0, stateT: 0, returnDist: 0,
  };
}

function newRt(room: RoomDef): Rt {
  return {
    def: room, t: 0, fixedIds: [], groupsStarted: false, groupsT0: 0, fixedClearT: 0, totalGroup: 0, stage: 'fight', open: false,
    gateHold: 0, jets: [], jetsOff: false, targetId: null, chosen: {}, hit: {}, offers: {}, bossId: null, hinted: false, relicT: 0, evRef: null,
    said: {}, discovered: false, stormUsed: {}, discoveredT: 0, demoT: 0, plateT: 0, plateHit: {}, lastElite: { x: 0, y: 0 }, gateIdx: -1,
  };
}

function blankView(def: DungeonDef, difficulty: Difficulty = 'normal'): DungeonView {
  return {
    id: def.id, dungeonId: def.id, difficulty, special: def.info.special, branchChoice: null, branchDone: null, veteran: null,
    storm: { discovered: false, used: {}, fallbackLeft: 0 }, challenge: null, name: def.name, roomIndex: 0, roomCount: def.rooms.length, roomId: '', roomName: '', objective: '',
    progress: { cur: 0, max: 0 }, gateOpen: false, gatePos: null, gateZoneRadius: 0, inGate: 0, needed: 0, gateHold: 0,
    waiting: [], exits: [], nav: [], route: [], revive: {}, altar: null,
    scale: { players: 1, enemyMul: 1, hpMul: 1, bossHpMul: 1 }, boss: null,
  };
}

export function initDirector(w: World): DirectorState {
  const def = DUNGEONS[DEFAULT_DUNGEON];
  const d = {
    def, rooms: [...def.rooms], difficulty: 'normal', vet: false, vetHp: 1, vetDmg: 1, branch: false, branchChoice: null, branchDone: null,
    t: 0, phaseT: 0, queue: [], relicDropped: false, relicTaken: false, bossId: null, clearT: 0, roomIndex: 0,
    dungeon: blankView(def), placed: [], revive: {}, sandbox: false, rt: newRt(def.rooms[0]),
  } as DirectorState;
  enterRoom(w, d, 0, true);
  return d;
}

/** Multiplicatorul de daune al inamicilor (Veteran = ×1.3, altfel 1). Apelat din damageHero. */
export function enemyDamageMul(w: World): number {
  return w.director?.vetDmg ?? 1;
}

/**
 * Pornește o expediție: reconstruiește directorul pentru `dungeonId` ('foundry' | 'crypt'), eroii la intrare (vii, cu viață plină),
 * sulițele în mână, faza 'expedition'. `difficulty` 'veteran' = viață/daune +30% și tiparele extra. `opts.branch` = ramificația Turnătoriei.
 * Resetează statisticile expediției și măiestria câștigată. Funcționează și din piață, după victorie sau după înfrângere (reluare).
 */
export function startExpedition(w: World, dungeonId: string, difficulty: Difficulty = 'normal', opts: { branch?: boolean } = {}) {
  const def = DUNGEONS[dungeonId] ?? DUNGEONS[DEFAULT_DUNGEON];
  const d = w.director;
  const vet = difficulty === 'veteran';
  d.def = def; d.rooms = [...def.rooms];
  d.difficulty = vet ? 'veteran' : 'normal'; d.vet = vet;
  d.vetHp = vet ? def.info.veteran.hpMul : 1; d.vetDmg = vet ? def.info.veteran.dmgMul : 1;
  d.branch = !!opts.branch && !!def.branchRooms; d.branchChoice = null; d.branchDone = null;
  d.t = 0; d.revive = {};
  d.dungeon = blankView(def, d.difficulty);
  w.hitstop = 0;
  w.stats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
  for (const p of w.players) {
    const h = p.hero;
    h.alive = true; h.hp = h.maxHp; h.invuln = 0.5; h.hurtFlash = 0; h.dashCd = 0; h.speedMul = 1;
    p.choosingMod = false; p.choosingRune = false; p.altarBonus = 1;
    p.runes = [...p.loadout.permanentRunes];
    p.stats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
    p.build = {}; p.masteryGain = {};
    // Cârligul despicat e unealta Criptei: dacă nu ai nicio modificare, o primești aici; în Turnătorie relicva o dă.
    if (def.id === 'foundry') p.mod = 'none';
    else if (p.mod === 'none') p.mod = 'split_hook';
  }
  enterRoom(w, d, 0, false);
}

// ───────────────────────── intrarea într-o cameră ─────────────────────────

function enterRoom(w: World, d: DirectorState, idx: number, first = false) {
  const room = d.rooms[idx];
  d.sandbox = false;
  d.roomIndex = idx;
  d.rt = newRt(room);
  d.phaseT = 0;
  d.queue = []; d.clearT = 0; d.bossId = null; d.relicDropped = false; d.relicTaken = false;
  w.geom = room.geom();
  w.enemies = []; w.projectiles = []; w.hazards = []; w.pickups = [];
  d.placed = [];
  for (const p of w.players) {
    placeHero(w, p, room);
    d.placed.push(p.id);
    if (!p.hero.alive && p.connected) reviveHero(w, p, '');
    p.choosingRune = false;
  }
  const rt = d.rt;
  const sc = d.def.scaling;
  // Entități fixe: manechine / supape.
  for (const f of room.fixed ?? []) {
    const e = w.spawnEnemy(f.kind, f.pos);
    e.returnOnly = f.returnOnly;
    e.hp = e.maxHp = f.hp;
    e.ai.valve = f.role === 'valve' ? 1 : 0;
    if (f.unlockWave) { e.ai.locked = 1; e.ai.unlockWave = f.unlockWave; }
    rt.fixedIds.push(e.id);
  }
  // Plăcile provocării și țintele de probă.
  if (room.plates) for (const pos of room.plates.pos) w.hazards.push({ kind: 'plate', pos: copy(pos), radius: room.plates.radius, state: 'idle', t: 0, damage: 14 });
  for (const pos of room.probes ?? []) {
    const e = w.spawnEnemy('dummy', pos);
    e.returnOnly = false; e.hp = e.maxHp = 99999; e.ai.target = 1; e.ai.probe = 1;
  }
  // Jeturile de foc.
  const cyc = room.jetCycle ?? { idle: 1.8, warn: 1.0, fire: 1.2 };
  for (const j of room.jets ?? []) {
    const hz: Extract<Hazard, { kind: 'firejet' }> = {
      kind: 'firejet', origin: copy(j.origin), dir: copy(j.dir), length: j.length, width: j.width, state: 'idle', t: 0,
      warn: cyc.warn, fire: cyc.fire, damage: j.damage, r: 0, maxR: 1e9,
    };
    w.hazards.push(hz);
    rt.jets.push({ hz, offset: j.offset });
  }
  // Altarul: ținta de antrenament nu moare și nu e returnOnly.
  if (room.altar) {
    const e = w.spawnEnemy('dummy', room.altar.target);
    e.returnOnly = false;
    e.hp = e.maxHp = 99999;
    e.ai.target = 1;
    rt.targetId = e.id;
    for (const p of w.players) rt.offers[p.id] = offersFor(p);
  }
  if (room.groupsStart === 'enter') scheduleGroups(w, d);
  else rt.totalGroup = (room.groups ?? []).reduce((s, g) => s + scaledCount(w, g.n, sc), 0);

  const newPhase = room.boss ? 'bossIntro' : 'expedition';
  const changed = w.phase !== newPhase;
  w.phase = newPhase;
  w.emit({ type: 'roomEnter', roomId: room.id, name: room.name, index: idx });
  if (changed || !first) w.emit({ type: 'phase', phase: newPhase });
  msg(w, room.intro, room.boss ? 2.5 : 6);
  if (room.branch && d.branch) msg(w, 'Două ieșiri: Elită — echipament (nord) sau Provocare de poziționare — recompensă magică (sud). Intrați toți pe aceeași.', 5);
  const ob = room.objective;
  d.dungeon.objective = ob.text;
  d.dungeon.progress = {
    cur: 0,
    max: ob.kind === 'clear' || ob.kind === 'elite' ? rt.fixedIds.length + rt.totalGroup : ob.kind === 'valves' ? ob.count
      : ob.kind === 'altar' || ob.kind === 'conductors' ? connectedAlive(w).length : ob.kind === 'plates' ? ob.duration : 100,
  };
  if (room.boss) w.emit({ type: 'bellToll', pos: { x: 0, y: 0 }, strong: true });
  refreshView(w, d);
}

function offersFor(p: World['players'][number]): RuneId[] {
  return ALL_RUNES.filter(r => !p.loadout.permanentRunes.includes(r));
}

function edgePoint(w: World, i: number, n: number): Vec {
  // Marginea arenei circulare, în partea opusă eroilor.
  let sx = 0, sy = 0, c = 0;
  for (const p of w.players) if (p.hero.alive) { sx += p.hero.pos.x; sy += p.hero.pos.y; c++; }
  const a0 = c ? Math.atan2(-sy / c, -sx / c) : 0;
  const a = a0 + (i - (n - 1) / 2) * 0.28 + (w.rng() - 0.5) * 0.1;
  const r = CFG.arena.radius - 34;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

function scheduleGroups(w: World, d: DirectorState, delay = 0) {
  const rt = d.rt, room = rt.def;
  rt.groupsStarted = true;
  rt.groupsT0 = rt.t + delay;
  d.queue = [];
  let total = 0;
  for (const g of room.groups ?? []) {
    const n = scaledCount(w, g.n, d.def.scaling);
    total += n;
    for (let i = 0; i < n; i++) {
      let pos: Vec;
      if (g.at === 'edge') pos = edgePoint(w, i, n);
      else {
        const b = g.at[i % g.at.length];
        pos = { x: b.x + (w.rng() - 0.5) * 40, y: b.y + (w.rng() - 0.5) * 40 };
      }
      d.queue.push({ t: g.t + i * 0.45, kind: g.kind, pos, wave: g.wave ?? 0 });
    }
  }
  rt.totalGroup = total;
  d.queue.sort((a, b) => a.t - b.t);
}

// ───────────────────────── obiective ─────────────────────────

function aliveFixed(w: World, rt: Rt): Enemy[] {
  const out: Enemy[] = [];
  for (const id of rt.fixedIds) { const e = w.enemyById(id); if (e && e.alive) out.push(e); }
  return out;
}
const groupAlive = (w: World) => w.enemies.filter(e => e.alive && e.ai.grp === 1).length;
const connectedAlive = (w: World) => w.players.filter(p => p.connected && p.hero.alive);

function spawnQueue(w: World, d: DirectorState) {
  const rt = d.rt;
  while (d.queue.length && d.queue[0].t <= rt.t - rt.groupsT0) {
    const q = d.queue.shift()!;
    confineGeom(w.geom, q.pos, 22);
    const e = q.kind === 'grunt' || q.kind === 'riveter' ? spawnScaled(w, q.kind, q.pos, d.def.scaling) : spawnVariant(w, q.kind, q.pos, d.def.scaling);
    e.ai.grp = 1;
  }
}

function dropRelic(w: World, d: DirectorState, at: Vec) {
  w.pickups.push({ id: w.id(), kind: 'relic', pos: copy(at), t: 0 });
  w.emit({ type: 'drop', pos: copy(at), kind: 'relic' });
  d.relicDropped = true; d.relicTaken = false;
}

/** Parcurge evenimentele apărute de la ultima citire (după referința ținută în rt.evRef). */
function scanEvents(w: World, rt: Rt, fn: (e: World['events'][number]) => void) {
  const ev = w.events;
  let i = rt.evRef ? ev.indexOf(rt.evRef as never) + 1 : 0;
  for (; i < ev.length; i++) fn(ev[i]);
  if (ev.length) rt.evRef = ev[ev.length - 1];
}

function finishBranch(w: World, d: DirectorState, kind: BranchKind, pos: Vec) {
  d.branchDone = kind;
  d.dungeon.branchDone = kind;
  w.emit({ type: 'branchDone', kind, pos: copy(pos) });
  msg(w, kind === 'elite' ? 'Elita a căzut: a lăsat echipament.' : 'Provocarea e trecută: recompensă magică.', 5);
}

/** Obiectivul camerei: actualizează progresul/textul și deschide poarta. */
function updateObjective(w: World, d: DirectorState, dt: number) {
  const rt = d.rt, room = rt.def, V = d.dungeon;
  const obj = room.objective;
  let text = obj.text, cur = 0, max = 0, done = false;
  const fixed = aliveFixed(w, rt);
  const fixedTotal = rt.fixedIds.length;
  switch (obj.kind) {
    case 'clear': {
      if (!rt.groupsStarted) {
        if (fixed.length === 0) {
          rt.fixedClearT += dt;
          if (rt.fixedClearT < dt * 1.5) msg(w, 'Bine! Ai spart manechinele. Acum vin Zgurile: lasă-le să vină și prinde-le la retur.', 4);
          if (rt.fixedClearT >= (room.groupDelay ?? 2)) scheduleGroups(w, d);
        } else if (!rt.hinted && rt.t > DIR.tutorialHintAt) {
          rt.hinted = true;
          msg(w, 'Sfat: manechinele pot fi lovite doar de sulița care se întoarce.', 5);
        }
      } else spawnQueue(w, d);
      const remaining = fixed.length + (rt.groupsStarted ? d.queue.length + groupAlive(w) : rt.totalGroup);
      max = fixedTotal + rt.totalGroup;
      cur = max - remaining;
      done = rt.groupsStarted && d.queue.length === 0 && groupAlive(w) === 0 && fixed.length === 0;
      break;
    }
    case 'valves': {
      // Supapele cu unlockWave rămân blocate (hp refăcut, ai.locked=1) până când valul lor a apărut și a fost învins.
      for (const e of fixed) {
        if (!e.ai.locked) continue;
        const wv = e.ai.unlockWave;
        if (rt.stage === 'fight' && !d.queue.some(q => q.wave <= wv) && groupAlive(w) === 0) {
          e.ai.locked = 0;
          w.emit({ type: 'message', text: 'O supapă a cedat în fața loviturilor: poți s-o spargi.', duration: 3 });
        } else e.hp = e.maxHp;
      }
      const dead = fixedTotal - fixed.length;
      max = obj.count;
      cur = Math.min(dead, max);
      if (rt.stage === 'fight') {
        spawnQueue(w, d);
        if (dead >= obj.count) {
          rt.stage = 'sweep';
          d.queue = [];
          rt.jetsOff = true;
          msg(w, 'Supapele au cedat: cuptoarele se sting. Învinge ce a mai rămas.', 4);
        }
      }
      if (rt.stage === 'sweep') {
        text = 'Învinge ce a mai rămas';
        if (!w.enemies.some(e => e.alive && e.kind !== 'dummy')) {
          rt.stage = 'relic';
          if (room.relic) { dropRelic(w, d, room.relic); msg(w, 'A căzut o relicvă din fier încins. Ridic-o: îți schimbă sulița.', 5); }
        }
      }
      if (rt.stage === 'relic') {
        text = 'Ridică relicva';
        if (d.relicDropped && !d.relicTaken && !w.pickups.some(p => p.kind === 'relic' && p.t > -1)) d.relicTaken = true;
        if (d.relicTaken || !room.relic) {
          if (!w.players.some(p => p.connected && p.choosingMod)) {
            rt.relicT += dt;
            if (rt.relicT > 0.5) done = true;
          }
        }
      }
      break;
    }
    case 'altar': {
      const a = room.altar!;
      const tg = rt.targetId !== null ? w.enemyById(rt.targetId) : undefined;
      if (tg) { tg.hp = tg.maxHp; tg.alive = true; tg.returnOnly = false; }
      // Loviturile magice asupra țintei (evenimentele de la ultima citire).
      const ev = w.events;
      let i = rt.evRef ? ev.indexOf(rt.evRef as never) + 1 : 0;
      for (; i < ev.length; i++) {
        const e = ev[i];
        if (e.type === 'hit' && tg && e.enemyId === tg.id && (e.source === 'bolt' || e.source === 'seal' || e.source === 'nova' || e.source === 'storm' || (e.source === 'ember' && sealOnTarget(w, e.pid ?? '', tg))) && e.pid) {
          if (!rt.hit[e.pid]) { rt.hit[e.pid] = true; msg(w, `${w.player(e.pid)?.name ?? 'Cineva'} a lovit ținta.`, 2); }
        }
      }
      if (ev.length) rt.evRef = ev[ev.length - 1];
      const alive = connectedAlive(w);
      for (const p of alive) {
        if (rt.chosen[p.id] || p.choosingRune) continue;
        if (dist(p.hero.pos, a.pos) > (w.geom.obstacles.find(o => o.kind === 'altar')?.r ?? 46) + p.hero.radius + DIR.altarTouch) continue;
        const offers = offersFor(p);
        rt.offers[p.id] = offers;
        if (offers.length === 0) {
          p.altarBonus = DIR.altarBonus;
          rt.chosen[p.id] = true;
          w.emit({ type: 'message', text: 'Binecuvântarea clopotului: magiile tale lovesc cu 25% mai tare.', duration: 5, pid: p.id });
        } else {
          p.choosingRune = true;
          w.emit({ type: 'message', text: 'Altarul îți oferă o rună. Alege-o.', duration: 4, pid: p.id });
        }
      }
      max = alive.length;
      cur = alive.filter(p => rt.chosen[p.id] && rt.hit[p.id]).length;
      done = max > 0 && cur === max;
      const missing = alive.some(p => !rt.chosen[p.id]);
      text = missing ? 'Alege o rună la altar' : 'Lovește ținta cu o magie (Q / E)';
      break;
    }
    case 'elite': {
      spawnQueue(w, d);
      const el = w.enemies.find(e => e.alive && e.variant === 'elite');
      if (el) rt.lastElite = copy(el.pos);
      const remaining = d.queue.length + groupAlive(w);
      max = rt.totalGroup; cur = max - remaining;
      done = rt.groupsStarted && d.queue.length === 0 && groupAlive(w) === 0;
      if (done && !rt.open) finishBranch(w, d, 'elite', rt.lastElite);
      break;
    }
    case 'plates': {
      const pl = room.plates!;
      const t = rt.t - pl.grace;
      rt.plateT = Math.max(0, t);
      updatePlates(w, pl, rt.open ? -1 : t, rt.plateHit);
      max = obj.duration; cur = Math.min(max, Math.round(rt.plateT));
      text = t < 0 ? 'Pregătește-te: plăcile încep în curând' : 'Supraviețuiește pe plăcile stinse';
      done = t >= obj.duration;
      if (done && !rt.open) finishBranch(w, d, 'challenge', { x: 0, y: 0 });
      break;
    }
    case 'conductors': {
      const c = room.conductors!;
      const alive = connectedAlive(w);
      if (!rt.discovered) {
        if (rt.t >= 2 && (rt.demoT === 0 || rt.t - rt.demoT >= 8)) {
          rt.demoT = rt.t;
          w.emit({ type: 'conductorDischarge', points: c.points.map(copy) });
          msg(w, 'Fulgerul trece prin cele trei conductoare și închide triunghiul. Atinge mijlocul ca să înțelegi cum.', 5);
        }
        if (alive.some(p => dist(p.hero.pos, c.center) <= 60)) {
          rt.discovered = true; rt.discoveredT = rt.t;
          for (const p of w.players) if (p.connected) w.unlockSkill(p.id, 'storm');
          msg(w, 'Ai descoperit Furtuna celor Trei Fulgere! Echipeaz-o pe Q sau E (Cartea de skilluri) și plantează-o între conductoare, peste țintele de probă.', 7);
        }
        text = 'Atinge mijlocul triunghiului';
        max = alive.length; cur = 0;
      } else {
        scanEvents(w, rt, ev => { if (ev.type === 'stormPlace' && ev.pid) rt.stormUsed[ev.pid] = true; });
        max = alive.length; cur = alive.filter(p => rt.stormUsed[p.id]).length;
        text = 'Folosește Furtuna o dată (Q / E)';
        done = (max > 0 && cur === max) || rt.t - rt.discoveredT >= obj.fallback;
      }
      break;
    }
    case 'boss': {
      if (w.phase === 'bossIntro' && rt.t >= DIR.bellIntro) spawnBoss(w, d);
      const b = rt.bossId !== null ? w.enemyById(rt.bossId) : undefined;
      max = 100;
      cur = b ? Math.round((1 - Math.max(0, b.hp) / b.maxHp) * 100) : 0;
      if (rt.bossId !== null && (!b || !b.alive)) {
        for (const e of w.enemies) if (e.kind !== 'boss') e.alive = false;
        w.projectiles = [];
        w.hazards = [];
        w.phase = 'victory';
        w.emit({ type: 'phase', phase: 'victory' });
        msg(w, room.boss?.victory ?? 'Bossul a căzut.', 8);
        w.awardMastery(20);
        w.emit({ type: 'expeditionComplete', dungeonId: d.def.id, difficulty: d.difficulty, ...(d.branchDone ? { branch: d.branchDone } : {}) });
      }
      break;
    }
  }
  V.objective = text;
  V.progress = { cur, max };
  if (done && !rt.open && room.gate) {
    rt.open = true;
    rt.stage = 'open';
    const gp = room.branch && d.branch ? room.branch.gates[0].pos : room.gate.pos;
    w.emit({ type: 'gateOpen', roomId: room.id, pos: copy(gp) });
    w.awardMastery(5);
    msg(w, room.branch && d.branch ? 'Au apărut două porți. Alegeți: toți intrați pe aceeași.' : 'Poarta s-a deschis. Treceți toți prin ea.', 4);
  }
}

/** Tick-urile Sigiliului au source 'ember': contează ca „lovit cu magia” dacă un hazard 'seal' al jucătorului atinge ținta. */
function sealOnTarget(w: World, pid: string, tg: Enemy): boolean {
  return w.hazards.some(hz => hz.kind === 'seal' && hz.owner === pid && dist(hz.pos, tg.pos) <= hz.radius + tg.radius);
}

function spawnBoss(w: World, d: DirectorState, boss2 = false) {
  const room = d.rt.def;
  let sx = 0, sy = 0, c = 0;
  for (const p of w.players) if (p.hero.alive) { sx += p.hero.pos.x; sy += p.hero.pos.y; c++; }
  const a = c ? Math.atan2(-sy / c, -sx / c) : Math.PI;
  const r = room.boss?.spawnDist ?? 250;
  const at = { x: Math.cos(a) * r, y: Math.sin(a) * r };
  const cantor = room.boss?.kind === 'cantor';
  const e = cantor ? spawnCantor(w, at) : spawnScaled(w, 'boss', at, d.def.scaling);
  d.rt.bossId = e.id; d.bossId = e.id;
  w.phase = 'boss';
  w.emit({ type: 'phase', phase: 'boss' });
  if (cantor) {
    if (boss2) { e.hp = Math.ceil(e.maxHp * 0.5); e.ai.phase2 = 1; e.ai.crackNext = 1; e.ai.sawNote = 1; e.ai.sawChord = 1; e.ai.sawEcho = 1; msg(w, 'Cantorul se pregătește pentru strigăt: după el, ecourile se dublează.', 4.5); }
    else msg(w, 'Cantorul Orb! Fiecare notă lasă un ecou pe podea: ieși din semnal, apoi lovește când e deschis.', 4.5);
    return;
  }
  if (boss2) {
    e.hp = Math.ceil(e.maxHp * 0.5);
    e.ai.phase2 = 1;
    applyBellCrack(w, e);
    e.state = 'approach'; e.stateT = 0; e.ai.cycle = 1;
    msg(w, 'Clopotul e crăpat: cioburi pe cercurile roșii, unda vine de două ori.', 4.5);
  } else msg(w, 'Turnătorul! Citește-i loviturile: fiecare are semnal.', 4.5);
}

// ───────────────────────── jeturi de foc ─────────────────────────

function updateJets(w: World, d: DirectorState) {
  const rt = d.rt, room = rt.def;
  if (!rt.jets.length) return;
  const cyc = room.jetCycle ?? { idle: 1.8, warn: 1.0, fire: 1.2 };
  const total = cyc.idle + cyc.warn + cyc.fire;
  const grace = room.jetGrace ?? 4;
  const saved = w.cur;
  for (const j of rt.jets) {
    const hz = j.hz, prev = hz.state;
    if (rt.jetsOff || rt.t < grace) { hz.state = 'idle'; hz.t = 0; continue; }
    const ph = (((rt.t - grace + j.offset) % total) + total) % total;
    if (ph < cyc.idle) { hz.state = 'idle'; hz.t = ph; }
    else if (ph < cyc.idle + cyc.warn) { hz.state = 'warn'; hz.t = ph - cyc.idle; }
    else { hz.state = 'fire'; hz.t = ph - cyc.idle - cyc.warn; }
    if (hz.state === 'fire' && prev !== 'fire') w.emit({ type: 'fireJet', pos: copy(hz.origin), dir: copy(hz.dir) });
    if (hz.state !== 'fire') continue;
    for (const pl of w.players) {
      const h = pl.hero;
      if (!h.alive) continue;
      const rel = sub(h.pos, hz.origin);
      const fwd = dot(rel, hz.dir);
      const lat = Math.abs(rel.x * -hz.dir.y + rel.y * hz.dir.x);
      if (fwd > -h.radius * 0.5 && fwd < hz.length + h.radius * 0.5 && lat < hz.width / 2 + h.radius * 0.5) {
        w.cur = pl;
        damageHero(w, hz.damage, 'fire', hz.origin);
      }
    }
  }
  w.cur = saved;
}

// ───────────────────────── altar: alegerea runei ─────────────────────────

/** Alege runa jucătorului `pid` la altar (Atlas o expune ca w.chooseRune). Returnează true dacă alegerea a fost validă. */
export function chooseRune(w: World, pid: string, rune: RuneId): boolean {
  const p = w.player(pid);
  if (!p || !p.choosingRune) return false;
  if (!offersFor(p).includes(rune)) return false;
  if (!p.runes.includes(rune)) p.runes.push(rune);
  p.choosingRune = false;
  w.director.rt.chosen[pid] = true;
  w.emit({ type: 'runeChosen', rune, pid });
  w.emit({ type: 'message', text: `Ai primit runa „${RUNE_NAMES[rune]}”. Lovește ținta cu o magie.`, duration: 4, pid });
  return true;
}

// ───────────────────────── ridicarea colegului ─────────────────────────

function reviveHero(w: World, p: World['players'][number], by: string) {
  const h = p.hero;
  h.alive = true;
  h.hp = Math.max(1, Math.round(h.maxHp * DIR.reviveHp));
  h.invuln = 1.5; h.hurtFlash = 0; h.vel = { x: 0, y: 0 };
  w.emit({ type: 'revive', pos: copy(h.pos), by, pid: p.id });
}

function updateRevive(w: World, d: DirectorState, dt: number) {
  for (const p of w.players) {
    if (p.hero.alive || !p.connected) { delete d.revive[p.id]; continue; }
    const helper = w.players.find(q => q !== p && q.connected && q.hero.alive && dist(q.hero.pos, p.hero.pos) <= DIR.reviveRadius);
    const cur = d.revive[p.id] ?? 0;
    if (helper) {
      const nx = cur + dt / DIR.reviveTime;
      if (nx >= 1) { delete d.revive[p.id]; reviveHero(w, p, helper.id); msg(w, `${helper.name} l-a ridicat pe ${p.name}.`, 3); }
      else d.revive[p.id] = nx;
    } else if (cur > 0) d.revive[p.id] = Math.max(0, cur - dt * 1.5);
  }
}

// ───────────────────────── poarta și pasul principal ─────────────────────────

interface GateInfo { pos: Vec; radius: number; kind?: BranchKind; label?: string }

/** Ieșirile active ale camerei: două (ramificație) sau una. */
function gatesOf(d: DirectorState): GateInfo[] {
  const room = d.rt.def;
  if (room.branch && d.branch) return room.branch.gates.map((g: BranchGate) => ({ pos: g.pos, radius: g.radius, kind: g.kind, label: g.label }));
  return room.gate ? [{ pos: room.gate.pos, radius: room.gate.radius }] : [];
}

/** Câți eroi sunt în fiecare ieșire; „cea mai bună” = cu cei mai mulți (la egalitate prima). */
function gateStats(w: World, d: DirectorState) {
  const gates = gatesOf(d);
  const need = connectedAlive(w);
  const inside = gates.map(g => need.filter(p => dist(p.hero.pos, g.pos) <= g.radius));
  let best = 0;
  inside.forEach((l, i) => { if (l.length > inside[best].length) best = i; });
  const all = gates.length > 0 && need.length > 0 && inside[best].length === need.length;
  return { gates, need, inside, best, all };
}

function refreshView(w: World, d: DirectorState) {
  const V = d.dungeon, rt = d.rt, room = rt.def;
  V.id = d.def.id; V.dungeonId = d.def.id; V.name = d.def.name; V.difficulty = d.difficulty; V.special = d.def.info.special;
  V.branchChoice = d.branchChoice; V.branchDone = d.branchDone;
  V.roomIndex = d.roomIndex;
  V.roomCount = d.rooms.length + (d.branch && d.def.branchRooms && !d.rooms.some(r => r.id.startsWith('branch_')) ? 1 : 0);
  V.roomId = room.id; V.roomName = room.name;
  const g = gateStats(w, d);
  V.gateOpen = rt.open;
  V.gatePos = g.gates.length ? copy(g.gates[0].pos) : null;
  V.gateZoneRadius = g.gates.length ? g.gates[0].radius : 0;
  V.exits = g.gates.map(x => ({ pos: copy(x.pos), radius: x.radius, open: rt.open, ...(x.kind ? { kind: x.kind, label: x.label } : {}) }));
  V.nav = room.branch && d.branch ? room.branch.nav : room.nav;
  const route: Vec[] = [];
  let n: NavNode | undefined = V.nav.find(x => x.id === 'start') ?? V.nav[0];
  for (let k = 0; n && k < 32; k++) { route.push(copy(n.pos)); n = V.nav.find(x => x.id === n!.next[0]); }
  V.route = route;
  const inz = g.inside[g.best] ?? [];
  V.needed = g.gates.length ? g.need.length : 0;
  V.inGate = inz.length;
  V.waiting = g.gates.length ? g.need.filter(p => !inz.includes(p)).map(p => p.id) : [];
  V.gateHold = Math.min(1, rt.gateHold / DIR.gateHold);
  V.revive = { ...d.revive };
  V.scale = scaleOf(w, d.def.scaling);
  V.altar = room.altar ? { pos: copy(room.altar.pos), target: copy(room.altar.target), offers: rt.offers, chosen: rt.chosen, hit: rt.hit } : null;
  const b = rt.bossId !== null ? w.enemyById(rt.bossId) : undefined;
  V.boss = b ? { hpFrac: Math.max(0, b.hp) / b.maxHp, phase2: !!b.ai.phase2, cracked: !!b.ai.cracked } : null;
  V.storm = {
    discovered: rt.discovered, used: { ...rt.stormUsed },
    fallbackLeft: rt.discovered && room.objective.kind === 'conductors' ? Math.max(0, room.objective.fallback - (rt.t - rt.discoveredT)) : 0,
  };
  V.challenge = room.objective.kind === 'plates' ? { left: Math.max(0, room.objective.duration - rt.plateT), total: room.objective.duration } : null;
  // Veteran: calea de evitare vizibilă a tiparului activ.
  let vet: DungeonView['veteran'] = null;
  if (d.vet) {
    for (const hz of w.hazards) {
      if (hz.kind === 'hot_sector') { vet = { kind: 'hot_sector', avoidPath: hz.avoid.map(copy) }; break; }
      if (hz.kind === 'echo' && hz.extra && hz.avoid) { vet = { kind: 'echo_extra', avoidPath: hz.avoid.map(copy) }; break; }
    }
  }
  V.veteran = vet;
}

export function updateDirector(w: World, dt: number) {
  const d = w.director;
  if (w.phase === 'victory' || w.phase === 'defeat') return;
  d.t += dt;
  d.phaseT += dt;
  const rt = d.rt;
  rt.t += dt;
  const saved = w.cur;
  // Jucători noi (intrați după începutul camerei) apar la intrare.
  for (const p of w.players) {
    if (!d.placed.includes(p.id)) { d.placed.push(p.id); placeHero(w, p, rt.def); }
  }
  updateRevive(w, d, dt);
  if (d.sandbox) { refreshView(w, d); w.cur = saved; return; }
  updateJets(w, d);
  updateShards(w, dt);
  updateEchoes(w, dt);
  updateHotSectors(w, dt);
  updateObjective(w, d, dt);
  w.cur = saved;
  // Poarta: trec când toți eroii vii și conectați sunt în aceeași zonă de poartă.
  const room = rt.def;
  if (rt.open && (w.phase as string) !== 'victory') {
    const g = gateStats(w, d);
    if (g.all) { rt.gateHold += dt; rt.gateIdx = g.best; }
    else rt.gateHold = Math.max(0, rt.gateHold - dt * 2);
    if (rt.gateHold >= DIR.gateHold && d.roomIndex + 1 < d.rooms.length + (room.branch && d.branch ? 1 : 0)) {
      if (room.branch && d.branch) {
        const kind = g.gates[rt.gateIdx]?.kind ?? 'elite';
        d.branchChoice = kind;
        w.emit({ type: 'branchChosen', kind });
        const br = d.def.branchRooms?.[kind];
        if (br && !d.rooms.includes(br)) d.rooms.splice(d.roomIndex + 1, 0, br);
      }
      enterRoom(w, d, d.roomIndex + 1);
      return;
    }
  }
  refreshView(w, d);
}

function useDef(w: World, id: string, opts: { difficulty?: Difficulty; branch?: boolean } = {}, force = false) {
  const d = w.director;
  const diff = opts.difficulty ?? d.difficulty;
  if (force || d.def.id !== id || d.difficulty !== diff || (opts.branch !== undefined && d.branch !== opts.branch) || w.phase === 'hub' || w.phase === 'victory' || w.phase === 'defeat') {
    startExpedition(w, id, diff, { branch: opts.branch ?? d.branch });
  }
}

/**
 * Scurtătură de test (și pentru Vega prin __game.debug.skipTo).
 * Turnătoria: 'chains' | 'furnaces' | 'altar' | 'bell' | 'boss' | 'boss2' | 'victory' | 'arena' (+ valorile vechi tutorial/wave1/wave2/reward/wave3/bossIntro).
 * Ramificație: 'branch' (Cuptoarele terminate, ramificația cu două porți deschise). Veteran: 'veteran_bell' (Turnătorul Veteran, boss pornit).
 * Cripta: 'crypt' | 'crypt_ossuary' | 'crypt_conductors' | 'cantor' | 'cantor2' (+ 'cantor_veteran').
 */
export function debugSkipTo(w: World, x: string) {
  const d = w.director;
  const idxOf = (id: string) => Math.max(0, d.rooms.findIndex(r => r.id === id));
  const goto = (i: number) => enterRoom(w, d, i);
  const foundry = () => useDef(w, 'foundry');
  switch (x) {
    case 'chains': case 'tutorial': foundry(); goto(0); break;
    case 'wave1': case 'wave2': foundry(); goto(0); for (const e of w.enemies) e.alive = false; break;
    case 'furnaces': foundry(); goto(1); break;
    case 'reward': foundry(); goto(1); for (const e of w.enemies) e.alive = false; break;
    case 'altar': case 'wave3': foundry(); goto(idxOf('altar')); break;
    case 'bell': case 'bossIntro': foundry(); goto(idxOf('bell')); break;
    case 'boss': foundry(); goto(idxOf('bell')); spawnBoss(w, d); break;
    case 'boss2': foundry(); goto(idxOf('bell')); spawnBoss(w, d, true); break;
    case 'victory':
      foundry(); goto(idxOf('bell')); w.enemies = []; w.hazards = []; w.projectiles = [];
      w.phase = 'victory'; w.emit({ type: 'phase', phase: 'victory' }); msg(w, 'Turnătorul a căzut. Clopotul tace.', 8);
      break;
    case 'arena': {
      foundry(); goto(idxOf('bell'));
      w.enemies = []; w.hazards = []; w.projectiles = []; w.pickups = [];
      d.sandbox = true;
      w.phase = 'expedition';
      break;
    }
    case 'branch': {
      useDef(w, 'foundry', { branch: true }, true);
      goto(1);
      for (const e of w.enemies) e.alive = false;
      d.queue = [];
      d.rt.stage = 'open'; d.rt.open = true;
      w.emit({ type: 'gateOpen', roomId: d.rt.def.id, pos: copy(gatesOf(d)[0].pos) });
      break;
    }
    case 'veteran_bell': useDef(w, 'foundry', { difficulty: 'veteran' }, true); goto(idxOf('bell')); spawnBoss(w, d); break;
    case 'crypt': useDef(w, 'crypt', {}, true); break;
    case 'crypt_ossuary': useDef(w, 'crypt', {}, true); goto(1); break;
    case 'crypt_conductors': useDef(w, 'crypt', {}, true); goto(2); break;
    case 'cantor': useDef(w, 'crypt', {}, true); goto(3); spawnBoss(w, d); break;
    case 'cantor2': useDef(w, 'crypt', {}, true); goto(3); spawnBoss(w, d, true); break;
    case 'cantor_veteran': useDef(w, 'crypt', { difficulty: 'veteran' }, true); goto(3); spawnBoss(w, d); break;
  }
  for (const p of w.players) if (p.hero.alive) p.hero.hp = Math.max(p.hero.hp, 1);
  refreshView(w, d);
}
