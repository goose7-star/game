// Serverul autoritar de partidă (Nexus). Independent de transport: rulează în Node (server/index.ts, WebSocket),
// în browserul gazdei (transportul „room” / BroadcastChannel) și în proces (solo, teste).
//
// Fiecare partidă: cod scurt, propria instanță World, tick fix 30 Hz. Clienții trimit doar intenții (C2S);
// serverul trimite welcome, snapshot-uri compacte (implicit la 2 tick-uri ≈ 15 Hz) și evenimentele World.
//
// Progres (etapele D/E): la sfârșitul fiecărei expediții (generații) serverul decide recompensa fiecărui jucător
// (id stabil `${cod}:${generație}:${charId}`, o singură dată per generație). Cu `profiles` (Node) o aplică și salvează
// profilul; fără stocare (gazda room / solo în browser) trimite doar acordarea, iar clientul o aplică în propriul db
// (applyReward e idempotent). Tot aici: seriile de expediții (SeriesState) și operațiile de refugiu (Node).
import { World, emptyInput } from '../sim/world';
import * as director from '../sim/director';
import { HUB } from '../sim/hub';
import { DEFAULT_BOT_PREFS, NO_GEAR, type BotPrefs, type ControlMode, type GameEvent, type InputState, type ModId, type PlayerLoadout, type RuneId, type SkillId } from '../sim/types';
import {
  FIRST_DROP_BASE, applyReward, buildReward, canStart, firstDropId, grantItem, hasPlayed, loadoutOf, newProfile, normalizeProfile, reborn as doReborn,
  sanitizeRun, unlockSkill, type Difficulty, type Profile, type RunSummary, type Unlocks,
} from '../profile/progression';
import { PROFILE_OPS, applyOp } from '../profile/ops';
import type { SeriesState } from '../profile/service';
import type { ProfileStore } from '../profile/store';
import { loadoutFromSummary, sanitizePrefs, sanitizeSummary } from '../profile/summary';
import { SnapshotEncoder, jsonBytes, schemasIn } from './snapshot';
import {
  ACT_WHITELIST, MAX_PLAYERS, PROTOCOL_VERSION, RECONNECT_GRACE_S, TICK_HZ, finite, makeCode, normalizeCode, sanitizeName,
  type C2S, type ErrorCode, type RewardMsg, type S2C, type WireSnapshot,
} from './protocol';

/** Pauza de pradă dintre expedițiile unei serii (s). */
export const SERIES_PAUSE_S = 8;
export const SERIES_MAX = 10;

/** O conexiune a unui client, văzută de server. */
export interface ServerConn {
  send(msg: S2C): void;
  /** Închide conexiunea (după o eroare fatală, ex. partidă plină). */
  close?(): void;
  /** Câte tick-uri între snapshot-uri (implicit 2 → 15 Hz). */
  snapEvery?: number;
  /** false = transport cu pierderi (room): evenimentele se retrimit în 2 snapshot-uri consecutive. */
  reliable?: boolean;
  /** Limită de mărime pentru un snapshot (octeți JSON), ex. 3900 pentru room (max 4 KiB). */
  maxBytes?: number;
}

/** Mânerul returnat de connect(): transportul îi dă mesajele primite și anunță închiderea. */
export interface ClientHandle {
  receive(msg: unknown): void;
  close(): void;
}

interface Member {
  pid: string;
  charId: string;
  name: string;
  conn: Client | null;
  /** Momentul (timp de server, s) la care s-a deconectat. */
  leftAt: number;
  move: InputState['move'];
  aim: InputState['aim'];
  lastSeq: number;
  /** Ultimele contoare de apăsări văzute, per acțiune (melee, spear, dash, skill1, …). */
  counters: Record<string, number>;
  /** Apăsări în așteptare: câmpuri `<x>Pressed` care vor fi true la următorul pas care rulează. */
  pending: Record<string, boolean>;
  /** Alte câmpuri booleene ale input-ului (ex. manual). */
  flags: Record<string, boolean>;
  /** Ce aduce în următoarea expediție (din profil: rune permanente, echipament, nivel). */
  loadout: PlayerLoadout;
  botPrefs: BotPrefs;
  /** Modul de control păstrat între expediții (restart). */
  mode: ControlMode;
  /** Deblocările personajului (validarea pornirii unei expediții; cu stocare se citesc din profil). */
  unlocks: Unlocks;
  /** A încheiat cel puțin o expediție (intrarea în partidă duce în piață). */
  played: boolean;
  /** Prima piesă simplă a fost deja acordată. */
  firstDrop: boolean;
}

/** Expediția curentă a partidei (alegerea de la poartă); implicit prima: Turnătoria, normal. */
export interface ExpeditionConfig { dungeonId: string; difficulty: Difficulty; branch: boolean }

export function defaultSeries(): SeriesState {
  return { total: 1, index: 1, accepted: {}, active: false, stopAfterCurrent: false, nextIn: 0 };
}

interface WireEv { n: number; enc: unknown }

interface Client {
  conn: ServerConn;
  match: Match | null;
  member: Member | null;
  sinceSnap: number;
  evQueue: WireEv[];
  /** Evenimentele trimise în snapshot-ul anterior (retrimise pe transport cu pierderi). */
  evPrev: WireEv[];
  /** De câte ori a fost trimisă fiecare schemă acestui client. */
  schemaSent: Map<number, number>;
  snapsSent: number;
  /** Ultima valoare (JSON) a fiecărui câmp World trimisă acestui client și de câte ori. */
  worldSent: Map<string, { json: string; n: number }>;
  closed: boolean;
  /** Personajul legat de conexiune pentru operațiile de profil (Node). */
  profileChar: string | null;
}

export class Match {
  world: World;
  gen = 0;
  tick = 0;
  members: Member[] = [];
  clients = new Set<Client>();
  enc = new SnapshotEncoder();
  private evN = 0;
  private pidN = 0;
  /** Timpul ultimei activități (s de server) — partidele goale se șterg. */
  emptySince = -1;
  /** Ultima generație pentru care s-au acordat recompensele (o singură dată per expediție). */
  settledGen = -1;
  /** Acordările generației curente, per pid (retrimise la reconectare / pe transport cu pierderi). */
  grants = new Map<string, RewardMsg>();
  series: SeriesState = defaultSeries();
  /** Pauza de pradă rămasă (s) înaintea expediției următoare a seriei; <0 = fără pauză. */
  pauseLeft = -1;
  seriesSent = '';
  resendT = 0;
  /** Expediția în curs / următoarea (din poartă; seriile Auto o repetă fără vizite în piață). */
  exp: ExpeditionConfig = { dungeonId: 'foundry', difficulty: 'normal', branch: false };
  /** Ramificațiile terminate în expediția curentă (elită / provocare) — intră în recompensă. */
  branchDone = new Set<'elite' | 'challenge'>();
  /** pid → dropul personal al primei piese: false = pe jos, true = ridicat și acordat. */
  drops = new Map<string, boolean>();

