// Scena Phaser: leagă sesiunea de rețea (server autoritar + WorldView) de input, desen, sunet și UI.
// (Atlas integrează; Iris deține desenul; Nexus deține sesiunea.) Simularea NU mai rulează aici: GameServer o
// rulează (în proces pentru solo / gazdă, în Node sau în browserul gazdei), iar scena citește WorldView.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { InputController } from '../input';
import type { World } from '../sim/world';
import type { ControlMode, GameEvent, ModId, RuneId } from '../sim/types';
import { Renderer } from './renderer';
import { Sfx } from '../audio/sfx';
import { Hud } from '../ui/hud';
import { Session, detectNet, type NetChoice } from '../net/session';
import type { WorldView } from '../net/snapshot';
import { Lobby, SessionBadge, getCharId, rememberMatch, type LobbyChoice } from '../ui/lobby';
import { Windows } from '../ui/windows';
import { ProfileWindowsAdapter } from '../profile/windowsAdapter';
import { applyUrlFlags, createProfileService, type ProfileSink } from '../profile/clients';
import { wsTransport } from '../net/transport';
import { HUB } from '../sim/hub';

export class GameScene extends Phaser.Scene {
  session: Session | null = null;
  input2!: InputController;
  renderer2!: Renderer;
  sfx!: Sfx;
  hud!: Hud;
  lobby!: Lobby;
  badge!: SessionBadge;
  started = false;
  private camPos = { x: 0, y: 0 };
  private net: Promise<NetChoice> | null = null;
  private drawnGen = -2;
  private lastStatus = '';
  private badgeT = 0;
  private rememberT = 0;
  /** Profilul jucătorului (server Node / db claude.ai / localStorage), încărcat imediat ce se știe rețeaua. */
  profileService: ProfileSink | null = null;
  profileReady: Promise<ProfileSink> | null = null;
  windows: Windows | null = null;
  adapter: ProfileWindowsAdapter | null = null;
  private refugeFromLobby = false;
  /** Interfața (ferestrele pieței) se abonează aici: cheamă cb(npc) când jucătorul local interacționează cu un loc din piață. */
  private interactCbs = new Set<(npc: string) => void>();
  onInteract(cb: (npc: string) => void) { this.interactCbs.add(cb); return () => { this.interactCbs.delete(cb); }; }
  /** Pornește o expediție (poarta / ecranul de pradă). */
  startExpedition(dungeonId: string, difficulty: string, seriesN = 1) { this.session?.startExpedition(dungeonId, difficulty, seriesN); }
  /** „Întoarce-te în piață” după victorie / înfrângere. */
  returnToHub() { this.sfx.unlock(); this.windows?.close(); this.session?.enterHub(); }

  constructor() { super('game'); }

  /** Starea afișată (WorldView al sesiunii curente). */
  get view(): WorldView | null { return this.session?.view.ready ? this.session.view : null; }
  /** Compatibilitate: randarea / HUD-ul primesc view-ul cu forma lui World. */
  get world(): World { return this.session?.view as unknown as World; }

