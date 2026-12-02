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
import { DEFAULT_DUNGEON, DUNGEONS } from './dungeon/foundry';
import type { DungeonDef, NavNode, RoomDef } from './dungeon/types';
import { scaleOf, scaledCount, spawnScaled, type ScaleInfo } from './dungeon/scale';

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

export const RUNE_NAMES: Record<RuneId, string> = { chain_bolt: 'Fulger în lanț', explosive_seal: 'Jar exploziv' };
const ALL_RUNES: RuneId[] = ['chain_bolt', 'explosive_seal'];

interface QItem { t: number; kind: 'grunt' | 'riveter'; pos: Vec; wave: number }

/** Starea expusă UI-ului și botului (obiect stabil, actualizat pe loc la fiecare pas). */
export interface DungeonView {
  id: string;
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
  exits: { pos: Vec; radius: number; open: boolean }[];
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
}

export interface DirectorState {
  def: DungeonDef;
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
  };
}

function blankView(def: DungeonDef): DungeonView {
  return {
    id: def.id, name: def.name, roomIndex: 0, roomCount: def.rooms.length, roomId: '', roomName: '', objective: '',
    progress: { cur: 0, max: 0 }, gateOpen: false, gatePos: null, gateZoneRadius: 0, inGate: 0, needed: 0, gateHold: 0,
    waiting: [], exits: [], nav: [], route: [], revive: {}, altar: null,
    scale: { players: 1, enemyMul: 1, hpMul: 1, bossHpMul: 1 }, boss: null,
  };
}

export function initDirector(w: World): DirectorState {
  const def = DUNGEONS[DEFAULT_DUNGEON];
  const d = {
    def, t: 0, phaseT: 0, queue: [], relicDropped: false, relicTaken: false, bossId: null, clearT: 0, roomIndex: 0,
    dungeon: blankView(def), placed: [], revive: {}, sandbox: false, rt: newRt(def.rooms[0]),
  } as DirectorState;
  enterRoom(w, d, 0, true);
  return d;
}

// ───────────────────────── intrarea într-o cameră ─────────────────────────

function enterRoom(w: World, d: DirectorState, idx: number, first = false) {
  const room = d.def.rooms[idx];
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
  const ob = room.objective;
  d.dungeon.objective = ob.text;
  d.dungeon.progress = {
    cur: 0,
    max: ob.kind === 'clear' ? rt.fixedIds.length + rt.totalGroup : ob.kind === 'valves' ? ob.count : ob.kind === 'altar' ? connectedAlive(w).length : 100,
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
    const e = spawnScaled(w, q.kind, q.pos, d.def.scaling);
    e.ai.grp = 1;
  }
}