  constructor(public code: string, public solo: boolean, private seedFn: () => number) {
    this.world = new World(this.seedFn(), { players: [] as { id: string; name: string }[] });
    // World fără jucători: constructorul pune unul implicit; îl scoatem, partida începe goală.
    for (const p of [...this.world.players]) this.world.removePlayer(p.id);
    this.world.drainEvents();
  }

  get maxPlayers() { return this.solo ? 1 : MAX_PLAYERS; }

  nextPid() { return 'P' + (++this.pidN); }

  /** World nou cu aceiași jucători (restart după victorie/înfrângere). Loadout-ul se reia din profil la fiecare expediție. */
  restart() {
    const list = [...this.members].sort((a, b) => (this.world.player(a.pid)?.slot ?? 9) - (this.world.player(b.pid)?.slot ?? 9));
    for (const m of list) { const old = this.world.player(m.pid); if (old) m.mode = old.mode; }
    this.world = new World(this.seedFn(), { players: list.map(m => ({ id: m.pid, name: m.name, loadout: m.loadout })) });
    for (const m of this.members) {
      const p = this.world.player(m.pid);
      if (p) {
        p.connected = !!m.conn;
        p.botPrefs = { ...m.botPrefs };
        if (m.mode !== 'manual') this.world.setMode(m.pid, m.mode);
      }
      m.pending = {};
    }
    this.gen++;
    this.grants.clear();
    this.branchDone.clear();
    this.drops.clear();
  }

  /** Golește evenimentele World, le pune în coada fiecărui client și le întoarce (serverul reacționează la ele). */
  collectEvents(): GameEvent[] {
    const evs = this.world.drainEvents();
    if (!evs.length) return evs;
    const enc = evs.map(e => { const n = ++this.evN; return { n, enc: this.enc.encodeEvent(e, n) }; });
    for (const c of this.clients) c.evQueue.push(...enc);
    return evs;
  }
}

export interface GameServerOptions {
  /** Permite mesajele `debug` (salt de fază, god mode, spawn). Implicit true. */
  allowDebug?: boolean;
  /** Generator de seed pentru World (implicit aleator). */
  seed?: () => number;
  /** Generator aleator pentru coduri (teste deterministe). */
  rand?: () => number;
  log?: (s: string) => void;
  /** Stocarea profilelor (serverul Node). Fără ea, profilul stă la client și serverul doar acordă recompensele. */
  profiles?: ProfileStore;
}

export class GameServer {
  matches = new Map<string, Match>();
  /** Timpul de server (s), avansează cu 1/30 la fiecare tick. */
  time = 0;
  private acc = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastReal = 0;
  /** charId → conexiunile abonate la profil (Node). */
  private subs = new Map<string, Set<Client>>();

  constructor(private opts: GameServerOptions = {}) {}

  get profiles() { return this.opts.profiles ?? null; }

  private seed = () => (this.opts.seed ? this.opts.seed() : Math.floor(Math.random() * 1e9));

  /** Creează o partidă (opțional cu un cod dat — gazda „room” își alege codul). */
  createMatch(code?: string, solo = false): Match {
    let c = code ? normalizeCode(code) : null;
    if (!c || this.matches.has(c)) {
      do c = makeCode(this.opts.rand); while (this.matches.has(c));
    }
    const m = new Match(c, solo, this.seed);
    this.matches.set(c, m);
    this.opts.log?.(`partidă nouă ${c}${solo ? ' (solo)' : ''}`);
    return m;
  }

  /** Înregistrează o conexiune nouă. Transportul apelează receive() pentru fiecare mesaj și close() la final. */
  connect(conn: ServerConn): ClientHandle {
    const c: Client = { conn, match: null, member: null, sinceSnap: 0, evQueue: [], evPrev: [], schemaSent: new Map(), snapsSent: 0, worldSent: new Map(), closed: false, profileChar: null };
    return {
      receive: (msg: unknown) => { if (!c.closed) this.onMessage(c, msg); },
      close: () => this.onClose(c),
    };
  }

  // ─────────────────────────────── bucla ───────────────────────────────

