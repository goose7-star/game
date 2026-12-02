// Transporturile clientului (Nexus) — toate cu aceeași interfață ClientTransport:
//   local  — în proces, latență zero (solo, gazda „room”, teste)
//   ws     — WebSocket către serverul Node (server/index.ts)
//   room   — capabilitatea `room` a paginii publicate pe claude.ai: browserul GAZDEI rulează GameServer;
//            oaspetele trimite input-ul prin presence, gazda trimite snapshot-urile prin emit (stare absolută)
//   bc     — exact același cod ca „room”, dar peste un BroadcastChannel local (testare cu două file)
import type { GameServer, ServerConn } from './GameServer';
import { PROTOCOL_VERSION, type C2S, type S2C, type WireSnapshot } from './protocol';
import { jsonBytes } from './snapshot';

export type TransportKind = 'local' | 'ws' | 'room' | 'bc';

export interface ClientTransport {
  kind: TransportKind;
  send(msg: C2S): void;
  /** Setate de Session. */
  onMessage: (msg: S2C) => void;
  onClose: (reason: string) => void;
  close(): void;
  /** Întârzierea de interpolare recomandată (s) și intervalul minim între input-uri (s). */
  interpDelay: number;
  inputInterval: number;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ───────────────────────────────────────── local ─────────────────────────────────────────

/** Conexiune în proces la un GameServer. Mesajele trec prin JSON (ca pe fir), sincron. */
export function localTransport(server: GameServer, opts: Partial<ServerConn> = {}): ClientTransport {
  let closed = false;
  const t: ClientTransport = {
    kind: 'local', interpDelay: 1 / 30 + 0.005, inputInterval: 0,
    onMessage: () => {}, onClose: () => {},
    send: msg => { if (!closed) handle.receive(clone(msg)); },
    close: () => { if (closed) return; closed = true; handle.close(); },
  };
  const handle = server.connect({
    snapEvery: 1, reliable: true, ...opts,
    send: msg => { if (!closed) t.onMessage(clone(msg)); },
    close: () => { if (!closed) { closed = true; t.onClose('closed'); } },
  });
  return t;
}

// ───────────────────────────────────────── WebSocket ─────────────────────────────────────────

export function wsTransport(url: string, timeoutMs = 6000): Promise<ClientTransport> {
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch (e) { reject(new Error('Adresă de server invalidă.')); return; }
    let open = false, closed = false;
    const t: ClientTransport = {
      kind: 'ws', interpDelay: 0.1, inputInterval: 1 / 30,
      onMessage: () => {}, onClose: () => {},
      send: msg => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); },
      close: () => { closed = true; try { ws.close(); } catch { /* ignorat */ } },
    };
    const timer = setTimeout(() => { if (!open) { try { ws.close(); } catch { /* ignorat */ } reject(new Error('Serverul nu răspunde.')); } }, timeoutMs);
    ws.onopen = () => { open = true; clearTimeout(timer); resolve(t); };
    ws.onmessage = ev => { try { t.onMessage(JSON.parse(String(ev.data))); } catch { /* mesaj stricat */ } };
    ws.onerror = () => { if (!open) { clearTimeout(timer); reject(new Error('Nu mă pot conecta la server.')); } };
    ws.onclose = () => { if (open && !closed) t.onClose('ws-closed'); };
  });
}

// ───────────────────────────────────────── room (forma API-ului) ─────────────────────────────────────────

/** Subsetul din API-ul `room` folosit aici (aceeași formă pentru claude.ai și BroadcastChannel). */
export interface RoomPeer { peer: string; isMe: boolean; sameTab: boolean; kind?: string; presence: Readonly<Record<string, unknown>> }
export interface RoomMsg { peer: string; sameTab: boolean; topic: string; data?: unknown }
export interface NamedRoomLike {
  emit(topic: string, data?: unknown): Promise<void>;
  on(topic: string, fn: (m: RoomMsg) => void, onError?: (e: { code: string; message: string }) => void): () => void;
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): readonly RoomPeer[];
  onPeers(fn: (c: { peers: readonly RoomPeer[]; joined: readonly RoomPeer[]; left: readonly RoomPeer[]; updated: readonly RoomPeer[] }) => void, onError?: (e: { code: string; message: string }) => void): () => void;
  leave(): Promise<void>;
}
export interface RoomApiLike { join(name: string): Promise<NamedRoomLike> }

export const roomName = (code: string) => 'cdf-' + code.toLowerCase();
const ROOM_MAX = 3900;

