// Sesiunea clientului (Nexus): alege transportul, face „hello”, ține WorldView-ul și trimite input-ul.
// GameScene vorbește doar cu Session; nu știe dacă serverul e în proces, în Node sau în browserul gazdei.
import type { InputState, ModId } from '../sim/types';
import { GameServer } from './GameServer';
import { PROTOCOL_VERSION, RECONNECT_GRACE_S, countPresses, encodeInput, type C2S, type HelloMode, type S2C, type WireSnapshot } from './protocol';
import { WorldView } from './snapshot';
import { ClientProfileService, memoryBackend, type ProfileSink } from '../profile/clients';
import type { ProfileService, SeriesState } from '../profile/service';
import {
  RoomHost, broadcastRoomApi, localTransport, roomGuestTransport, wsTransport,
  type ClientTransport, type RoomApiLike, type TransportKind,
} from './transport';

export type NetChoice = { kind: 'ws'; url: string } | { kind: 'room'; api: RoomApiLike } | { kind: 'bc'; api: RoomApiLike };

/**
 * Alegerea rețelei pentru partide cu prieteni:
 *  1. `?server=ws://…` în URL sau pagina servită de serverul Node (meta cdf-ws) → WebSocket
 *  2. `window.claude.use('room')` răspunde (pagina publicată pe claude.ai) → room
 *  3. altfel BroadcastChannel (doar file din același browser — testare locală)
 */