function dropRelic(w: World, d: DirectorState, at: Vec) {
  w.pickups.push({ id: w.id(), kind: 'relic', pos: copy(at), t: 0 });
  w.emit({ type: 'drop', pos: copy(at), kind: 'relic' });
  d.relicDropped = true; d.relicTaken = false;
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
        if (e.type === 'hit' && tg && e.enemyId === tg.id && (e.source === 'bolt' || e.source === 'seal' || (e.source === 'ember' && sealOnTarget(w, e.pid ?? '', tg))) && e.pid) {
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
        msg(w, 'Turnătorul a căzut. Clopotul tace.', 8);
      }
      break;
    }
  }
  V.objective = text;
  V.progress = { cur, max };
  if (done && !rt.open && room.gate) {
    rt.open = true;
    rt.stage = 'open';
    w.emit({ type: 'gateOpen', roomId: room.id, pos: copy(room.gate.pos) });
    msg(w, 'Poarta s-a deschis. Treceți toți prin ea.', 4);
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
  const e = spawnScaled(w, 'boss', { x: Math.cos(a) * r, y: Math.sin(a) * r }, d.def.scaling);
  d.rt.bossId = e.id; d.bossId = e.id;
  w.phase = 'boss';
  w.emit({ type: 'phase', phase: 'boss' });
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

function refreshView(w: World, d: DirectorState) {
  const V = d.dungeon, rt = d.rt, room = rt.def;
  V.roomIndex = d.roomIndex; V.roomCount = d.def.rooms.length; V.roomId = room.id; V.roomName = room.name;
  V.gateOpen = rt.open; V.gatePos = room.gate ? copy(room.gate.pos) : null; V.gateZoneRadius = room.gate?.radius ?? 0;
  V.exits = room.gate ? [{ pos: copy(room.gate.pos), radius: room.gate.radius, open: rt.open }] : [];
  V.nav = room.nav;
  const route: Vec[] = [];
  let n: NavNode | undefined = room.nav.find(x => x.id === 'start') ?? room.nav[0];
  for (let k = 0; n && k < 32; k++) { route.push(copy(n.pos)); n = room.nav.find(x => x.id === n!.next[0]); }
  V.route = route;
  const need = connectedAlive(w);
  const inz = room.gate ? need.filter(p => dist(p.hero.pos, room.gate!.pos) <= room.gate!.radius) : [];
  V.needed = room.gate ? need.length : 0;
  V.inGate = inz.length;
  V.waiting = room.gate ? need.filter(p => !inz.includes(p)).map(p => p.id) : [];
  V.gateHold = Math.min(1, rt.gateHold / DIR.gateHold);
  V.revive = { ...d.revive };
  V.scale = scaleOf(w, d.def.scaling);
  V.altar = room.altar ? { pos: copy(room.altar.pos), target: copy(room.altar.target), offers: rt.offers, chosen: rt.chosen, hit: rt.hit } : null;
  const b = rt.bossId !== null ? w.enemyById(rt.bossId) : undefined;
  V.boss = b ? { hpFrac: Math.max(0, b.hp) / b.maxHp, phase2: !!b.ai.phase2, cracked: !!b.ai.cracked } : null;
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
  updateObjective(w, d, dt);
  w.cur = saved;
  // Poarta: trec când toți eroii vii și conectați sunt în zonă.
  const room = rt.def;
  if (rt.open && room.gate && (w.phase as string) !== 'victory') {
    const need = connectedAlive(w);
    const inz = need.filter(p => dist(p.hero.pos, room.gate!.pos) <= room.gate!.radius);
    if (need.length > 0 && inz.length === need.length) rt.gateHold += dt;
    else rt.gateHold = Math.max(0, rt.gateHold - dt * 2);
    if (rt.gateHold >= DIR.gateHold && d.roomIndex + 1 < d.def.rooms.length) {
      enterRoom(w, d, d.roomIndex + 1);
      return;
    }
  }
  refreshView(w, d);
}

/**
 * Scurtătură de test (și pentru Vega prin __game.debug.skipTo): 'chains' | 'furnaces' | 'altar' | 'bell' | 'boss' | 'boss2' | 'victory' | 'arena'.
 * Valorile vechi se mapează: tutorial/wave1/wave2 → chains, reward → furnaces (relicva), wave3 → altar, bossIntro → bell.
 * 'arena' = teren fără întâlniri (clopotul, fără inamici, director inactiv).
 */
export function debugSkipTo(w: World, x: string) {
  const d = w.director;
  const goto = (i: number) => enterRoom(w, d, i);
  switch (x) {
    case 'chains': case 'tutorial': goto(0); break;
    case 'wave1': case 'wave2': goto(0); for (const e of w.enemies) e.alive = false; break;
    case 'furnaces': goto(1); break;
    case 'reward': goto(1); for (const e of w.enemies) e.alive = false; break;
    case 'altar': case 'wave3': goto(2); break;
    case 'bell': case 'bossIntro': goto(3); break;
    case 'boss': goto(3); spawnBoss(w, d); break;
    case 'boss2': goto(3); spawnBoss(w, d, true); break;
    case 'victory':
      goto(3); w.enemies = []; w.hazards = []; w.projectiles = [];
      w.phase = 'victory'; w.emit({ type: 'phase', phase: 'victory' }); msg(w, 'Turnătorul a căzut. Clopotul tace.', 8);
      break;
    case 'arena': {
      goto(3);
      w.enemies = []; w.hazards = []; w.projectiles = []; w.pickups = [];
      d.sandbox = true;
      w.phase = 'expedition';
      break;
    }
  }
  for (const p of w.players) if (p.hero.alive) p.hero.hp = Math.max(p.hero.hp, 1);
  refreshView(w, d);
}