type Obj = Record<string, unknown>;

/**
 * Gazda: ține GameServer-ul local și face legătura cu oaspeții din cameră.
 * Oaspete → gazdă: presence.cdf = { code, c: charId, n: nume, pf: rezumatul profilului, h: nonce, i: input,
 *                   md/act/rs/dbg: [seq, …], x: [[seq, mesaj], …] (series / profile sync), pg }
 * Gazdă → oaspete: emit('s', snapshot) și emit('m', { to: peer, m: mesaj }); dacă emit e interzis pentru
 * nivelul de acces al gazdei, aceleași date merg în presence.cdf.s / presence.cdf.mail.
 */
export class RoomHost {
  private room: NamedRoomLike | null = null;
  private guests = new Map<string, { handle: ReturnType<GameServer['connect']>; seen: Record<string, unknown>; closed: boolean }>();
  private emitOk = true;
  private hostState: Obj = {};
  private mailN = 0;
  private mailHoldUntil = 0;
  private unsub: (() => void)[] = [];

  constructor(private server: GameServer, private api: RoomApiLike, public code: string) {}

  async start() {
    this.room = await this.api.join(roomName(this.code));
    this.hostState = { host: 1, code: this.code, v: PROTOCOL_VERSION };
    await this.pushPresence();
    this.unsub.push(this.room.onPeers(c => this.sync(c.peers)));
  }

  private pushPresence() {
    return this.room?.presence({ cdf: this.hostState }).catch(() => {}) ?? Promise.resolve();
  }

  private out(peer: string, msg: S2C) {
    const r = this.room;
    if (!r) return;
    if (msg.t === 's') {
      if (this.emitOk) r.emit('s', msg).catch(e => this.emitFailed(e, peer, msg));
      else {
        // Varianta presence (max 4 KiB în total): mesajele directe au prioritate ~300 ms, apoi expiră după 1 s.
        const now = Date.now();
        if (now < this.mailHoldUntil) return;
        const mail: Obj = {};
        for (const [p, list] of Object.entries((this.hostState.mail as Obj) ?? {})) {
          const fresh = (list as Obj[]).filter(d => now - (d.at as number) < 1000);
          if (fresh.length) mail[p] = fresh;
        }
        this.hostState = { ...this.hostState, s: msg, mail };
        if (jsonBytes({ cdf: this.hostState }) > 4000) this.hostState = { ...this.hostState, mail: {} };
        if (jsonBytes({ cdf: this.hostState }) <= 4000) this.pushPresence();
      }
    } else {
      const data = { to: peer, n: ++this.mailN, m: msg };
      if (this.emitOk) r.emit('m', data).catch(e => this.emitFailed(e, peer, msg));
      else this.mail(peer, data);
    }
  }

  private mail(peer: string, data: Obj) {
    // Ultimele 6 mesaje per oaspete (n crescător); oaspetele le procesează pe cele noi, în ordine.
    const prev = (((this.hostState.mail as Obj) ?? {})[peer] as Obj[] | undefined) ?? [];
    const mail = { ...((this.hostState.mail as Obj) ?? {}), [peer]: [...prev, { ...data, at: Date.now() }].slice(-6) };
    this.hostState = { ...this.hostState, mail };
    delete this.hostState.s;
    const list = (this.hostState.mail as Obj)[peer] as Obj[];
    while (list.length > 1 && jsonBytes({ cdf: this.hostState }) > 4000) list.shift();
    this.mailHoldUntil = Date.now() + 300;
    this.pushPresence();
  }

  private emitFailed(e: unknown, peer: string, msg: S2C) {
    if ((e as { code?: string })?.code === 'not_permitted') {
      this.emitOk = false; // nivelul de acces nu permite emit: trecem pe presence
      if (msg.t !== 's') this.mail(peer, { to: peer, n: ++this.mailN, m: msg });
    }
  }