  create() {
    this.input.mouse?.disableContextMenu();
    this.input2 = new InputController(this.game.canvas);
    this.sfx = new Sfx();
    this.renderer2 = new Renderer(this);
    this.hud = new Hud({
      onStart: () => this.openLobby(),
      onRestart: () => this.requestRestart(),
      onChooseMod: (m: ModId) => { this.sfx.unlock(); this.session?.chooseMod(m); },
      onToggleMute: () => { this.sfx.unlock(); return this.sfx.toggleMute(); },
      onChooseRune: (r: RuneId) => { this.sfx.unlock(); this.session?.act('chooseRune', r); },
      onSetMode: (m: ControlMode) => { this.session?.act('setMode', m); },
      onOpenRefuge: () => this.openRefuge(),
      onNextExpedition: () => this.requestRestart(),
      onReturnToHub: () => this.returnToHub(),
      onStopSeries: () => this.session?.stopSeries(),
      onAcceptSeries: () => this.session?.acceptSeries(),
      onProposeSeries: (n: number) => this.session?.proposeSeries(n),
    });
    this.lobby = new Lobby({
      onChoose: (c, name) => this.choose(c, name),
      onEnter: () => this.beginPlay(),
      onRefuge: () => this.openRefuge(),
    });
    this.badge = new SessionBadge();
    // Rețeaua pentru partidele cu prieteni se detectează din timp (claude.use('room') poate dura).
    this.net = detectNet();
    void this.net.then(n => this.lobby.setNet(n.kind));
    // Profilul: ales după rețea (ws → server, room → db-ul contului claude.ai, altfel localStorage).
    this.profileReady = this.net.then(async n => {
      const svc = await createProfileService(n, url => wsTransport(url));
      // Rebornul e refuzat cât timp ești într-o expediție în curs (refugiul: lobby sau ecranele de final).
      svc.setBusyCheck(() => this.started && !!this.session && this.session.status === 'playing' && !this.session.view.over && this.session.view.phase !== 'hub');
      try {
        await svc.load(getCharId(n.kind === 'bc'), localStorage.getItem('cdf_name') || 'Vânător');
        await applyUrlFlags(svc);
      } catch (e) { console.warn('profil indisponibil', e); }
      this.profileService = svc;
      this.lobby.setStorage(svc.storageLabel);
      this.hud.setProfileService(svc);
      svc.onReward(r => this.hud.showReward(r));
      this.adapter = new ProfileWindowsAdapter(svc);
      this.adapter.altarRune = () => {
        const me = this.session?.view.player(this.session.pid);
        return me?.runes.find(r => !me.loadout.permanentRunes.includes(r)) ?? null;
      };
      this.hud.setBackend(this.adapter);
      this.windows = new Windows(this.adapter, {
        onClose: () => { if (this.refugeFromLobby) { this.refugeFromLobby = false; if (!this.started) this.lobby.show(); } this.game.canvas.focus(); },
        // Curtea de antrenament: fereastra se închide și jucătorul merge la ținte (în piață).
        onTryYard: () => { this.game.canvas.focus(); },
        onStartExpedition: req => {
          this.sfx.unlock();
          // Serie > 1 = Auto: botul joacă expedițiile consecutive (restart direct în același dungeon).
          if (req.count > 1) this.session?.act('setMode', 'auto_dungeon');
          void svc.startExpedition(req.dungeon, req.difficulty, req.count);
        },
        // Ecranul personajului e disponibil și în expediție: prima piesă se poate echipa imediat.
        canOpenCharacter: () => this.started,
      });
      this.onInteract(npc => this.windows?.openForNpc(npc));
      return svc;
    });
    // Fundalul ecranului de titlu: o partidă solo locală, fără input.
    void this.attach(Session.open({ mode: 'solo', name: 'Vânător', charId: getCharId() }));
    this.hud.showStart();
    if (new URLSearchParams(location.search).get('join')) this.openLobby();
    this.scale.on('resize', () => this.renderer2.onResize());
    // Fila ascunsă / fără focus: rAF se oprește, deci oprim eroul pe server imediat (altfel ar merge în continuare).
    const halt = () => { const s = this.session; if (s && this.started) s.sendInput({ move: { x: 0, y: 0 }, aim: s.view.localAim ?? s.view.hero.aim, meleePressed: false, spearPressed: false, dashPressed: false }); };
    document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });
    window.addEventListener('blur', halt);
    (window as unknown as { __game: unknown }).__game = this.testHook();
  }

  private async attach(p: Promise<Session>): Promise<Session> {
    const s = await p;
    const old = this.session;
    this.session = s;
    this.drawnGen = -2;
    if (old && old !== s) old.close();
    s.onChange = () => {
      if (s.status === 'playing' && !s.solo) rememberMatch(s.code);
      if (this.session === s) this.hud.setSeries(s.series, s.pid);
    };
    return s;
  }

  private openLobby() {
    this.sfx.unlock();
    this.lobby.show();
  }

  /** Ecranul personajului (din lobby sau de pe ecranele de final); echipamentul, magiile și rebornul sunt în ferestrele pieței. */
  private openRefuge() {
    if (!this.windows) return;
    this.sfx.unlock();
    if (!this.started && this.lobby.visible) { this.refugeFromLobby = true; this.lobby.hide(); }
    this.windows.open('character');
  }

  private async choose(c: LobbyChoice, name: string) {
    const n = await this.net!;
    // Solo: pe serverul Node când pagina e servită de el (profil autoritar), altfel în proces.
    const net = c.mode === 'solo' ? (n.kind === 'ws' ? n : undefined) : n;
    const profile = await this.profileReady!;
    // Identitatea: charId-ul profilului (în room, cel salvat în contul claude.ai), separat de nume și de cod.
    const charId = profile.profile?.charId ?? getCharId(n.kind === 'bc');
    if (profile.profile && profile.profile.name !== name) void profile.setName(name).catch(() => {});
    const s = await this.attach(Session.open({ mode: c.mode, code: c.mode === 'join' ? c.code : undefined, name, charId, net, profile }));
    this.started = false;
    if (c.mode === 'create') this.lobby.showCreated(s.code);
    else this.beginPlay();
  }

  private beginPlay() {
    this.lobby.hide();
    this.sfx.unlock();
    this.sfx.play('start');
    this.started = true;
    this.input2.reset();
    this.hud.showPlaying();
    if (this.session && !this.session.solo) rememberMatch(this.session.code);
    this.game.canvas.focus();
  }

  private requestRestart() {
    this.sfx.unlock();
    this.windows?.close();
    this.session?.restart();
  }

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 1 / 20);
    const s = this.session;
    // Ceasul rețelei folosește timpul real (necapat): la FPS mic, starea afișată nu rămâne în urmă.
    if (s) s.update(Math.min(deltaMs / 1000, 1));
    const w = this.view;
    this.badgeT -= dt;
    if (this.badgeT <= 0) {
      this.badgeT = 0.2;
      this.badge.update(this.started ? s : null);
      // „Reia partida” după reîncărcare: ținem minte partida cât timp jucăm.
      const now = Date.now();
      if (this.started && s && !s.solo && s.status === 'playing' && now - this.rememberT > 3000) { this.rememberT = now; rememberMatch(s.code); }
    }
    for (const k of this.input2.takeUiPresses()) this.handleKey(k);
    if (!s || !w) return;

    // Partidă nouă (prima afișare sau restart): randarea pornește de la zero.
    if (w.gen !== this.drawnGen) {
      const first = this.drawnGen === -2;
      this.drawnGen = w.gen;
      w.genChanged = false;
      this.renderer2.reset(w as unknown as World);
      const hs0 = toScreen(w.hero.pos.x, w.hero.pos.y);
      if (first) this.camPos = { ...hs0 };
      if (!first && this.started) { this.windows?.close(); this.sfx.play('start'); this.hud.showPlaying(); this.input2.reset(); }
    }
    if (this.started && s.status !== this.lastStatus) {
      this.lastStatus = s.status;
      if (s.status === 'closed') { this.started = false; this.lobby.show(); this.hud.showStart(); }
    }

    const cam = this.cameras.main;
    // Camera urmărește eroul local (fără rotație), cu o ușoară anticipare spre cursor.
    const hero = w.hero;
    const hs = toScreen(hero.pos.x, hero.pos.y);
    const as = toScreen(hero.aim.x, hero.aim.y);
    const look = { x: (as.x - hs.x) * 0.12, y: (as.y - hs.y) * 0.12 };
    const target = { x: hs.x + Phaser.Math.Clamp(look.x, -90, 90), y: hs.y + Phaser.Math.Clamp(look.y, -60, 60) - 20 };
    // Cu bossul în arenă, camera se apleacă spre el ca să rămână vizibil (eroul rămâne în cadru).
    const boss = w.enemies.find(e => e.kind === 'boss' && e.alive);
    if (boss) {
      const bs = toScreen(boss.pos.x, boss.pos.y);
      target.x += Phaser.Math.Clamp((bs.x - hs.x) * 0.4, -220, 220);
      target.y += Phaser.Math.Clamp((bs.y - 60 - hs.y) * 0.4, -200, 120);
    }
    const k = 1 - Math.exp(-8 * dt);
    this.camPos.x += (target.x - this.camPos.x) * k;
    this.camPos.y += (target.y - this.camPos.y) * k;
    // Zoom adaptat la fereastră: arena rămâne lizibilă la 1280×720 și la 1920×1080 (cu o mică pulsație la impact).
    const base = Phaser.Math.Clamp(Math.min(cam.width / 1250, cam.height / 710), 0.55, 2.4);
    cam.setZoom(base * (1 + this.renderer2.zoomPunch));
    cam.centerOn(this.camPos.x, this.camPos.y);

    // Cursorul se reconvertește prin cameră în fiecare cadru (corect și când camera se mișcă).
    const screenToIso = (px: number, py: number) => {
      const p = cam.getWorldPoint(px, py);
      return { x: p.x, y: p.y };
    };

    if (this.started) this.hud.setSeries(s.series, s.pid);
    if (this.started && !w.choosingMod && !w.over && !this.windows?.isOpen) {
      const inp = this.input2.sample(screenToIso, hero.aim);
      // Piața: clic pe un NPC deschide fereastra (act interact, validat de server) în loc să lovească.
      if (w.phase === 'hub' && inp.meleePressed) {
        const npc = this.renderer2.pickNpc(inp.aim) ?? HUB.npcs.find(n => Math.hypot(inp.aim.x - n.pos.x, inp.aim.y - n.pos.y) < 85)?.id;
        if (npc) { s.interact(npc); inp.meleePressed = false; }
      }
      s.sendInput(inp);
    } else {
      // În meniuri: fără acțiuni și fără mers, dar eroul privește spre cursor.
      this.input2.flushActions();
      const input = this.input2.sample(screenToIso, hero.aim);
      s.sendInput({ ...input, move: { x: 0, y: 0 }, meleePressed: false, spearPressed: false, dashPressed: false, skill1Pressed: false, skill2Pressed: false });
    }

    const events = w.drainEvents();
    for (const e of events) if (e.type === 'interact' && (!e.pid || e.pid === w.pid)) this.openInteraction(e.npc);
    const W = w as unknown as World;
    this.sfx.handle(events, W);
    this.renderer2.handle(events);
    this.renderer2.draw(W, dt);
    if (this.started) this.hud.update(W, this.personal(events, w));
  }

  private openInteraction(npc: string) {
    this.sfx.unlock();
    for (const cb of [...this.interactCbs]) { try { cb(npc); } catch (err) { console.error(err); } }
    try { window.dispatchEvent(new CustomEvent('cdf:interact', { detail: { npc } })); } catch { /* fără DOM */ }
  }

  /** HUD-ul primește evenimentele personale (rănire, modificare aleasă) doar pentru jucătorul local. */
  private personal(events: GameEvent[], w: WorldView): GameEvent[] {
    return events.filter(e => !(e.type === 'heroHurt' || e.type === 'modChosen') || !e.pid || e.pid === w.pid);
  }

  private handleKey(code: string) {
    if (this.windows?.isOpen) return; // fereastra deschisă: tastele de joc sunt blocate
    if (code === 'KeyM') { this.sfx.unlock(); this.hud.setMuted(this.sfx.toggleMute()); }
    if (code === 'KeyH') this.hud.toggleHelp();
    const w = this.view;
    if (!this.started) {
      if ((code === 'Enter' || code === 'Space') && !this.lobby.visible) this.openLobby();
      return;
    }
    if (!w || !this.session) return;
    if (w.choosingMod) {
      if (code === 'Digit1') this.session.chooseMod('split_hook');
      if (code === 'Digit2') this.session.chooseMod('ember_chain');
      return;
    }
    if (w.over && (code === 'KeyR' || code === 'Enter')) this.requestRestart();
    else if (code === 'KeyR' && this.hud.confirmRestart()) this.requestRestart();
  }

  /** Hook de test pentru Vega (observare) + scurtături de depanare documentate. */
  private testHook() {
    const scene = this;
    return {
      /** Starea afișată (WorldView: players, hero, enemies, phase…). */
      get world() { return scene.session?.view; },
      get started() { return scene.started; },
      get session() { return scene.session; },
      get pid() { return scene.session?.pid; },
      /** Profilul (ProfileService) și seria curentă. */
      get profileService() { return scene.profileService; },
      get series() { return scene.session?.series ?? null; },
      /** Abonare la interacțiunile din piață (smith | runes | gate | reborn) și comenzi de sesiune. */
      onInteract: (cb: (npc: string) => void) => scene.onInteract(cb),
      interact: (npc: string) => scene.session?.interact(npc),
      startExpedition: (d: string, df: string, n = 1) => scene.startExpedition(d, df, n),
      returnToHub: () => scene.returnToHub(),
      equipSkill: (slot: 'q' | 'e', skill: string) => scene.session?.equipSkill(slot, skill),
      /** Lumea autoritară, doar când serverul rulează în acest browser (solo / gazdă). */
      get serverWorld() { const s = scene.session; return s?.server?.matches.get(s.code)?.world; },
      /** Coordonate de lume → pixeli în canvas (pentru teste care dau clic pe ținte). */
      toCanvas(x: number, y: number) {
        const cam = scene.cameras.main;
        const p = toScreen(x, y);
        return { x: (p.x - cam.worldView.x) * cam.zoom, y: (p.y - cam.worldView.y) * cam.zoom };
      },
      debug: {
        /** Sare direct la o fază (pentru testare rapidă). Trece prin server (mesaj `debug`). */
        skipTo: (phase: string) => scene.session?.debug('skipTo', phase),
        god: (on: boolean | 'all' = true) => scene.session?.debug('god', on),
        clear: () => scene.session?.debug('clear'),
        spawn: (kind: string, x: number, y: number, passive = false) => scene.session?.debug('spawn', { kind, x, y, passive }),
      },
    };
  }
}