  /** Pornește bucla pe ceas real (Node sau browser-ul gazdei). */
  start() {
    if (this.timer) return;
    this.lastReal = nowS();
    this.timer = setInterval(() => {
      const t = nowS();
      this.advance(t - this.lastReal);
      this.lastReal = t;
    }, 1000 / TICK_HZ);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** Avansează cu timp real (acumulator; recuperează până la 1 s dacă fila a fost throttled). */
  advance(realDt: number) {
    this.acc += Math.min(Math.max(realDt, 0), 1);
    const step = 1 / TICK_HZ;
    let n = 0;
    while (this.acc >= step && n < TICK_HZ) { this.tick(); this.acc -= step; n++; }
    if (n >= TICK_HZ) this.acc = 0;
  }

  /** Un tick fix pentru toate partidele. */
  tick() {
    const dt = 1 / TICK_HZ;
    this.time += dt;
    for (const m of [...this.matches.values()]) {
      // Deconectați de prea mult timp → scoși din partidă.
      for (const mem of [...m.members]) {
        if (!mem.conn && this.time - mem.leftAt > RECONNECT_GRACE_S) this.dropMember(m, mem);
      }
      if (!m.members.length && !m.clients.size) {
        if (m.emptySince < 0) m.emptySince = this.time;
        if (this.time - m.emptySince > 5) { this.matches.delete(m.code); this.opts.log?.(`partidă închisă ${m.code}`); }
        continue;
      }
      m.emptySince = -1;
      if (!m.members.length) continue;
      const w = m.world;
      // Apăsările rămân în așteptare până la un pas care chiar rulează (nu în hitstop / meniu).
      const runs = !w.over && w.hitstop <= 0;
      const inputs: Record<string, InputState> = {};
      for (const mem of m.members) {
        inputs[mem.pid] = {
          ...mem.flags, move: { ...mem.move }, aim: { ...mem.aim },
          meleePressed: false, spearPressed: false, dashPressed: false, ...mem.pending,
        } as InputState;
        if (runs) mem.pending = {};
      }
      w.step(dt, inputs);
      m.tick++;
      if (w.over && m.settledGen !== m.gen) this.settle(m);
      this.tickSeries(m, dt);
      this.onEvents(m, m.collectEvents());
      let base: WireSnapshot | null = null;
      for (const c of m.clients) {
        c.sinceSnap++;
        if (c.sinceSnap >= (c.conn.snapEvery ?? 2)) {
          c.sinceSnap = 0;
          base ??= m.enc.encodeWorld(m.world, m.tick, m.gen);
          this.sendSnapshot(m, c, base);
        }
      }
    }
  }

  private sendSnapshot(m: Match, c: Client, base: WireSnapshot) {
    const lossy = c.conn.reliable === false;
    const fresh = c.evQueue;
    c.evQueue = [];
    let evs = lossy ? [...c.evPrev, ...fresh] : fresh;
    c.evPrev = fresh;
    const acks: Record<string, number> = {};
    for (const mem of m.members) acks[mem.pid] = mem.lastSeq;
    const max = c.conn.maxBytes;
    // Câmpurile World neschimbate se omit (pe transport cu pierderi: trimise de 3 ori + la fiecare 10 snapshot-uri).
    const wAll = base.w as Record<string, unknown>, w: Record<string, unknown> = {};
    const refresh = lossy && c.snapsSent % 10 === 0;
    for (const [key, v] of Object.entries(wAll)) {
      const json = JSON.stringify(v);
      const prev = c.worldSent.get(key);
      if (!prev || prev.json !== json) c.worldSent.set(key, { json, n: 0 });
      const st = c.worldSent.get(key)!;
      if (refresh || st.n < (lossy ? 3 : 1)) { w[key] = v; st.n++; }
    }
    base = { ...base, w };
    // Schemele necesare merg în mesaje „sc” separate (bucăți ≤ 3000 o), înaintea snapshot-ului.
    // Pe transport cu pierderi: fiecare schemă de 3 ori + toate cele folosite la fiecare 20 de snapshot-uri.
    const used = new Set(m.enc.used);
    for (const e of evs) schemasIn(e.enc, used);
    const every = lossy && c.snapsSent % 20 === 0;
    let chunk: Record<number, string[]> = {}, bytes = 0;
    const flush = () => { if (bytes) this.send(c, { t: 'sc', sc: chunk }); chunk = {}; bytes = 0; };
    for (const id of used) {
      if (!every && (c.schemaSent.get(id) ?? 0) >= (lossy ? 3 : 1)) continue;
      c.schemaSent.set(id, (c.schemaSent.get(id) ?? 0) + 1);
      const keys = m.enc.schemas[id];
      const b = jsonBytes(keys) + 8;
      if (bytes + b > 3000) flush();
      chunk[id] = keys; bytes += b;
    }
    flush();
    const build = (list: WireEv[], hz: unknown[] = base.hz as unknown[]): WireSnapshot => ({ ...base, hz, ev: list.map(e => e.enc), a: acks });
    let snap = build(evs);
    if (max && jsonBytes(snap) > max) {
      // Prea mare pentru transport (room: 4 KiB): întâi renunțăm la evenimentele cosmetice, apoi la jarul vechi.
      const important = new Set(['phase', 'message', 'kill', 'modChosen', 'heroHurt', 'pickup', 'playerJoined', 'interact', 'skillUnlocked', 'skillEquipped', 'roomEnter', 'branchDone', 'expeditionComplete', 'drop']);
      const typeOf = (e: WireEv) => { const a = e.enc as unknown[]; const keys = m.enc.schemas[a[0] as number]; const i = keys.indexOf('type'); return String(a[i + 1]); };
      evs = evs.filter(e => important.has(typeOf(e)));
      snap = build(evs);
      let hz = base.hz as unknown[];
      while (jsonBytes(snap) > max && hz.length) { hz = hz.slice(Math.ceil(hz.length / 4)); snap = build(evs, hz); }
      if (jsonBytes(snap) > max) snap = build([], []);
      if (jsonBytes(snap) > max) this.opts.log?.(`snapshot prea mare (${jsonBytes(snap)} o) pentru ${m.code}`);
    }
    c.snapsSent++;
    this.send(c, snap);
  }

  // ─────────────────────────────── mesaje ───────────────────────────────

  private send(c: Client, msg: S2C) {
    if (c.closed) return;
    try { c.conn.send(msg); } catch { /* transport închis */ }
  }

  private fail(c: Client, code: ErrorCode, msg: string, close = true) {
    this.send(c, { t: 'error', code, msg });
    if (close) { c.closed = true; try { c.conn.close?.(); } catch { /* ignorat */ } }
  }

  private onMessage(c: Client, raw: unknown) {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as C2S;
    switch (msg.t) {
      case 'hello': return this.onHello(c, msg);
      case 'ping': return this.send(c, { t: 'pong', ts: finite(msg.ts) });
    }
    if (msg.t === 'profile') return this.onProfile(c, msg);
    const m = c.match, mem = c.member;
    if (!m || !mem || mem.conn !== c) return;
    switch (msg.t) {
      case 'i': {
        const q = finite(msg.q);
        if (q <= mem.lastSeq) return;
        mem.lastSeq = q;
        const mv = Array.isArray(msg.m) ? msg.m : [0, 0];
        let mx = finite(mv[0]), my = finite(mv[1]);
        const l = Math.hypot(mx, my);
        if (l > 1) { mx /= l; my /= l; }
        mem.move = { x: mx, y: my };
        const a = Array.isArray(msg.a) ? msg.a : [0, 0];
        mem.aim = { x: Math.max(-5000, Math.min(5000, finite(a[0]))), y: Math.max(-5000, Math.min(5000, finite(a[1]))) };
        const cc = msg.c && typeof msg.c === 'object' ? msg.c : {};
        for (const [k, raw] of Object.entries(cc).slice(0, 16)) {
          if (!/^[a-zA-Z0-9]{1,24}$/.test(k)) continue;
          const v = finite(raw);
          if (v > (mem.counters[k] ?? 0)) mem.pending[k + 'Pressed'] = true;
          mem.counters[k] = Math.max(mem.counters[k] ?? 0, v);
        }
        const flags: Record<string, boolean> = {};
        if (msg.f && typeof msg.f === 'object') for (const [k, v] of Object.entries(msg.f).slice(0, 8)) if (/^[a-zA-Z0-9]{1,24}$/.test(k) && typeof v === 'boolean' && !k.endsWith('Pressed')) flags[k] = v;
        mem.flags = flags;
        return;
      }
      case 'act': {
        const args = Array.isArray(msg.args) ? msg.args.filter(a => ['string', 'number', 'boolean'].includes(typeof a)).slice(0, 4) : [];
        const fn = String(msg.fn);
        if (ACT_WHITELIST.includes(fn)) { try { this.onAct(m, mem, fn, args); } catch { /* argument invalid: ignorat */ } }
        return;
      }
      case 'series': return this.onSeries(m, mem, msg);
      case 'restart': {
        // Oricare jucător poate cere restart după final; în timpul luptei doar dacă e singur în partidă.
        if (!(m.world.over || m.members.length === 1)) return;
        const s = m.series;
        if (s.active && m.pauseLeft >= 0) { this.nextInSeries(m); return; } // pauza de pradă: pornește acum
        if (s.ended) m.series = defaultSeries();
        this.restartMatch(m);
        return;
      }
      case 'debug': return this.onDebug(m, mem, msg.op, msg.arg);
      case 'bye': {
        const p = m.world.player(mem.pid);
        this.detach(c);
        if (p) this.dropMember(m, mem);
        return;
      }
    }
  }

  restartMatch(m: Match) {
    if (m.world.over && m.settledGen !== m.gen) this.settle(m);
    for (const mem of m.members) this.refreshLoadout(mem);
    m.restart();
    this.beginExpedition(m);
    m.pauseLeft = -1;
    m.world.drainEvents();
    for (const c of m.clients) { c.evQueue = []; c.evPrev = []; c.sinceSnap = 99; c.schemaSent.clear(); c.worldSent.clear(); }
    this.opts.log?.(`restart ${m.code} (gen ${m.gen})`);
  }

  private onHello(c: Client, msg: Extract<C2S, { t: 'hello' }>) {
    if (c.member) return; // un singur hello per conexiune
    if (msg.v !== PROTOCOL_VERSION) return this.fail(c, 'bad', 'Versiune de joc diferită — reîncarcă pagina.');
    const charId = String(msg.charId || '').slice(0, 64);
    if (!charId) return this.fail(c, 'bad', 'Identitate lipsă.');
    const name = sanitizeName(msg.name);
    let m: Match | undefined;
    if (msg.mode === 'join') {
      const code = normalizeCode(String(msg.code ?? ''));
      m = code ? this.matches.get(code) : undefined;
      if (!m) return this.fail(c, 'notfound', `Nu există nicio partidă cu codul „${String(msg.code ?? '').slice(0, 12)}”. Verifică literele sau cere o invitație nouă.`);
    } else {
      m = this.createMatch(msg.mode === 'create' ? msg.code : undefined, msg.mode === 'solo');
    }
    // Ce aduce personajul: Node citește profilul din stocare; altfel rezumatul trimis de client.
    let loadout: PlayerLoadout = { permanentRunes: [], gear: { ...NO_GEAR }, level: 1 };
    let botPrefs: BotPrefs = { ...DEFAULT_BOT_PREFS };
    let info = { unlocks: { nova: false, crypt: false, veteran: {}, branch: {} } as Unlocks, played: false, firstDrop: false };
    const store = this.opts.profiles;
    if (store) {
      const prof = this.loadProfile(charId, name);
      loadout = loadoutOf(prof); botPrefs = { ...prof.botPrefs };
      info = { unlocks: prof.unlocks, played: hasPlayed(prof), firstDrop: prof.claimed.includes(firstDropId(charId)) };
      this.subscribe(c, charId);
    } else {
      const pf = sanitizeSummary(msg.pf);
      if (pf) { loadout = loadoutFromSummary(pf); botPrefs = pf.prefs; info = { unlocks: pf.unlocks, played: pf.played, firstDrop: pf.firstDrop }; }
    }
    let mem = m.members.find(x => x.charId === charId);
    if (mem && (store || msg.pf)) { mem.loadout = loadout; mem.botPrefs = botPrefs; Object.assign(mem, info); }
    if (mem) {
      // Reconectare: același erou. O conexiune veche a aceluiași personaj e înlocuită.
      if (mem.conn && mem.conn !== c) { const old = mem.conn; old.member = null; old.match = null; m.clients.delete(old); this.fail(old, 'closed', 'Ai intrat din altă fereastră.'); }
      mem.name = name;
      m.world.addPlayer(mem.pid, name);
      if (store || msg.pf) m.world.applyLoadout(mem.pid, loadout);
    } else {
      if (m.members.length >= m.maxPlayers) {
        return this.fail(c, 'full', m.solo ? 'Partida e solo.' : `Partida ${m.code} e plină (maximum ${MAX_PLAYERS} jucători).`);
      }
      mem = {
        pid: m.nextPid(), charId, name, conn: null, leftAt: 0, move: { x: 0, y: 0 }, aim: { x: 0, y: 0 },
        lastSeq: 0, counters: {}, pending: {}, flags: {}, loadout, botPrefs, mode: 'manual', ...info,
      };
      m.members.push(mem);
      if (m.world.over) this.restartMatch(m);
      else {
        const p = m.world.addPlayer(mem.pid, name, loadout); p.botPrefs = { ...botPrefs };
        // Personaj care a încheiat deja o expediție: intră direct în piață (primul jucător al partidei decide); cel nou-venit apare în piață.
        if (m.members.length === 1 && info.played && m.world.phase !== 'hub') m.world.enterHub();
        else if (m.world.phase === 'hub') { p.hero.pos = { x: HUB.spawn.x + p.slot * 70, y: HUB.spawn.y - p.slot * 40 }; p.spear.pos = { ...p.hero.pos }; p.spear.prev = { ...p.hero.pos }; }
      }
      this.opts.log?.(`${name} a intrat în ${m.code} ca ${mem.pid}`);
    }
    // Contoarele clientului încep de la 0 la fiecare conexiune nouă.
    mem.conn = c; mem.lastSeq = 0; mem.counters = {}; mem.pending = {};
    const p = m.world.player(mem.pid)!;
    mem.aim = { ...p.hero.aim };
    c.match = m; c.member = mem;
    m.clients.add(c);
    c.sinceSnap = 99; // primul snapshot imediat la tick-ul următor
    this.send(c, { t: 'welcome', pid: mem.pid, code: m.code, slot: p.slot, solo: m.solo });
    if (store) this.send(c, { t: 'profile', p: this.loadProfile(charId, name) });
    // Recompensa expediției încheiate se retrimite (deja aplicată: fără a doua sărbătorire).
    const g = m.grants.get(mem.pid);
    if (g) this.send(c, g.notice ? { ...g, notice: { ...g.notice, applied: false, levelsGained: 0 } } : g);
    m.seriesSent = '';
    this.send(c, { t: 'series', s: m.series });
  }

  private detach(c: Client) {
    const m = c.match, mem = c.member;
    c.closed = true;
    this.unsubscribe(c);
    if (!m) return;
    m.clients.delete(c);
    if (mem && mem.conn === c) {
      mem.conn = null;
      mem.leftAt = this.time;
      const p = m.world.player(mem.pid);
      if (p) p.connected = false;
      this.opts.log?.(`${mem.name} (${mem.pid}) s-a deconectat din ${m.code}`);
    }
    c.match = null; c.member = null;
  }

  private onClose(c: Client) {
    this.unsubscribe(c);
    if (c.closed && !c.match) return;
    this.detach(c);
  }

  private dropMember(m: Match, mem: Member) {
    m.members = m.members.filter(x => x !== mem);
    m.world.removePlayer(mem.pid);
    delete m.series.accepted[mem.pid];
    this.checkSeriesAccepted(m);
    this.opts.log?.(`${mem.name} (${mem.pid}) a părăsit ${m.code}`);
    if (!m.members.length) m.emptySince = this.time;
  }

  // ─────────────────────────────── recompense ───────────────────────────────

  /** Ce s-a întâmplat în expediție pentru un jucător (intrarea recompensei; aceeași pe server și pe client). */
  private runOf(m: Match, mem: Member, victory: boolean): RunSummary {
    const w = m.world, p = w.player(mem.pid);
    return sanitizeRun({
      dungeonId: m.exp.dungeonId, difficulty: m.exp.difficulty, branch: m.exp.branch, victory,
      kills: p?.stats.kills ?? 0, time: w.time, build: p?.build ?? {}, mastery: p?.masteryGain ?? {},
      skills: p?.unlockedSkills ?? [], branchDone: [...m.branchDone], damageTaken: p?.stats.damageTaken ?? 0,
    });
  }

  /**
   * Sfârșitul unei expediții: recompensa fiecărui jucător, o singură dată per generație.
   * Node: buildReward + applyReward pe profilul salvat (idempotent și la nivel de profil, prin `claimed`).
   * Fără stocare: clientul primește `run` și construiește aceeași recompensă (aceleași funcții pure).
   */
  settle(m: Match) {
    if (m.settledGen === m.gen || !m.world.over) return;
    m.settledGen = m.gen;
    const victory = m.world.phase === 'victory';
    const store = this.opts.profiles;
    for (const mem of m.members) {
      // O piesă personală rămasă pe jos nu se pierde: se acordă la final (același id → fără dublură).
      if (m.drops.get(mem.pid) === false) this.grantFirstDrop(m, mem);
      const run = this.runOf(m, mem, victory);
      const id = `${m.code}:${m.gen}:${mem.charId}`;
      let msg: RewardMsg = { t: 'reward', id, kills: run.kills, victory, run };
      if (store) {
        const prof = this.loadProfile(mem.charId, mem.name);
        const reward = buildReward(id, prof, run);
        const res = applyReward(prof, reward);
        if (res.applied) { store.put(res.profile); this.syncMember(mem, res.profile); }
        msg = { ...msg, notice: { reward, applied: res.applied, levelsGained: res.levelsGained, newEvolutions: res.newEvolutions }, p: res.profile };
        this.opts.log?.(`recompensă ${id}: +${reward.xp} XP, +${reward.bronze} bronz, ${reward.items.length} obiecte${res.applied ? '' : ' (deja aplicată)'}`);
        this.sendToChar(mem.charId, msg);
      } else if (mem.conn) {
        this.send(mem.conn, msg);
      }
      m.grants.set(mem.pid, msg);
    }
    this.onSeriesEnd(m, victory);
  }

  // ─────────────────────────────── evenimente World → progres ───────────────────────────────

  private memberByPid(m: Match, pid: string | undefined) { return pid ? m.members.find(x => x.pid === pid) : undefined; }

  /** Evenimentele simulării care cer o reacție a serverului (recompense, drop personal, magii descoperite). */
  private onEvents(m: Match, evs: GameEvent[]) {
    for (const e of evs) {
      switch (e.type) {
        case 'branchDone': m.branchDone.add(e.kind); break;
        case 'roomEnter':
          // Prima piesă simplă: apare după Sala Lanțurilor (camera 1) pentru personajele care n-au primit-o încă.
          if (e.index === 1 && m.exp.dungeonId === 'foundry') this.dropFirstPieces(m);
          break;
        case 'pickup': {
          const mem = e.kind === 'gear' ? this.memberByPid(m, e.pid) : undefined;
          if (mem && m.drops.get(mem.pid) === false) this.grantFirstDrop(m, mem);
          break;
        }
        case 'skillUnlocked': { const mem = this.memberByPid(m, e.pid); if (mem) this.persistUnlock(mem, e.skill); break; }
        case 'skillEquipped': { const mem = this.memberByPid(m, e.pid); if (mem) this.persistSkills(m, mem); break; }
      }
    }
  }

  /** Drop personal (pickup) al primei piese simple, pentru fiecare jucător care n-a primit-o. */
  private dropFirstPieces(m: Match) {
    const w = m.world;
    for (const mem of m.members) {
      if (this.firstDropDone(mem) || m.drops.has(mem.pid)) continue;
      const p = w.player(mem.pid);
      if (!p) continue;
      const pos = { x: p.hero.pos.x + 80, y: p.hero.pos.y };
      w.pickups.push({ id: w.id(), kind: 'gear', pos, t: 0, owner: mem.pid });
      w.emit({ type: 'drop', pos: { ...pos }, kind: 'gear', pid: mem.pid });
      w.emit({ type: 'message', text: 'Ai găsit o piesă de echipament. Ridică-o și echipeaz-o din fereastra personajului.', duration: 6, pid: mem.pid });
      m.drops.set(mem.pid, false);
    }
  }

  private firstDropDone(mem: Member): boolean {
    if (this.opts.profiles) return this.loadProfile(mem.charId, mem.name).claimed.includes(firstDropId(mem.charId));
    return mem.firstDrop;
  }

  /** Acordă prima piesă (idempotent pe id `first:<charId>`): cu stocare în profil, altfel clientului. */
  private grantFirstDrop(m: Match, mem: Member) {
    m.drops.set(mem.pid, true);
    const id = firstDropId(mem.charId);
    const store = this.opts.profiles;
    if (store) {
      const prof = this.loadProfile(mem.charId, mem.name);
      const r = grantItem(prof, id, FIRST_DROP_BASE, 'comun');
      if (r.applied) { store.put(r.profile); this.syncMember(mem, r.profile); this.sendToChar(mem.charId, { t: 'profile', p: r.profile }); }
    } else if (!mem.firstDrop) {
      mem.firstDrop = true;
      if (mem.conn) this.send(mem.conn, { t: 'grant', id, base: FIRST_DROP_BASE, rarity: 'comun' });
    }
    this.opts.log?.(`piesa personală a lui ${mem.name}: ${FIRST_DROP_BASE}`);
  }

  /** Magie descoperită în expediție: persistată imediat (Node) sau trimisă clientului (profil la client). */
  private persistUnlock(mem: Member, skill: SkillId) {
    const store = this.opts.profiles;
    if (store) {
      const prof = this.loadProfile(mem.charId, mem.name);
      const r = unlockSkill(prof, skill);
      if (r.applied) { store.put(r.profile); this.syncMember(mem, r.profile); this.sendToChar(mem.charId, { t: 'profile', p: r.profile }); }
    } else if (mem.conn) this.send(mem.conn, { t: 'pnote', k: 'unlock', skill });
  }

  /** Magiile de pe Q/E schimbate în partidă (act equipSkill) → profilul. */
  private persistSkills(m: Match, mem: Member) {
    const p = m.world.player(mem.pid);
    if (!p) return;
    const store = this.opts.profiles;
    if (store) {
      const prof = this.loadProfile(mem.charId, mem.name);
      const r = applyOp(prof, 'skills', { skills: p.skills });
      if (r.applied) { store.put(r.profile); this.sendToChar(mem.charId, { t: 'profile', p: r.profile }); }
    } else if (mem.conn) this.send(mem.conn, { t: 'pnote', k: 'skills', skills: { ...p.skills } });
  }

  // ─────────────────────────────── acțiuni per jucător (act) ───────────────────────────────

  private onAct(m: Match, mem: Member, fn: string, args: (string | number | boolean)[]) {
    const w = m.world;
    switch (fn) {
      case 'interact': w.interact(mem.pid, String(args[0] ?? '')); return;
      case 'equipSkill': {
        const [slot, skill] = args;
        if ((slot === 'q' || slot === 'e') && typeof skill === 'string') w.equipSkill(mem.pid, slot, skill as SkillId);
        return;
      }
      case 'enterHub': return this.enterHub(m);
      case 'startExpedition': return this.startExpedition(m, mem, String(args[0] ?? ''), String(args[1] ?? 'normal'), Number(args[2]) || 1);
    }
    const act = ACTS[fn];
    if (act) act(w, mem.pid, args);
  }

  /** Poate acest personaj porni expediția? (profilul din stocare sau rezumatul primit de la client) */
  private canStartFor(mem: Member, dungeonId: string, difficulty: string) {
    const unlocks = this.opts.profiles ? this.loadProfile(mem.charId, mem.name).unlocks : mem.unlocks;
    return canStart({ unlocks }, dungeonId, difficulty);
  }

  /** Poarta: alege expediția (validată pe deblocările personajului) și o pornește pentru toată partida. */
  startExpedition(m: Match, mem: Member, dungeonId: string, difficulty: string, seriesN = 1) {
    const w = m.world;
    if (!(w.phase === 'hub' || w.over)) return; // doar între expediții
    const chk = this.canStartFor(mem, dungeonId, difficulty);
    if (!chk.ok) { w.emit({ type: 'message', text: chk.error ?? 'Expediția nu poate porni.', duration: 4, pid: mem.pid }); return; }
    m.exp = { dungeonId: chk.dungeonId, difficulty: chk.difficulty, branch: chk.branch };
    const n = Math.max(1, Math.min(SERIES_MAX, Math.round(seriesN)));
    this.opts.log?.(`${mem.name} pornește ${chk.dungeonId}/${chk.difficulty}${chk.branch ? ' cu ramificație' : ''}${n > 1 ? ` (serie de ${n})` : ''} în ${m.code}`);
    if (n > 1) {
      m.series = { ...defaultSeries(), total: n, accepted: { [mem.pid]: true } };
      m.pauseLeft = -1;
      this.checkSeriesAccepted(m); // solo: pornește imediat; duo: așteaptă acceptul celuilalt
      this.pushSeries(m);
      return;
    }
    m.series = defaultSeries();
    this.restartMatch(m);
    this.pushSeries(m);
  }

  /** „Întoarce-te în piață”: după victorie / înfrângere, fizic (w.enterHub), cu loadout-ul reîmprospătat. Oprește seria. */
  enterHub(m: Match) {
    const w = m.world;
    if (!w.over) return;
    if (m.settledGen !== m.gen) this.settle(m);
    for (const mem of m.members) this.refreshLoadout(mem);
    w.enterHub();
    for (const mem of m.members) w.applyLoadout(mem.pid, mem.loadout);
    const s = m.series;
    if (s.active) { s.active = false; s.ended = 'stopped'; s.nextIn = 0; }
    m.pauseLeft = -1;
    this.pushSeries(m);
  }

  /** Expediția nouă: World-ul proaspăt pornește pe dungeonul ales (World.startExpedition / director.startExpedition al lui Nyx). */
  private beginExpedition(m: Match) {
    const w = m.world, x = m.exp;
    const opts = { branch: x.branch };
    const fn = (w as unknown as { startExpedition?: (d: string, df: string, o: object) => void }).startExpedition;
    if (typeof fn === 'function') { fn.call(w, x.dungeonId, x.difficulty, opts); return; }
    const dfn = (director as unknown as Record<string, unknown>).startExpedition as ((w: World, d: string, df: string, o: object) => void) | undefined;
    if (typeof dfn === 'function') dfn(w, x.dungeonId, x.difficulty, opts);
  }

  // ─────────────────────────────── serii ───────────────────────────────

  private onSeries(m: Match, mem: Member, msg: Extract<C2S, { t: 'series' }>) {
    const s = m.series;
    switch (msg.op) {
      case 'propose': {
        if (s.active) return; // o serie în curs se oprește întâi („Oprește după această expediție”)
        const n = Math.max(1, Math.min(SERIES_MAX, Math.round(finite(msg.n, 1))));
        m.series = { ...defaultSeries(), total: n, accepted: { [mem.pid]: true } };
        m.pauseLeft = -1;
        this.opts.log?.(`${mem.name} propune o serie de ${n} expediții în ${m.code}`);
        this.checkSeriesAccepted(m);
        break;
      }
      case 'accept': {
        if (s.active || s.ended || s.total <= 1 && !Object.keys(s.accepted).length) return;
        s.accepted[mem.pid] = true;
        this.checkSeriesAccepted(m);
        break;
      }
      case 'stop': {
        if (s.active) {
          s.stopAfterCurrent = true; s.stoppedBy = mem.name;
          // În pauza de pradă: expediția curentă s-a terminat deja → seria se încheie acum.
          if (m.pauseLeft >= 0) { s.active = false; s.ended = 'stopped'; s.nextIn = 0; m.pauseLeft = -1; }
        } else if (!s.ended) {
          m.series = defaultSeries(); // propunere retrasă / refuzată
        }
        break;
      }
    }
    this.pushSeries(m);
  }

  /** Seria pornește când toți jucătorii au acceptat. Acceptată după final → expediția 1 începe imediat. */
  private checkSeriesAccepted(m: Match) {
    const s = m.series;
    if (s.active || s.ended || s.total <= 1 || !m.members.length) return;
    if (!m.members.every(x => s.accepted[x.pid])) return;
    s.active = true; s.index = 1;
    this.opts.log?.(`serie de ${s.total} expediții pornită în ${m.code}`);
    if (m.world.over || m.world.phase === 'hub') this.restartMatch(m);
    this.pushSeries(m);
  }

  private onSeriesEnd(m: Match, victory: boolean) {
    const s = m.series;
    if (!s.active) return;
    if (!victory) { s.active = false; s.ended = 'defeat'; }
    else if (s.index >= s.total) { s.active = false; s.ended = 'completed'; }
    else if (s.stopAfterCurrent) { s.active = false; s.ended = 'stopped'; }
    else { m.pauseLeft = SERIES_PAUSE_S; s.nextIn = SERIES_PAUSE_S; }
    this.pushSeries(m);
  }

  private nextInSeries(m: Match) {
    const s = m.series;
    m.pauseLeft = -1; s.nextIn = 0;
    s.index = Math.min(s.total, s.index + 1);
    this.restartMatch(m);
    this.pushSeries(m);
  }

  private tickSeries(m: Match, dt: number) {
    const s = m.series;
    if (s.active && m.pauseLeft >= 0) {
      // Cât timp un jucător e deconectat, expediția următoare nu pornește (pauza îngheață).
      if (m.members.every(x => !!x.conn)) m.pauseLeft -= dt;
      const nextIn = Math.max(0, Math.ceil(m.pauseLeft));
      if (nextIn !== s.nextIn) s.nextIn = nextIn;
      if (m.pauseLeft <= 0) this.nextInSeries(m);
    }
    // Transport cu pierderi: seria și acordările se retrimit periodic (clientul ignoră duplicatele).
    m.resendT += dt;
    if (m.resendT >= 2) {
      m.resendT = 0;
      for (const c of m.clients) if (c.conn.reliable === false) {
        this.send(c, { t: 'series', s: m.series });
        const g = c.member && m.grants.get(c.member.pid);
        if (g && !g.notice) this.send(c, g);
      }
    }
    this.pushSeries(m);
  }

  private pushSeries(m: Match) {
    const key = JSON.stringify(m.series);
    if (key === m.seriesSent) return;
    m.seriesSent = key;
    for (const c of m.clients) this.send(c, { t: 'series', s: m.series });
  }

  // ─────────────────────────────── profil (Node) ───────────────────────────────

  /** Profilul unui personaj (creat la prima intrare). */
  loadProfile(charId: string, name: string): Profile {
    const store = this.opts.profiles!;
    let p = store.get(charId);
    if (!p) { p = newProfile(charId, sanitizeName(name)); p.updatedAt = Date.now(); store.put(p); }
    return normalizeProfile(p);
  }

  private subscribe(c: Client, charId: string) {
    if (c.profileChar && c.profileChar !== charId) this.unsubscribe(c);
    c.profileChar = charId;
    let set = this.subs.get(charId);
    if (!set) this.subs.set(charId, set = new Set());
    set.add(c);
  }

  private unsubscribe(c: Client) {
    if (!c.profileChar) return;
    const set = this.subs.get(c.profileChar);
    set?.delete(c);
    if (set && !set.size) this.subs.delete(c.profileChar);
    c.profileChar = null;
  }

  private sendToChar(charId: string, msg: S2C, except?: Client) {
    for (const c of this.subs.get(charId) ?? []) if (c !== except) this.send(c, msg);
  }

  /** Personajul e într-o expediție în curs (nu e permis rebornul). */
  inExpedition(charId: string): boolean {
    for (const m of this.matches.values()) if (!m.world.over && m.world.phase !== 'hub' && m.members.some(x => x.charId === charId)) return true;
    return false;
  }

  /** Echipamentul / runele se aplică la următoarea expediție: membrii își reiau loadout-ul din profil la restart. */
  private refreshLoadout(mem: Member) {
    const store = this.opts.profiles;
    if (!store) return;
    const p = store.get(mem.charId);
    if (p) this.syncMember(mem, p);
  }

  /** Reîmprospătează ce știe serverul despre membru din profilul lui (loadout, preferințe, deblocări). */
  private syncMember(mem: Member, p: Profile) {
    mem.loadout = loadoutOf(p); mem.botPrefs = { ...p.botPrefs };
    mem.unlocks = p.unlocks; mem.played = hasPlayed(p); mem.firstDrop = p.claimed.includes(firstDropId(p.charId));
  }

  /** Echipamentul / magiile / evoluțiile se aplică LIVE jucătorului din partidă (și în expediție, și în piață). */
  private pushLoadout(charId: string, p: Profile) {
    for (const m of this.matches.values()) for (const mem of m.members) {
      if (mem.charId !== charId) continue;
      this.syncMember(mem, p);
      m.world.applyLoadout(mem.pid, mem.loadout);
    }
  }

  /** Preferințele botului se aplică imediat jucătorului din partidă. */
  private applyPrefsLive(charId: string, prefs: BotPrefs) {
    for (const m of this.matches.values()) for (const mem of m.members) {
      if (mem.charId !== charId) continue;
      mem.botPrefs = { ...prefs };
      const p = m.world.player(mem.pid);
      if (p) p.botPrefs = { ...prefs };
    }
  }

  private onProfile(c: Client, msg: Extract<C2S, { t: 'profile' }>) {
    const rq = typeof msg.rq === 'number' ? msg.rq : undefined;
    const store = this.opts.profiles;
    if (!store) {
      // Fără stocare (gazda room / solo în browser): doar rezumatul nou al profilului, pentru expediția următoare.
      if (msg.op !== 'sync' || !c.member || c.member.conn !== c) return;
      const pf = sanitizeSummary(msg.pf);
      if (!pf) return;
      c.member.loadout = loadoutFromSummary(pf);
      Object.assign(c.member, { unlocks: pf.unlocks, played: pf.played, firstDrop: pf.firstDrop });
      this.applyPrefsLiveMember(c.match!, c.member, pf.prefs);
      c.match!.world.applyLoadout(c.member.pid, c.member.loadout);
      return;
    }
    if (msg.op === 'load') {
      const charId = String(msg.charId || '').slice(0, 64);
      if (!charId) return this.send(c, { t: 'profile', p: null, rq, error: 'Identitate lipsă.' });
      this.subscribe(c, charId);
      return this.send(c, { t: 'profile', p: this.loadProfile(charId, String(msg.name ?? '')), rq });
    }
    const charId = c.profileChar ?? (c.member && c.member.conn === c ? c.member.charId : null);
    if (!charId) return this.send(c, { t: 'profile', p: null, rq, error: 'Profilul nu e încărcat.' });
    const p0 = this.loadProfile(charId, '');
    let p = p0, applied = true, error: string | undefined;
    switch (msg.op) {
      case 'equip': case 'unequip': case 'buy': case 'sell': case 'skills': case 'evolution': case 'choice': case 'pursuit': {
        if (!(PROFILE_OPS as readonly string[]).includes(msg.op)) break;
        const r = applyOp(p0, msg.op, msg as Record<string, unknown>);
        p = r.profile; applied = r.applied; error = r.error;
        break;
      }
      case 'prefs': {
        p = { ...structuredClone(p0), botPrefs: sanitizePrefs(msg.prefs, p0.botPrefs), updatedAt: Date.now() };
        this.applyPrefsLive(charId, p.botPrefs);
        break;
      }
      case 'name': p = { ...structuredClone(p0), name: sanitizeName(msg.name), updatedAt: Date.now() }; break;
      case 'fastXp': p = { ...structuredClone(p0), fastXp: msg.on === true, updatedAt: Date.now() }; break;
      case 'reborn': {
        const requestId = String(msg.requestId ?? '').slice(0, 80);
        if (!requestId) { applied = false; error = 'Cerere fără id.'; break; }
        if (p0.rebornRequests.includes(requestId)) { applied = false; break; } // repetată: deja aplicată
        if (this.inExpedition(charId)) { applied = false; error = 'Rebornul se face doar în refugiu, nu în timpul unei expediții.'; break; }
        const rune = msg.rune === 'chain_bolt' || msg.rune === 'explosive_seal' ? msg.rune as RuneId : null;
        const r = doReborn(p0, rune, requestId);
        p = r.profile; applied = r.applied; error = r.error;
        if (r.applied) this.opts.log?.(`reborn ${charId}: treapta ${p.rebirths}, runa permanentă ${p.permanentRunes.join('+')}`);
        break;
      }
      default: return this.send(c, { t: 'profile', p: p0, rq, applied: false, error: 'Operație necunoscută.' });
    }
    if (applied && p !== p0) { store.put(p); this.pushLoadout(charId, p); }
    this.send(c, { t: 'profile', p, rq, applied, ...(error ? { error } : {}) });
    if (applied) this.sendToChar(charId, { t: 'profile', p }, c);
  }

  private applyPrefsLiveMember(m: Match, mem: Member, prefs: BotPrefs) {
    mem.botPrefs = { ...prefs };
    const p = m.world.player(mem.pid);
    if (p) p.botPrefs = { ...prefs };
  }

  private onDebug(m: Match, mem: Member, op: string, arg: unknown) {
    if (this.opts.allowDebug === false) return;
    const w = m.world;
    const p = w.player(mem.pid);
    switch (op) {
      case 'skipTo': w.debugSkipTo(String(arg)); break;
      case 'god': {
        const on = arg !== false;
        for (const q of (arg === 'all' ? w.players : p ? [p] : [])) { q.hero.maxHp = on ? 99999 : 100; q.hero.hp = q.hero.maxHp; }
        break;
      }
      case 'clear': w.enemies = []; w.projectiles = []; break;
      case 'spawn': {
        const a = (arg ?? {}) as { kind?: string; x?: number; y?: number; passive?: boolean };
        const kind = (['dummy', 'grunt', 'riveter'] as const).find(k => k === a.kind) ?? 'grunt';
        const e = w.spawnEnemy(kind, { x: finite(a.x), y: finite(a.y, 200) });
        if (a.passive) { e.ai.cd = 1e6; e.light = false; e.maxHp = e.hp = Math.max(e.maxHp, 400); }
        break;
      }
    }
  }
}

/** Alegeri per jucător cerute de client (`act`); serverul pune mereu pid-ul expeditorului, nu al altcuiva. */
type W = Record<string, (...a: unknown[]) => unknown>;
const ACTS: Record<string, (w: World, pid: string, args: (string | number | boolean)[]) => void> = {
  chooseMod: (w, pid, [mod]) => { if (mod === 'split_hook' || mod === 'ember_chain') w.chooseMod(mod as ModId, pid); },
  chooseRune: (w, pid, [rune]) => { if (typeof rune === 'string') (w as unknown as W).chooseRune?.(pid, rune); },
  setMode: (w, pid, [mode]) => { if (typeof mode === 'string') (w as unknown as W).setMode?.(pid, mode); },
};

function nowS() {
  return (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
}

export { emptyInput };