  private sync(peers: readonly RoomPeer[]) {
    const present = new Set<string>();
    for (const p of peers) {
      if (p.sameTab || p.kind === 'agent') continue;
      const st = p.presence?.cdf as Obj | undefined;
      if (!st || typeof st !== 'object' || st.host || st.code !== this.code) continue;
      present.add(p.peer);
      let g = this.guests.get(p.peer);
      if (!g) {
        const peer = p.peer;
        const entry = { handle: null as unknown as ReturnType<GameServer['connect']>, seen: {} as Record<string, unknown>, closed: false };
        entry.handle = this.server.connect({
          snapEvery: 3, reliable: false, maxBytes: ROOM_MAX,
          send: msg => this.out(peer, msg),
          close: () => { entry.closed = true; },
        });
        this.guests.set(peer, entry);
        g = entry;
      }
      if (g.closed) continue;
      const seen = g.seen;
      const changed = (k: string) => { const v = JSON.stringify(st[k] ?? null); if (seen[k] === v) return false; seen[k] = v; return st[k] != null; };
      if (changed('h')) g.handle.receive({ t: 'hello', v: st.v ?? PROTOCOL_VERSION, charId: st.c, name: st.n, mode: 'join', code: this.code, pf: st.pf });
      if (changed('i')) g.handle.receive({ t: 'i', ...(st.i as Obj) });
      if (changed('md')) { const a = st.md as unknown[]; g.handle.receive({ t: 'mod', mod: a[1] }); }
      if (changed('act') && Array.isArray(st.act)) {
        // Coadă scurtă [[seq, fn, args], …]: se aplică doar intrările noi, în ordine.
        const last = (seen.actSeq as number) ?? 0;
        for (const a of st.act as unknown[][]) if (Array.isArray(a) && typeof a[0] === 'number' && a[0] > last) { seen.actSeq = a[0]; g.handle.receive({ t: 'act', fn: a[1], args: a[2] }); }
      }
      if (changed('x') && Array.isArray(st.x)) {
        // Coadă scurtă de mesaje (serie, rezumat de profil) — înaintea restartului, ca echipamentul nou să intre în expediție.
        const last = (seen.xSeq as number) ?? 0;
        for (const a of st.x as unknown[][]) {
          if (!Array.isArray(a) || typeof a[0] !== 'number' || a[0] <= last) continue;
          seen.xSeq = a[0];
          const m = a[1] as Obj | null;
          if (m && (m.t === 'series' || m.t === 'profile')) g.handle.receive(m);
        }
      }
      if (changed('rs')) g.handle.receive({ t: 'restart' });
      if (changed('dbg')) { const a = st.dbg as unknown[]; g.handle.receive({ t: 'debug', op: a[1], arg: a[2] }); }
      if (changed('pg')) g.handle.receive({ t: 'ping', ts: st.pg });
    }
    for (const [peer, g] of this.guests) {
      if (!present.has(peer)) { g.handle.close(); this.guests.delete(peer); }
    }
  }

  async stop() {
    for (const u of this.unsub) u();
    for (const g of this.guests.values()) g.handle.close();
    this.guests.clear();
    try { await this.room?.leave(); } catch { /* ignorat */ }
    this.room = null;
  }
}