export async function detectNet(): Promise<NetChoice> {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('server') : null;
  if (q) return { kind: 'ws', url: q };
  if (typeof document !== 'undefined' && document.querySelector('meta[name="cdf-ws"]')) {
    return { kind: 'ws', url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` };
  }
  try {
    const c = (globalThis as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
    if (c?.use) {
      const room = await Promise.race([c.use('room'), new Promise(r => setTimeout(() => r(null), 11000))]);
      if (room) return { kind: 'room', api: room as RoomApiLike };
    }
  } catch { /* indisponibil */ }
  return { kind: 'bc', api: broadcastRoomApi() };
}

export interface SessionOptions {
  mode: HelloMode;
  code?: string;
  name: string;
  charId: string;
  /** Rețeaua pentru create/join (solo e mereu în proces). */
  net?: NetChoice;
  /** Doar pentru teste: un GameServer existent la care clientul se conectează în proces. */
  server?: GameServer;
  /** Profilul jucătorului (încărcat înainte). Lipsă = profil temporar în memorie, fără recompense (fundalul titlului). */
  profile?: ProfileSink;
  /** Solo pe serverul Node (profil autoritar pe server) în loc de server în proces. Implicit: da, când net e ws. */
  soloOnServer?: boolean;
}

export type SessionStatus = 'connecting' | 'playing' | 'reconnecting' | 'closed';

export class Session {
  view: WorldView;
  pid = '';
  code = '';
  slot = 0;
  solo = false;
  status: SessionStatus = 'connecting';
  /** Mesaj lizibil (română) când sesiunea s-a închis sau se reconectează. */
  note = '';
  rtt = 0;
  /** GameServer-ul local (solo sau gazdă room/bc) — autoritar pentru partida asta. */
  server: GameServer | null = null;
  host: RoomHost | null = null;
  kind: TransportKind;
  onChange: (() => void) | null = null;
  /** Seria de expediții a partidei (decisă de server); null până la primul mesaj. */
  series: SeriesState | null = null;
  readonly profileService: ProfileService;
  private sink: ProfileSink | null;
  private unsubProfile: (() => void) | null = null;

  private t: ClientTransport;
  private seq = 0;
  private counters: Record<string, number> = {};
  private lastSent = { mx: 0, my: 0, ax: 0, ay: 0, at: -1, c: '' , f: '' };
  private clock = 0;
  private lastPing = 0;
  private ownsTicking = false;
  private reconnectUntil = 0;
  private reconnecting = false;
  private welcomeWait: { resolve: () => void; reject: (e: Error) => void } | null = null;

  private constructor(t: ClientTransport, private opts: SessionOptions) {
    this.t = t;
    this.kind = t.kind;
    this.view = new WorldView(t.interpDelay);
    this.sink = opts.profile ?? null;
    this.profileService = opts.profile ?? new ClientProfileService(memoryBackend());
    this.bind(t);
    // startExpedition din profil (fereastra porții) = act către serverul de partidă.
    this.sink?.setLauncher((d, df, n) => this.startExpedition(d, df, n));
    // Profil la client (room / solo local): rezumatul nou (echipament, prefs) ajunge la gazdă pentru expediția următoare.
    if (this.sink && this.sink.authority === 'client') {
      this.unsubProfile = this.sink.onChange(() => {
        const pf = this.sink!.summary();
        if (pf && this.status === 'playing') this.send({ t: 'profile', op: 'sync', pf });
      });
    }
  }

  /** Deschide o sesiune și așteaptă „welcome”. Aruncă Error cu mesaj în română. */
  static async open(opts: SessionOptions): Promise<Session> {
    let server: GameServer | null = opts.server ?? null;
    let host: RoomHost | null = null;
    let t: ClientTransport;
    let owns = false;
    let mode = opts.mode, code = opts.code;
    if (opts.server) {
      t = localTransport(opts.server);
    } else if (opts.mode === 'solo' && opts.net?.kind === 'ws' && opts.soloOnServer !== false) {
      t = await wsTransport(opts.net.url);
    } else if (opts.mode === 'solo') {
      server = new GameServer();
      t = localTransport(server);
      owns = true;
    } else {
      const net = opts.net ?? await detectNet();
      if (net.kind === 'ws') {
        t = await wsTransport(net.url);
      } else if (opts.mode === 'create') {
        // Gazda: GameServer în acest browser; oaspeții vin prin cameră.
        server = new GameServer();
        const m = server.createMatch(opts.code);
        host = new RoomHost(server, net.api, m.code);
        await host.start();
        server.start(); // setInterval: continuă și când fila e în fundal (rAF s-ar opri)
        t = localTransport(server, { snapEvery: 1 });
        mode = 'join'; code = m.code;
      } else {
        t = await roomGuestTransport(net.api, opts.code ?? '', net.kind);
      }
    }
    const s = new Session(t, { ...opts, mode, code });
    s.server = server; s.host = host; s.ownsTicking = owns;
    await s.hello();
    return s;
  }

  private bind(t: ClientTransport) {
    t.onMessage = msg => this.onMessage(msg);
    t.onClose = reason => this.onTransportClose(reason);
  }

  private hello(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.welcomeWait = null; reject(new Error('Serverul nu a răspuns la timp.')); }, 10000);
      this.welcomeWait = {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: e => { clearTimeout(timer); reject(e); },
      };
      this.counters = {}; this.seq = 0; this.lastSent.at = -1;
      const pf = this.sink?.authority === 'client' ? this.sink.summary() ?? undefined : undefined;
      this.send({ t: 'hello', v: PROTOCOL_VERSION, charId: this.opts.charId, name: this.opts.name, mode: this.opts.mode, code: this.opts.code, ...(pf ? { pf } : {}) });
      // Transport local: totul e sincron, „welcome” a sosit deja.
    });
  }

  private send(msg: C2S) { this.t.send(msg); }

  private onMessage(msg: S2C) {
    switch (msg.t) {
      case 'welcome':
        this.pid = msg.pid; this.code = msg.code; this.slot = msg.slot; this.solo = msg.solo;
        this.view.pid = msg.pid; this.view.code = msg.code;
        // De acum, reconectările intră în aceeași partidă.
        this.opts = { ...this.opts, mode: 'join', code: msg.code };
        this.status = 'playing'; this.note = '';
        this.welcomeWait?.resolve(); this.welcomeWait = null;
        this.onChange?.();
        break;
      case 'error':
        this.note = msg.msg;
        if (this.welcomeWait) { this.welcomeWait.reject(new Error(msg.msg)); this.welcomeWait = null; }
        else { this.status = 'closed'; this.onChange?.(); }
        break;
      case 'pong':
        this.rtt = Math.max(0, this.clock - msg.ts);
        break;
      case 'sc':
        this.view.addSchemas(msg.sc);
        break;
      case 's':
        this.view.push(msg as WireSnapshot);
        break;
      case 'series':
        this.series = msg.s;
        this.onChange?.();
        break;
      case 'profile':
      case 'reward':
      case 'grant':
      case 'pnote':
        this.sink?.ingest(msg);
        break;
    }
  }

  private onTransportClose(reason: string) {
    if (this.status === 'closed') return;
    if (this.t.kind === 'ws' && this.opts.net?.kind !== 'room') {
      this.status = 'reconnecting';
      this.note = 'Legătura cu serverul s-a pierdut — reîncerc…';
      this.reconnectUntil = this.clock + RECONNECT_GRACE_S;
      this.onChange?.();
      void this.reconnectLoop();
      return;
    }
    this.status = 'closed';
    this.note = reason === 'host-left' ? 'Gazda a părăsit partida.' : 'Partida s-a închis.';
    this.onChange?.();
  }

  private async reconnectLoop() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    const url = (this.opts.net as { url?: string } | undefined)?.url ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    // Solo pe server: reconectarea intră în aceeași partidă (cod), nu creează alta.
    while (this.status === 'reconnecting' && this.clock < this.reconnectUntil) {
      try {
        const t = await wsTransport(url, 3000);
        this.t = t; this.bind(t);
        await this.hello();
        break;
      } catch (e) {
        if (this.status !== 'reconnecting') break;
        if (/Nu există/.test(String((e as Error).message))) { this.status = 'closed'; this.note = (e as Error).message; break; }
        await new Promise(r => setTimeout(r, 1500));
      }
    }
    if (this.status === 'reconnecting') { this.status = 'closed'; this.note = 'Nu m-am putut reconecta.'; }
    this.reconnecting = false;
    this.onChange?.();
  }

  /** Apelat în fiecare cadru: input-ul local (deja în coordonate de lume). */
  sendInput(inp: InputState) {
    this.view.localAim = { x: inp.aim.x, y: inp.aim.y };
    if (this.status !== 'playing') return;
    const pressed = countPresses(inp, this.counters);
    const L = this.lastSent;
    const cKey = JSON.stringify(this.counters);
    const fKey = JSON.stringify(Object.entries(inp).filter(([k, v]) => typeof v === 'boolean' && !k.endsWith('Pressed')));
    const moveChanged = Math.abs(inp.move.x - L.mx) > 0.01 || Math.abs(inp.move.y - L.my) > 0.01;
    const aimChanged = Math.abs(inp.aim.x - L.ax) > 3 || Math.abs(inp.aim.y - L.ay) > 3;
    const since = this.clock - L.at;
    const due = pressed || cKey !== L.c || fKey !== L.f || moveChanged
      ? since >= this.t.inputInterval || pressed || moveChanged
      : (aimChanged && since >= this.t.inputInterval) || since >= 1; // keepalive
    if (!due && L.at >= 0) return;
    this.send(encodeInput(++this.seq, inp, this.counters));
    Object.assign(L, { mx: inp.move.x, my: inp.move.y, ax: inp.aim.x, ay: inp.aim.y, at: this.clock, c: cKey, f: fKey });
  }

  chooseMod(mod: ModId) { this.send({ t: 'mod', mod }); }
  /** Alegeri generice per jucător (ex. act('chooseRune', 'chain_bolt'), act('setMode', 'auto_combat')). */
  act(fn: string, ...args: (string | number | boolean)[]) { this.send({ t: 'act', fn, args }); }
  restart() { this.send({ t: 'restart' }); }
  /** Clic / E pe un loc din piață (serverul verifică distanța și răspunde cu evenimentul `interact`). */
  interact(npc: string) { this.act('interact', npc); }
  /** Magie pe Q sau E (doar descoperite); se salvează în profil. */
  equipSkill(slot: 'q' | 'e', skill: string) { this.act('equipSkill', slot, skill); }
  /** Pornește o expediție din piață sau de pe ecranul de pradă (poarta). Serverul validează deblocările. */
  startExpedition(dungeonId: string, difficulty: string, seriesN = 1) { this.act('startExpedition', dungeonId, difficulty, seriesN); }
  /** „Întoarce-te în piață” după victorie / înfrângere. */
  enterHub() { this.act('enterHub'); }
  /** Propune o serie de n expediții (1–10); în duo celălalt jucător trebuie s-o accepte. */
  proposeSeries(n: number) { this.send({ t: 'series', op: 'propose', n }); }
  acceptSeries() { this.send({ t: 'series', op: 'accept' }); }
  /** „Oprește după această expediție” (sau retrage / refuză o propunere încă neacceptată). */
  stopSeries() { this.send({ t: 'series', op: 'stop' }); }
  debug(op: string, arg?: unknown) { this.send({ t: 'debug', op, arg }); }

  /** Avansează: serverul local (solo), ceasul de interpolare, ping. */
  update(dt: number) {
    this.clock += dt;
    if (this.ownsTicking && this.server) this.server.advance(dt);
    if (this.status === 'playing' && this.clock - this.lastPing > 2) { this.lastPing = this.clock; this.send({ t: 'ping', ts: this.clock }); }
    this.view.update(dt);
  }

  close() {
    if (this.status === 'closed') return;
    this.status = 'closed';
    this.unsubProfile?.();
    this.sink?.setLauncher(null);
    try { this.send({ t: 'bye' }); } catch { /* ignorat */ }
    this.t.close();
    void this.host?.stop();
    if (this.host || this.ownsTicking) this.server?.stop();
  }
}
