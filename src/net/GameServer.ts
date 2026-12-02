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
import { DEFAULT_BOT_PREFS, NO_GEAR, type BotPrefs, type ControlMode, type InputState, type ModId, type PlayerLoadout, type RuneId } from '../sim/types';
import {
  applyReward, buildReward, equip as equipItem, loadoutOf, newProfile, normalizeProfile, reborn as doReborn, unequip as unequipSlot,
  type ItemSlot, type Profile,
} from '../profile/progression';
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
}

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
  }

  collectEvents() {
    const evs = this.world.drainEvents();
    if (!evs.length) return;
    const enc = evs.map(e => { const n = ++this.evN; return { n, enc: this.enc.encodeEvent(e, n) }; });
    for (const c of this.clients) c.evQueue.push(...enc);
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
      m.collectEvents();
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
      const important = new Set(['phase', 'message', 'kill', 'modChosen', 'heroHurt', 'pickup', 'playerJoined']);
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
        const act = ACTS[fn];
        if (act && ACT_WHITELIST.includes(fn)) { try { act(m.world, mem.pid, args); } catch { /* argument invalid: ignorat */ } }
        return;
      }
      case 'series': return this.onSeries(m, mem, msg);
      case 'restart': {
        // Oricare jucător poate cere restart după final; în timpul luptei doar dacă e singur în partidă.
        if (!(m.world.over || m.members.length === 1)) return;
        const s = m.series;
        if (s.active && m.pauseLeft >= 0) { this.nextInSeries(m); return; } // pauza de pradă: pornește acum
        if (s.ended) m.series = defaultSeries();
        else if (s.active) { s.index = Math.min(s.total, s.index + 1); }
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
    const store = this.opts.profiles;
    if (store) {
      const prof = this.loadProfile(charId, name);
      loadout = loadoutOf(prof); botPrefs = { ...prof.botPrefs };
      this.subscribe(c, charId);
    } else {
      const pf = sanitizeSummary(msg.pf);
      if (pf) { loadout = loadoutFromSummary(pf); botPrefs = pf.prefs; }
    }
    let mem = m.members.find(x => x.charId === charId);
    if (mem) {
      // Reconectare: același erou. O conexiune veche a aceluiași personaj e înlocuită.
      if (mem.conn && mem.conn !== c) { const old = mem.conn; old.member = null; old.match = null; m.clients.delete(old); this.fail(old, 'closed', 'Ai intrat din altă fereastră.'); }
      mem.name = name;
      m.world.addPlayer(mem.pid, name);
    } else {
      if (m.members.length >= m.maxPlayers) {
        return this.fail(c, 'full', m.solo ? 'Partida e solo.' : `Partida ${m.code} e plină (maximum ${MAX_PLAYERS} jucători).`);
      }
      mem = {
        pid: m.nextPid(), charId, name, conn: null, leftAt: 0, move: { x: 0, y: 0 }, aim: { x: 0, y: 0 },
        lastSeq: 0, counters: {}, pending: {}, flags: {}, loadout, botPrefs, mode: 'manual',
      };
      m.members.push(mem);
      if (m.world.over) this.restartMatch(m);
      else { const p = m.world.addPlayer(mem.pid, name, loadout); p.botPrefs = { ...botPrefs }; }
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