/** Oaspetele: transport peste cameră. Mesajele C2S devin câmpuri în presence.cdf. */
export async function roomGuestTransport(api: RoomApiLike, code: string, kind: 'room' | 'bc' = 'room', hostWaitMs = 8000): Promise<ClientTransport> {
  const room = await api.join(roomName(code));
  const st: Obj = { code, v: PROTOCOL_VERSION };
  let seq = 0, closed = false, hostPeer: string | null = null, lastMailN = -1, lastHostSnapK = -1;
  const unsub: (() => void)[] = [];
  const myPeer = () => room.peers().find(p => p.sameTab)?.peer ?? null;

  const t: ClientTransport = {
    kind, interpDelay: 0.15, inputInterval: 1 / 20,
    onMessage: () => {}, onClose: () => {},
    send: msg => {
      if (closed) return;
      switch (msg.t) {
        case 'hello': st.c = msg.charId; st.n = msg.name; st.v = msg.v; st.pf = msg.pf ?? null; st.h = Math.random().toString(36).slice(2, 8); break;
        case 'series': case 'profile': st.x = [...((st.x as unknown[]) ?? []), [++seq, msg]].slice(-4); break;
        case 'i': { const { t: _t, ...rest } = msg; st.i = rest; break; }
        case 'mod': st.md = [++seq, msg.mod]; break;
        case 'act': st.act = [...((st.act as unknown[]) ?? []), [++seq, msg.fn, msg.args]].slice(-4); break;
        case 'restart': st.rs = ++seq; break;
        case 'debug': st.dbg = [++seq, msg.op, msg.arg ?? null]; break;
        case 'ping': st.pg = msg.ts; break;
        case 'bye': room.presence({ cdf: null }).catch(() => {}); return;
      }
      room.presence({ cdf: { ...st } }).catch(() => {});
    },
    close: () => {
      if (closed) return;
      closed = true;
      for (const u of unsub) u();
      room.presence({ cdf: null }).catch(() => {}).finally(() => room.leave().catch(() => {}));
    },
  };

  const deliverSnap = (s: WireSnapshot) => {
    if (typeof s?.k !== 'number') return;
    const key = s.g * 1e9 + s.k;
    if (key <= lastHostSnapK) return;
    lastHostSnapK = key;
    t.onMessage(s as S2C);
  };
  const isHost = (peer: string) => {
    const p = room.peers().find(q => q.peer === peer);
    const c = p?.presence?.cdf as Obj | undefined;
    return !!c && !!c.host && c.code === code;
  };

  unsub.push(room.on('s', m => { if (!closed && isHost(m.peer)) deliverSnap(m.data as WireSnapshot); }));
  unsub.push(room.on('m', m => {
    const d = m.data as Obj;
    if (closed || !d || d.to !== myPeer() || !isHost(m.peer)) return;
    if (typeof d.n === 'number') { if (d.n <= lastMailN) return; lastMailN = d.n; }
    t.onMessage(d.m as S2C);
  }));
  unsub.push(room.onPeers(c => {
    if (closed) return;
    const host = c.peers.find(p => { const x = p.presence?.cdf as Obj | undefined; return !p.sameTab && !!x && !!x.host && x.code === code; });
    if (host) {
      hostPeer = host.peer;
      // Variantă fără emit: snapshot-ul și mesajele vin în presence-ul gazdei.
      const hc = host.presence.cdf as Obj;
      if (hc.s) deliverSnap(hc.s as WireSnapshot);
      const mail = (hc.mail as Obj | undefined)?.[myPeer() ?? ''] as Obj[] | undefined;
      if (Array.isArray(mail)) for (const d of mail) if (d && typeof d.n === 'number' && d.n > lastMailN) { lastMailN = d.n; t.onMessage(d.m as S2C); }
    } else if (hostPeer && c.left.some(p => p.peer === hostPeer)) {
      hostPeer = null;
      t.onClose('host-left');
    }
  }));

  // Așteptăm gazda (apare în peers în primele secunde).
  const start = Date.now();
  while (!closed && Date.now() - start < hostWaitMs) {
    if (room.peers().some(p => { const x = p.presence?.cdf as Obj | undefined; return !p.sameTab && !!x && !!x.host && x.code === code; })) return t;
    await new Promise(r => setTimeout(r, 100));
  }
  t.close();
  throw new Error(`Nu există nicio partidă deschisă cu codul „${code}” (gazda nu e conectată).`);
}

// ───────────────────────────────────────── BroadcastChannel (aceeași formă ca room) ─────────────────────────────────────────

/** O „cameră” locală peste BroadcastChannel, cu forma API-ului `room` (doar pentru testare în mai multe file). */
export function broadcastRoomApi(): RoomApiLike {
  return { join: async (name: string) => new BcRoom(name) };
}

type BcPeer = RoomPeer & { by: null; guest: false; updatedAt: number };

class BcRoom implements NamedRoomLike {
  private ch: BroadcastChannel;
  private me = Math.random().toString(36).slice(2, 12);
  private mine: Record<string, unknown> = {};
  private others = new Map<string, { presence: Record<string, unknown>; seen: number; updatedAt: number }>();
  private topicFns = new Map<string, Set<(m: RoomMsg) => void>>();
  private peerFns = new Set<(c: Parameters<Parameters<NamedRoomLike['onPeers']>[0]>[0]) => void>();
  private snapshot: BcPeer[] = [];
  private prevSnap = new Map<string, BcPeer>();
  private notifyQueued = false;
  private timer: ReturnType<typeof setInterval>;
  private left = false;

  constructor(name: string) {
    this.ch = new BroadcastChannel('cdf-bcroom-' + name);
    this.ch.onmessage = ev => this.onMsg(ev.data);
    this.post({ k: 'hi' });
    this.post({ k: 'pres', presence: this.mine });
    this.timer = setInterval(() => {
      this.post({ k: 'pres', presence: this.mine, keep: 1 });
      const now = Date.now();
      let ch = false;
      for (const [p, o] of this.others) if (now - o.seen > 4000) { this.others.delete(p); ch = true; }
      if (ch) this.queueNotify();
    }, 1000);
    this.snapshot = this.rebuild();
    this.prevSnap = new Map(this.snapshot.map(x => [x.peer, x]));
  }

  private post(m: Record<string, unknown>) { if (!this.left) this.ch.postMessage({ ...m, from: this.me }); }

