// Scena Phaser: leagă World (simulare) de input, desen, sunet și UI (Atlas integrează; Iris deține desenul).
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { InputController } from '../input';
import { World } from '../sim/world';
import type { ModId } from '../sim/types';
import { Renderer } from './renderer';
import { Sfx } from '../audio/sfx';
import { Hud } from '../ui/hud';

export class GameScene extends Phaser.Scene {
  world!: World;
  input2!: InputController;
  renderer2!: Renderer;
  sfx!: Sfx;
  hud!: Hud;
  started = false;
  private camPos = { x: 0, y: 0 };
  private seed = 1;

  constructor() { super('game'); }

  create() {
    this.input.mouse?.disableContextMenu();
    this.input2 = new InputController(this.game.canvas);
    this.sfx = new Sfx();
    this.renderer2 = new Renderer(this);
    this.hud = new Hud({
      onStart: () => this.startRun(),
      onRestart: () => this.startRun(),
      onChooseMod: (m: ModId) => { this.sfx.unlock(); this.world.chooseMod(m); },
      onToggleMute: () => { this.sfx.unlock(); return this.sfx.toggleMute(); },
    });
    this.newWorld();
    this.hud.showStart();
    this.scale.on('resize', () => this.renderer2.onResize());
    (window as unknown as { __game: unknown }).__game = this.testHook();
  }

  private newWorld() {
    this.world = new World(this.seed++);
    const hs = toScreen(this.world.hero.pos.x, this.world.hero.pos.y);
    this.camPos = { ...hs };
    this.renderer2.reset(this.world);
  }

  startRun() {
    this.sfx.unlock();
    this.sfx.play('start');
    this.newWorld();
    this.started = true;
    this.input2.reset();
    this.hud.showPlaying();
    this.game.canvas.focus();
  }

  update(_time: number, deltaMs: number) {
    const dt = Math.min(deltaMs / 1000, 1 / 20);
    const w = this.world;
    const cam = this.cameras.main;

    for (const k of this.input2.takeUiPresses()) this.handleKey(k);

    // Camera urmărește eroul (fără rotație), cu o ușoară anticipare spre cursor.
    const hs = toScreen(w.hero.pos.x, w.hero.pos.y);
    const as = toScreen(w.hero.aim.x, w.hero.aim.y);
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

    const screenToIso = (px: number, py: number) => {
      const p = cam.getWorldPoint(px, py);
      return { x: p.x, y: p.y };
    };

    if (this.started && !w.choosingMod && !w.over) {
      const input = this.input2.sample(screenToIso, w.hero.aim);
      w.step(dt, input);
    } else {
      this.input2.flushActions();
      // Ținta se actualizează și în meniuri, ca eroul să privească spre cursor.
      const input = this.input2.sample(screenToIso, w.hero.aim);
      w.hero.aim = input.aim;
    }

    const events = w.drainEvents();
    this.sfx.handle(events, w);
    this.renderer2.handle(events);
    this.renderer2.draw(w, dt);
    if (this.started) this.hud.update(w, events);
  }

  private handleKey(code: string) {
    if (code === 'KeyM') { this.sfx.unlock(); this.hud.setMuted(this.sfx.toggleMute()); }
    if (code === 'KeyH') this.hud.toggleHelp();
    const w = this.world;
    if (!this.started) {
      if (code === 'Enter' || code === 'Space') this.startRun();
      return;
    }
    if (w.choosingMod) {
      if (code === 'Digit1') w.chooseMod('split_hook');
      if (code === 'Digit2') w.chooseMod('ember_chain');
      return;
    }
    if (w.over && (code === 'KeyR' || code === 'Enter')) this.startRun();
    else if (code === 'KeyR' && this.hud.confirmRestart()) this.startRun();
  }

  /** Hook de test pentru Vega (observare) + scurtături de depanare documentate. */
  private testHook() {
    const scene = this;
    return {
      get world() { return scene.world; },
      get started() { return scene.started; },
      debug: {
        /** Sare direct la o fază (pentru testare rapidă). */
        skipTo: (phase: string) => (scene.world as unknown as { debugSkipTo?: (p: string) => void }).debugSkipTo?.(phase),
        god: (on = true) => { scene.world.hero.maxHp = on ? 99999 : 100; scene.world.hero.hp = scene.world.hero.maxHp; },
      },
    };
  }
}