  private onMsg(m: { k: string; from: string; topic?: string; data?: unknown; presence?: Record<string, unknown>; keep?: number }) {
    if (!m || m.from === this.me || this.left) return;
    if (m.k === 'hi') { this.post({ k: 'pres', presence: this.mine }); return; }
    if (m.k === 'bye') { if (this.others.delete(m.from)) this.queueNotify(); return; }
    if (m.k === 'pres') {
      const ex = this.others.get(m.from);
      const now = Date.now();
      const changed = !ex || JSON.stringify(ex.presence) !== JSON.stringify(m.presence);
      this.others.set(m.from, { presence: m.presence ?? {}, seen: now, updatedAt: changed ? now : ex!.updatedAt });
      if (changed) this.queueNotify();
      return;
    }
    if (m.k === 'emit' && m.topic) {
      if (!this.others.has(m.from)) { this.others.set(m.from, { presence: {}, seen: Date.now(), updatedAt: Date.now() }); this.queueNotify(); }
      const msg: RoomMsg = { peer: m.from, sameTab: false, topic: m.topic, data: m.data };
      for (const fn of this.topicFns.get(m.topic) ?? []) fn(msg);
    }
  }

  private rebuild() {
    const peers: BcPeer[] = [];
    const mk = (peer: string, presence: Record<string, unknown>, updatedAt: number, me: boolean): BcPeer => {
      const prev = this.prevSnap.get(peer);
      if (prev && prev.presence === presence) return prev;
      return Object.freeze({ peer, isMe: me, sameTab: me, kind: 'viewer', guest: false, by: null, presence, updatedAt }) as BcPeer;
    };
    peers.push(mk(this.me, this.mine, Date.now(), true));
    for (const [p, o] of this.others) peers.push(mk(p, o.presence, o.updatedAt, false));
    return peers;
  }

  private queueNotify() {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    setTimeout(() => {
      this.notifyQueued = false;
      if (this.left) return;
      const next = this.rebuild();
      const nextMap = new Map(next.map(p => [p.peer, p]));
      const joined = next.filter(p => !this.prevSnap.has(p.peer));
      const updated = next.filter(p => this.prevSnap.has(p.peer) && this.prevSnap.get(p.peer) !== p);
      const left = [...this.prevSnap.values()].filter(p => !nextMap.has(p.peer));
      this.snapshot = Object.freeze(next) as BcPeer[];
      this.prevSnap = nextMap;
      if (!joined.length && !updated.length && !left.length) return;
      for (const fn of this.peerFns) fn({ peers: this.snapshot, joined, left, updated });
    }, 0);
  }

  emit(topic: string, data?: unknown): Promise<void> {
    if (jsonBytes(data ?? null) > 4096) return Promise.reject({ code: 'invalid_argument', message: 'data peste 4 KiB' });
    this.post({ k: 'emit', topic, data });
    const msg: RoomMsg = { peer: this.me, sameTab: true, topic, data };
    setTimeout(() => { for (const fn of this.topicFns.get(topic) ?? []) fn(msg); }, 0);
    return Promise.resolve();
  }

  on(topic: string, fn: (m: RoomMsg) => void) {
    if (!this.topicFns.has(topic)) this.topicFns.set(topic, new Set());
    this.topicFns.get(topic)!.add(fn);
    return () => { this.topicFns.get(topic)?.delete(fn); };
  }

  presence(patch: Record<string, unknown>): Promise<void> {
    const next: Record<string, unknown> = { ...this.mine };
    for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v; }
    if (jsonBytes(next) > 4096) return Promise.reject({ code: 'invalid_argument', message: 'presence peste 4 KiB' });
    this.mine = next;
    this.post({ k: 'pres', presence: this.mine });
    this.queueNotify();
    return Promise.resolve();
  }

  peers() { return this.snapshot; }

  onPeers(fn: Parameters<NamedRoomLike['onPeers']>[0]) {
    this.peerFns.add(fn);
    // Prima livrare: toată camera ca „joined”.
    setTimeout(() => { if (this.peerFns.has(fn)) { const p = this.rebuild(); this.snapshot = p; this.prevSnap = new Map(p.map(x => [x.peer, x])); fn({ peers: p, joined: p, left: [], updated: [] }); } }, 0);
    return () => { this.peerFns.delete(fn); };
  }

  async leave() {
    if (this.left) return;
    this.post({ k: 'bye' });
    this.left = true;
    clearInterval(this.timer);
    this.ch.close();
  }
}
