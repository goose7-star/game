// Orchestrarea desenului (Iris). Citește doar starea World + evenimentele; nu modifică simularea.
// Straturi (adâncime): podea statică → strălucire aditivă → sol dinamic (telegraph, jar, umbre) → actori din spatele
// clopotului → clopot (semitransparent când acoperă ceva) → actori din fața clopotului → lumini aditive →
// strat de sus (sulița, lanțul, contururi de telegraph, particule) → texte.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { Enemy, GameEvent, Hazard, Telegraph, Vec } from '../sim/types';
import type { Player, World } from '../sim/world';
import { PAL, hex } from './palette';
import { drawAnim, drawStatic, roomKindOf } from './arena';
import { drawAltar, drawFurnace, drawGate, drawPillar, type JetView } from './props';
import { HubView, drawBellShard } from './hub';
import { MagicFx } from './magic';
import { drawBellringer, drawCantor, drawConductor, drawCryptPillar, drawEcho } from './crypt';
import { HUB, nearNpc, type NpcId } from '../sim/hub';
import { drawBell, drawBoss, dummyRole, drawDummy, drawGrunt, drawHero, drawRiveter, sdir, type Pose } from './actors';

export { PAL };

type G = Phaser.GameObjects.Graphics;
const P = (p: Vec) => toScreen(p.x, p.y);
const SQ2 = Math.SQRT2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hash2 = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

interface FloatText { t: Phaser.GameObjects.Text; life: number; max: number; vy: number; pop: number }
interface Particle {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number;
  color: number; size: number; kind: 'spark' | 'debris' | 'mote'; grav: number; px: number; py: number;
}
interface Ring { x: number; y: number; r0: number; r1: number; life: number; max: number; color: number; w: number }
interface Dying { e: Enemy; t: number; x: number; y: number }
interface FloorFx { x: number; y: number; t: number; max: number; kind: 'spawn' | 'crack' | 'glyph' | 'scorch'; color: number; r: number }
interface BoltFx { a: Vec; b: Vec; chain: boolean; life: number; max: number; color: number }
const RUNE_NAME: Record<string, string> = { chain_bolt: 'Fulger în lanț', explosive_seal: 'Jar exploziv' };

export class Renderer {
  private back: G; private anim: G; private ground: G; private actorsBack: G; private bellG: G;
  private actorsFront: G; private glow: G; private top: G;
  private texts: FloatText[] = [];
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private dying: Dying[] = [];
  private floorFx: FloorFx[] = [];
  private motes: { x: number; y: number; v: number; s: number }[] = [];
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private sq = new Map<number, number>();
  private spawnT = new Map<number, number>();
  private lastSeen = new Map<number, Enemy>();
  private heroSqs = new Map<string, number>();
  private dashGhosts: { x: number; y: number; life: number; c: number }[] = [];
  private spearTrails = new Map<string, { x: number; y: number; life: number }[]>();
  private spearStates = new Map<string, string>();
  private fireTrails = new Map<string, { x: number; y: number; life: number }[]>();
  private lastW: World | null = null;
  private bolts: BoltFx[] = [];
  private staticKey = '';
  private gateK = 0;
  private obsAlpha = new Map<number, number>();
  private wasOpen = false;
  private shake = 0;
  private time = 0;
  private bellSwing = 0;
  private bellAlpha = 1;
  /** Bonus de zoom (pulsare scurtă la impact), citit de GameScene. */
  zoomPunch = 0;
  private hub: HubView;
  private magic: MagicFx;
  private cryptSticky = false;
  private kindNow = 'bell';
  private exitK: number[] = [];
  private hubPos = '';

  constructor(private scene: Phaser.Scene) {
    scene.cameras.main.setBackgroundColor(PAL.bg);
    const mk = (d: number, add = false) => {
      const g = scene.add.graphics().setDepth(d);
      if (add) g.setBlendMode(Phaser.BlendModes.ADD);
      return g;
    };
    this.back = mk(0); this.anim = mk(0.5, true); this.ground = mk(1); this.actorsBack = mk(3);
    this.bellG = mk(4); this.actorsFront = mk(5); this.glow = mk(6, true); this.top = mk(7);
    this.hub = new HubView(scene);
    this.magic = new MagicFx(scene, {
      sparks: (p, z, c, n, sp) => this.sparks(p, z, c, n, sp), ring: (p, r0, r1, l, c, w, z) => this.ring(p, r0, r1, l, c, w, z),
      floatText: (p, t, c, sz, pop, lift) => this.floatText(p, t, c, sz, pop, lift), debris: (p, z, c, n, l) => this.debris(p, z, c, n, l),
      shake: v => { this.shake = Math.max(this.shake, v); }, punch: v => { this.zoomPunch = Math.max(this.zoomPunch, v); },
      flash: (r, g, b, ms) => this.scene.cameras.main.flash(ms, r, g, b, false),
    });
  }

  /** Id-ul NPC-ului din piață aflat sub un punct al lumii simulării (coordonatele din InputState.aim) sau null. Doar în piață. */
  pickNpc(p: Vec): NpcId | null { return this.lastW?.phase === 'hub' ? this.hub.pickNpc(p) : null; }
  /** Id-ul NPC-ului de sub un pixel al canvasului (camera scenei). Doar în piață. */
  npcAtScreen(px: number, py: number): NpcId | null { return this.lastW?.phase === 'hub' ? this.hub.npcAtScreen(px, py) : null; }

  reset(_w: World) {
    this.lastW = _w; this.staticKey = ''; this.bolts = []; this.gateK = 0; this.obsAlpha.clear();
    for (const t of this.texts) t.t.destroy();
    for (const l of this.labels.values()) l.destroy();
    this.labels.clear();
    this.texts = []; this.particles = []; this.rings = []; this.dying = []; this.floorFx = [];
    this.sq.clear(); this.spawnT.clear(); this.lastSeen.clear();
    this.dashGhosts = [];
    this.shake = 0; this.zoomPunch = 0; this.bellSwing = 0; this.heroSqs.clear(); this.spearTrails.clear(); this.lastW = _w;
    this.magic.reset(); this.hub.reset(); this.cryptSticky = false; this.exitK = [];
  }

  onResize() { /* Camera se recentrează în fiecare cadru. */ }

  // ------------------------------------------------------------------------------------------------ evenimente
  handle(events: GameEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          const z = 26;
          const ret = e.source === 'return';
          const col = ret ? '#9ff4ff' : e.source === 'ember' ? '#ffc04a' : e.source === 'throw' ? '#ffffff' : '#ffe9c0';
          this.floatText(e.pos, String(e.amount), col, ret ? 30 : e.heavy ? 24 : e.source === 'ember' ? 14 : 19, ret ? 2.0 : 1.5);
          if (ret) this.floatText({ x: e.pos.x, y: e.pos.y }, 'RETUR', '#4fe3ff', 11, 1.2, 22);
          if (e.source === 'bolt' || e.source === 'seal' || e.source === 'fire' || e.source === 'shard') {
            const c = e.source === 'bolt' ? '#bff6ff' : e.source === 'seal' ? '#ffd24a' : '#ff9a4a';
            this.floatText(e.pos, String(e.amount), c, e.source === 'seal' ? 15 : 21, 1.5);
            this.sq.set(e.enemyId, 0.7);
            const sc = e.source === 'bolt' ? PAL.spearGlow : e.source === 'seal' ? PAL.ember : PAL.lavaCore;
            this.sparks(e.pos, z, sc, e.source === 'seal' ? 4 : 10, 240); if (e.source === 'bolt') this.sparks(e.pos, z, 0xffffff, 5, 300);
            break;
          }
          if (e.source === 'nova' || e.source === 'storm') {
            const ice = e.source === 'nova', c = ice ? '#bff4ff' : '#e3c6ff';
            this.floatText(e.pos, String(e.amount), c, 20, 1.5); this.sq.set(e.enemyId, 0.7);
            this.sparks(e.pos, z, ice ? PAL.ice : PAL.storm, 10, 240); this.sparks(e.pos, z, 0xffffff, 5, 300);
            break;
          }
          if (e.source === 'ember') { this.sparks(e.pos, z, 0xffb02e, 3, 90); break; }
          this.sq.set(e.enemyId, 1);
          if (ret) {
            this.sparks(e.pos, z, PAL.spearGlow, 14, 300); this.sparks(e.pos, z, 0xffffff, 8, 380);
            this.ring(e.pos, 8, 46, 0.28, PAL.spearGlow, 4, z); this.debris(e.pos, z, 0x3a2f28, 5);
            this.shake = Math.max(this.shake, 5); this.zoomPunch = Math.max(this.zoomPunch, 0.016);
          } else if (e.source === 'throw') {
            this.sparks(e.pos, z, 0xffffff, 8, 240); this.sparks(e.pos, z, PAL.spearGlow, 5, 180);
            this.shake = Math.max(this.shake, 2.2);
          } else {
            this.sparks(e.pos, z, PAL.bronzeHot, e.heavy ? 14 : 8, 260); this.sparks(e.pos, z, 0xffffff, 3, 300);
            this.shake = Math.max(this.shake, e.heavy ? 4 : 1.8);
          }
          break;
        }
        case 'immune':
          this.floatText(e.pos, 'doar la retur!', '#9fb4bd', 14, 1.3);
          this.sparks(e.pos, 30, 0xbfd8e0, 5, 160); this.sq.set(e.enemyId, 0.6);
          break;
        case 'kill': {
          const big = e.kind === 'boss';
          const en = this.lastSeen.get(e.enemyId);
          if (en) this.dying.push({ e: en, t: big ? 0.6 : 0.28, x: e.pos.x, y: e.pos.y });
          if (e.kind === 'grunt') {
            this.sparks(e.pos, 16, PAL.gruntCrack, 22, 260); this.debris(e.pos, 16, 0x3a2f28, 12); this.debris(e.pos, 16, PAL.gruntCrack, 5);
            this.ring(e.pos, 10, 70, 0.35, PAL.gruntCrack, 4, 6);
          } else if (e.kind === 'riveter') {
            this.sparks(e.pos, 24, PAL.bronzeHot, 20, 300); this.debris(e.pos, 24, PAL.riveterMetal, 10); this.debris(e.pos, 24, PAL.bronze, 5);
            this.ring(e.pos, 10, 76, 0.35, PAL.bronzeHot, 4, 6);
          } else if (e.kind === 'dummy') {
            this.debris(e.pos, 30, 0x8a7458, 14); this.sparks(e.pos, 30, PAL.spearGlow, 10, 220);
            this.ring(e.pos, 10, 60, 0.3, PAL.spearGlow, 3, 6);
          } else {
            this.sparks(e.pos, 40, PAL.bronzeHot, 70, 480); this.sparks(e.pos, 40, 0xffffff, 24, 520); this.debris(e.pos, 40, PAL.bossMetal, 30);
            for (let i = 0; i < 4; i++) this.ring(e.pos, 20, 260 + i * 60, 0.7 + i * 0.15, i % 2 ? 0xffffff : PAL.bronzeHot, 6, 6);
            this.shake = 18; this.zoomPunch = 0.05;
          }
          if (!big) this.shake = Math.max(this.shake, 3);
          break;
        }
        case 'heroHurt':
          if (this.isLocal(e.pid)) this.shake = Math.max(this.shake, 8); this.bump(e.pid, 1);
          this.floatText(e.pos, '-' + e.amount, '#ff5a6a', 26, 1.6);
          this.sparks(e.pos, 28, 0xff8a8a, 12, 260); this.ring(e.pos, 10, 56, 0.3, PAL.dangerHot, 4, 6);
          break;
        case 'melee':
          this.bump(e.pid, e.finisher ? 0.8 : 0.45);
          if (e.finisher) { this.shake = Math.max(this.shake, 3); this.ring(e.pos, 20, 110, 0.25, 0xffffff, 3, 22); }
          break;
        case 'hookTear':
          this.ring(e.pos, 10, 130, 0.5, 0xffffff, 7, 40); this.ring(e.pos, 10, 90, 0.4, PAL.spearGlow, 5, 40);
          this.sparks(e.pos, 50, 0xffffff, 30, 480); this.sparks(e.pos, 50, PAL.spearGlow, 20, 400);
          this.floatText(e.pos, 'SFÂȘIAT -' + e.amount, '#ffffff', 24, 1.9, 120); this.shake = Math.max(this.shake, 9); this.zoomPunch = Math.max(this.zoomPunch, 0.025);
          break;
        case 'dash':
          this.debris(e.pos, 6, 0x6a5a4c, 6, 0.6); this.ring(e.pos, 8, 40, 0.25, PAL.heroAccent, 2, 4); break;
        case 'spearThrow':
          this.bump(e.pid, 0.5);
          this.sparks({ x: e.pos.x + e.dir.x * 26, y: e.pos.y + e.dir.y * 26 }, 26, PAL.spearGlow, 8, 220);
          break;
        case 'spearEmbed': {
          const bell = e.surface === 'bell', wall = e.surface === 'wall';
          this.sparks(e.pos, 10, bell ? PAL.bronzeHot : wall ? 0xcfd8dc : PAL.spearGlow, bell ? 18 : 10, 220);
          this.debris(e.pos, 4, wall ? 0x5a4a3c : 0x4a3d33, 6);
          this.ring(e.pos, 6, 54, 0.4, PAL.spearGlow, 4, 2); this.ring(e.pos, 6, 90, 0.6, PAL.spearGlow, 2, 2);
          if (bell) { this.bellSwing = 1; this.ring({ x: 0, y: 0 }, this.bellR(), 260, 0.7, PAL.bronzeHot, 5, 2); }
          this.shake = Math.max(this.shake, bell ? 5 : 2.5);
          break;
        }
        case 'spearRecall': this.ring(e.pos, 6, 48, 0.3, PAL.spearGlow, 3, 20); this.sparks(e.pos, 22, PAL.spearGlow, 8, 200); break;
        case 'spearCatch':
          this.ring(e.pos, 8, 44, 0.25, PAL.spearGlow, 4, 26); this.sparks(e.pos, 28, 0xffffff, 10, 260); this.bump(e.pid, 0.6);
          break;
        case 'hook':
          this.ring(e.pos, 8, 60, 0.35, PAL.spearGlow, 5, 12); this.sparks(e.pos, 20, 0xffffff, 12, 280);
          this.floatText(e.pos, 'AGĂȚAT', '#9ff4ff', 15, 1.4, 36); this.sq.set(e.enemyId, 1);
          break;
        case 'hookRelease':
          this.ring(e.pos, 8, 52, 0.35, PAL.counter, 4, 10); this.floatText(e.pos, 'amețit', '#ffe060', 14, 1.3, 36); break;
        case 'emberDrop':
          this.particles.push(this.mkP(e.pos, 4, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, 60 + Math.random() * 50, 0.7, PAL.ember, 3, 'spark', 40));
          break;
        case 'telegraph': {
          const en = this.lastSeen.get(e.enemyId);
          this.floatText(en ? en.pos : e.pos, '!', '#ff2a55', 26, 1.8, 74);
          break;
        }
        case 'rivetFire':
          this.sparks({ x: e.pos.x + e.dir.x * 24, y: e.pos.y + e.dir.y * 24 }, 40, 0xffffff, 6, 300);
          this.sparks({ x: e.pos.x + e.dir.x * 24, y: e.pos.y + e.dir.y * 24 }, 40, PAL.danger, 8, 260);
          break;
        case 'bossSlam':
          this.shake = 15; this.zoomPunch = 0.035;
          this.ring(e.pos, 10, 230, 0.55, 0xffe2b0, 8, 4); this.ring(e.pos, 10, 150, 0.4, PAL.bronzeHot, 5, 4);
          this.sparks(e.pos, 8, PAL.bronzeHot, 36, 420); this.debris(e.pos, 8, 0x4a3d33, 22);
          this.floorFx.push({ x: e.pos.x, y: e.pos.y, t: 0, max: 1.1, kind: 'crack', color: PAL.bronzeHot, r: 120 });
          break;
        case 'bellToll':
          this.bellSwing = e.strong ? 2 : 1;
          this.shake = Math.max(this.shake, e.strong ? 12 : 5);
          this.ring({ x: 0, y: 0 }, this.bellR(), e.strong ? 520 : 300, e.strong ? 1.1 : 0.8, PAL.bronzeHot, e.strong ? 8 : 5, 60);
          this.sparks({ x: 0, y: 0 }, 130, PAL.bronzeHot, e.strong ? 40 : 14, 320);
          if (e.strong) { this.zoomPunch = 0.03; this.scene.cameras.main.flash(180, 255, 190, 100, false); }
          break;
        case 'spawn':
          this.spawnT.set(e.enemyId, 0.55);
          this.floorFx.push({ x: e.pos.x, y: e.pos.y, t: 0, max: 0.8, kind: 'spawn', color: PAL.gruntCrack, r: e.kind === 'boss' ? 90 : 36 });
          this.sparks(e.pos, 4, PAL.gruntCrack, e.kind === 'boss' ? 30 : 12, 200);
          this.ring(e.pos, 4, e.kind === 'boss' ? 120 : 52, 0.45, PAL.gruntCrack, 3, 2);
          break;
        case 'pickup':
          if (e.kind === 'relic') {
            this.ring(e.pos, 8, 120, 0.5, PAL.relic, 6, 4); this.sparks(e.pos, 30, PAL.relic, 40, 360);
            this.floatText(e.pos, 'Obiect ridicat', '#ffd27a', 18, 1.5, 70);
          } else if ((e.kind as string) === 'gear') {
            this.ring(e.pos, 8, 110, 0.5, 0x9ff4ff, 5, 4); this.sparks(e.pos, 26, 0xcdf8ff, 36, 320);
            this.floatText(e.pos, 'Echipament nou — apasă C', '#cdf8ff', 17, 1.8, 70);
          } else {
            this.ring(e.pos, 6, 46, 0.35, PAL.heal, 3, 4); this.sparks(e.pos, 20, 0xff9a9a, 12, 180);
            this.floatText(e.pos, '+viață', '#ff9a9a', 15, 1.4, 50);
          }
          break;
        case 'drop':
          this.sparks(e.pos, 10, e.kind === 'relic' ? PAL.relic : PAL.heal, e.kind === 'relic' ? 36 : 8, e.kind === 'relic' ? 340 : 160);
          if (e.kind === 'relic') this.ring(e.pos, 8, 150, 0.7, PAL.relic, 6, 4);
          break;
        case 'modChosen': this.ring(this.posOf(e.pid), 8, 100, 0.5, this.acc(e.pid), 5, 12); break;
        case 'phase':
          if (e.phase === 'victory') for (let i = 0; i < 6; i++) this.sparks({ x: (Math.random() - 0.5) * 300, y: (Math.random() - 0.5) * 300 }, 40, PAL.relic, 20, 420);
          break;
        case 'bolt': {
          const col = e.pid === undefined || this.isLocal(e.pid) ? PAL.spearGlow : this.acc(e.pid);
          this.bolts.push({ a: { x: e.from.x, y: e.from.y }, b: { x: e.to.x, y: e.to.y }, chain: e.chain, life: 0.3, max: 0.3, color: col });
          this.sparks(e.to, 28, 0xffffff, 12, 340); this.sparks(e.to, 28, col, 10, 280); this.sparks(e.to, 28, PAL.bronzeHot, 5, 200);
          this.ring(e.to, 6, 62, 0.3, col, 4, 24); this.ring(e.to, 4, 36, 0.2, 0xffffff, 3, 24);
          this.floorFx.push({ x: e.to.x, y: e.to.y, t: 0, max: 0.9, kind: 'scorch', color: col, r: 34 });
          if (!e.chain) this.sparks(e.from, 34, col, 8, 220);
          this.shake = Math.max(this.shake, 3);
          break;
        }
        case 'sealPlace': {
          const c = this.acc(e.pid);
          this.floorFx.push({ x: e.pos.x, y: e.pos.y, t: 0, max: 0.7, kind: 'glyph', color: c, r: e.radius });
          this.ring(e.pos, 10, e.radius * 1.15, 0.45, c, 5, 2); this.sparks(e.pos, 6, PAL.ember, 24, 260); this.sparks(e.pos, 6, c, 10, 200);
          this.bump(e.pid, 0.5);
          break;
        }
        case 'sealExpire':
          for (let i = 0; i < 8; i++) this.particles.push(this.mkP({ x: e.pos.x + (Math.random() - 0.5) * 80, y: e.pos.y + (Math.random() - 0.5) * 40 }, 4, 0, 0, 40 + Math.random() * 50, 0.9, 0x6a5a4c, 4, 'mote', -10));
          this.sparks(e.pos, 6, PAL.ember, 8, 140);
          break;
        case 'sealExplode': {
          const c = this.acc(e.pid);
          this.ring(e.pos, 10, e.radius * 1.2, 0.55, 0xffffff, 9, 8); this.ring(e.pos, 10, e.radius, 0.45, PAL.ember, 6, 8); this.ring(e.pos, 10, e.radius * 0.8, 0.4, c, 4, 8);
          this.sparks(e.pos, 14, PAL.ember, 46, 460); this.sparks(e.pos, 14, 0xffffff, 18, 520); this.debris(e.pos, 12, 0x3a2f28, 14);
          this.floorFx.push({ x: e.pos.x, y: e.pos.y, t: 0, max: 1.0, kind: 'crack', color: PAL.ember, r: e.radius * 0.8 });
          this.shake = Math.max(this.shake, 11); this.zoomPunch = Math.max(this.zoomPunch, 0.025);
          break;
        }
        case 'ignite':
          this.floatText(e.pos, 'APRINS', '#ffb02e', 15, 1.4, 56); this.sparks(e.pos, 26, PAL.ember, 22, 260); this.sparks(e.pos, 26, 0xff7a1a, 12, 200);
          this.ring(e.pos, 6, 50, 0.3, PAL.ember, 4, 20); this.sq.set(e.enemyId, 0.8);
          break;
        case 'gateOpen':
          this.ring(e.pos, 10, 160, 0.8, PAL.relic, 6, 4); this.ring(e.pos, 10, 100, 0.6, 0xffffff, 4, 4);
          this.sparks(e.pos, 40, PAL.relic, 44, 380); this.shake = Math.max(this.shake, 4);
          this.floatText(e.pos, 'Poarta s-a deschis', '#ffd27a', 20, 1.6, 150);
          break;
        case 'roomEnter':
          this.staticKey = ''; this.floorFx = []; this.particles = []; this.rings = []; this.bolts = []; this.dying = []; this.gateK = 0; this.obsAlpha.clear();
          this.cryptSticky = false; this.exitK = []; this.magic.reset(); if (e.roomId !== 'hub') this.hub.hide();
          this.scene.cameras.main.fadeIn(600, 10, 8, 7);
          break;
        case 'bellCrack': {
          const R = this.bellR();
          this.bellSwing = 3; this.shake = 26; this.zoomPunch = 0.06;
          this.scene.cameras.main.flash(420, 255, 200, 120, false);
          for (let i = 0; i < 5; i++) this.ring(e.pos, 20, 300 + i * 90, 0.8 + i * 0.18, i % 2 ? 0xffffff : PAL.bronzeHot, 8, 6);
          this.sparks({ x: 0, y: 0 }, 120, PAL.bronzeHot, 90, 560); this.sparks({ x: 0, y: 0 }, 140, 0xffffff, 40, 620);
          this.debris({ x: 0, y: 0 }, 130, PAL.bossMetal, 40); this.debris({ x: 0, y: 0 }, 130, PAL.bronze, 24);
          this.floorFx.push({ x: 0, y: 0, t: 0, max: 1.6, kind: 'crack', color: PAL.bronzeHot, r: Math.max(R, 120) * 1.6 });
          this.floatText({ x: 0, y: 0 }, 'CLOPOTUL SE CRAPĂ', '#ffd27a', 30, 2.2, 250);
          break;
        }
        case 'revive':
          this.ring(e.pos, 8, 110, 0.7, PAL.relic, 6, 14); this.ring(e.pos, 8, 70, 0.5, this.acc(e.by), 4, 14);
          this.sparks(e.pos, 20, PAL.relic, 34, 340); this.sparks(e.pos, 20, this.acc(e.by), 14, 260);
          this.floatText(e.pos, 'RIDICAT', '#ffe9a0', 20, 1.6, 90);
          break;
        case 'fireJet':
          for (let i = 0; i < 3; i++) this.sparks({ x: e.pos.x + e.dir.x * (20 + i * 40), y: e.pos.y + e.dir.y * (20 + i * 40) }, 22, i % 2 ? 0xffffff : PAL.lavaCore, 10, 320);
          this.shake = Math.max(this.shake, 2.5);
          break;
        case 'shardImpact':
          this.ring(e.pos, 8, e.radius * 1.5, 0.4, 0xffffff, 7, 4); this.ring(e.pos, 8, e.radius * 1.1, 0.35, PAL.bronzeHot, 5, 4);
          this.debris(e.pos, 10, PAL.bossMetal, 16); this.debris(e.pos, 10, 0x3a2f28, 10); this.sparks(e.pos, 10, PAL.bronzeHot, 20, 380);
          this.floorFx.push({ x: e.pos.x, y: e.pos.y, t: 0, max: 1.2, kind: 'crack', color: PAL.bronzeHot, r: e.radius * 0.9 });
          this.shake = Math.max(this.shake, 8);
          break;
        case 'runeChosen': {
          const pp = this.posOf(e.pid), c = this.acc(e.pid);
          this.ring(pp, 8, 120, 0.7, c, 6, 20); this.ring(pp, 8, 80, 0.5, PAL.relic, 4, 20); this.sparks(pp, 30, PAL.relic, 30, 300);
          this.floatText(pp, RUNE_NAME[e.rune] ?? 'Rună', '#ffd27a', 18, 1.5, 100);
          break;
        }
        case 'interact': {
          const n = HUB.npcs.find(q => q.id === e.npc);
          if (n) { this.ring(n.pos, 10, 110, 0.5, PAL.relic, 6, 4); this.ring(n.pos, 6, 70, 0.4, 0xffffff, 3, 4); this.sparks(n.pos, 20, PAL.relic, 18, 260); }
          break;
        }
        default: this.magic.handle(e); break; // magiile noi / Cripta; evenimentele necunoscute se ignoră elegant
      }
    }
  }

  /** Raza curentă a clopotului (se micșorează la crăpare); implicit cea din config. */
  private bellR(): number { return this.lastW?.geom.obstacles.find(o => o.kind === 'bell')?.r ?? CFG.arena.bellRadius; }

  private localId(w: World | null = this.lastW): string | undefined {
    if (!w) return undefined;
    return (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
  }
  private isLocal(pid?: string) { return pid === undefined || pid === this.localId(); }
  /** Culoarea de accent a unui jucător: cyan pentru local, după slot pentru ceilalți (verde, mov, albastru-gheață). */
  private accOf(p: Player | undefined, w: World | null = this.lastW): number {
    if (!p || p.id === this.localId(w)) return PAL.spearGlow;
    return [PAL.spearGlow, 0x6dff8a, 0xc79bff, 0xffa8e8][p.slot % 4];
  }
  private acc(pid?: string): number { return this.accOf(pid === undefined ? undefined : this.lastW?.players.find(q => q.id === pid)); }
  private bump(pid: string | undefined, v: number) {
    const k = pid ?? this.localId() ?? '';
    this.heroSqs.set(k, Math.max(this.heroSqs.get(k) ?? 0, v));
  }
  private posOf(pid?: string): Vec {
    const p = this.lastW?.players.find(q => q.id === (pid ?? this.localId()));
    return p ? p.hero.pos : { x: 0, y: 0 };
  }

  private mkP(p: Vec, z: number, vx: number, vy: number, vz: number, life: number, color: number, size: number, kind: Particle['kind'], grav: number): Particle {
    return { x: p.x, y: p.y, z, vx, vy, vz, life, max: life, color, size, kind, grav, px: p.x, py: p.y };
  }
  private sparks(p: Vec, z: number, color: number, n: number, speed: number) {
    if (this.particles.length > 700) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = speed * (0.3 + Math.random() * 0.7);
      this.particles.push(this.mkP(p, z, Math.cos(a) * sp, Math.sin(a) * sp, 60 + Math.random() * speed * 0.6, 0.35 + Math.random() * 0.35, color, 2.2 + Math.random() * 1.6, 'spark', 700));
    }
  }
  private debris(p: Vec, z: number, color: number, n: number, life = 0.9) {
    if (this.particles.length > 700) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 190;
      this.particles.push(this.mkP(p, z, Math.cos(a) * sp, Math.sin(a) * sp, 90 + Math.random() * 220, life * (0.6 + Math.random() * 0.5), color, 2.5 + Math.random() * 3, 'debris', 760));
    }
  }
  private ring(p: Vec, r0: number, r1: number, life: number, color: number, w: number, z: number) {
    const s = P(p); this.rings.push({ x: s.x, y: s.y - z, r0, r1, life, max: life, color, w });
  }
  private floatText(p: Vec, text: string, color: string, size: number, pop: number, lift = 44) {
    const s = P(p);
    const t = this.scene.add.text(s.x + (Math.random() - 0.5) * 14, s.y - lift, text, {
      fontFamily: 'Georgia, serif', fontSize: `${size}px`, color, stroke: '#0a0706', strokeThickness: Math.max(3, size / 5), fontStyle: 'bold',
    }).setOrigin(0.5).setDepth(10).setScale(pop);
    this.texts.push({ t, life: 0.85, max: 0.85, vy: -46, pop });
  }

  // ---------------------------------------------------------------------------------------------------- cadru
  draw(w: World, dt: number) {
    this.time += dt;
    const time = this.time;
    const cam = this.scene.cameras.main;
    this.lastW = w;
    const lid = this.localId(w);
    const lp = w.players.find(q => q.id === lid) ?? w.players[0];

    if (this.shake > 0.15) {
      cam.scrollX += (Math.random() - 0.5) * this.shake * 1.6;
      cam.scrollY += (Math.random() - 0.5) * this.shake * 1.6;
    }
    this.shake *= Math.exp(-13 * dt);
    this.zoomPunch *= Math.exp(-9 * dt);
    this.bellSwing *= Math.exp(-1.6 * dt);
    for (const [id, v] of this.heroSqs) this.heroSqs.set(id, v < 0.02 ? 0 : v * Math.exp(-14 * dt));
    for (const [id, v] of this.sq) { const nv = v * Math.exp(-14 * dt); if (nv < 0.02) this.sq.delete(id); else this.sq.set(id, nv); }
    for (const [id, v] of this.spawnT) { const nv = v - dt; if (nv <= 0) this.spawnT.delete(id); else this.spawnT.set(id, nv); }

    const dg = w.dungeon;
    const sh = w.geom.shape;
    const hubMode = w.phase === 'hub';
    let kind = roomKindOf(w.geom, dg?.roomId, { hub: hubMode, dungeonId: dg?.id });
    if (!hubMode && kind !== 'crypt' && w.enemies.some(e => e.variant === 'echo' || e.variant === 'clone' || e.variant === 'bellringer' || e.variant === 'cantor')) this.cryptSticky = true;
    if (!hubMode && this.cryptSticky) kind = 'crypt';
    this.kindNow = kind;
    const key = `${kind}|${hubMode ? 'hub' : dg?.roomId ?? ''}|${sh.type === 'circle' ? 'c' + sh.r : 'r' + sh.hw + 'x' + sh.hh}`;
    if (key !== this.staticKey) {
      this.staticKey = key; this.back.clear();
      drawStatic(this.back, w.geom, kind);
      if (!hubMode) this.hub.hide();
    }
    const A = this.anim, g = this.ground, ab = this.actorsBack, af = this.actorsFront, gl = this.glow, t = this.top, bg = this.bellG;
    A.clear(); g.clear(); ab.clear(); af.clear(); gl.clear(); t.clear(); bg.clear();
    drawAnim(A, time);

    // Reticul pe podea la cursor.
    if (lp.hero.alive) {
      const s = P(lp.hero.aim);
      g.lineStyle(2, PAL.spearGlow, 0.55); g.strokeEllipse(s.x, s.y, 26, 13);
      g.fillStyle(PAL.spearGlow, 0.7); g.fillCircle(s.x, s.y, 2);
    }

    this.drawFloorFx(g, gl, dt);

    // Pericole la sol.
    for (const hz of w.hazards) {
      switch (hz.kind) {
        case 'ember': this.drawEmber(g, gl, t, hz.pos, hz.radius, hz.life / hz.maxLife); break;
        case 'wave': this.drawWave(g, gl, t, hz.center, hz.r, hz.thickness); break;
        case 'seal': this.drawSeal(g, gl, t, hz, this.accOf(w.players.find(q => q.id === hz.owner), w)); break;
        case 'firejet': this.drawFirejet(g, gl, t, hz); break;
        case 'shard': this.drawShard(g, gl, t, hz); break;
      }
    }
    this.magic.draw(w, g, gl, t, time, dt);
    if (!hubMode) this.drawExpeditionGround(g, gl, t, w, lp);
    this.drawBolts(gl, t, dt);
    // Telegraph-uri: umplere pe sol + contur deasupra.
    for (const e of w.enemies) if (e.telegraph) this.drawTelegraph(g, gl, t, e.telegraph);

    // Pickups.
    for (const p of w.pickups) this.drawPickup(g, gl, af, p.kind, p.pos, p.t, p.id);

    // Actori sortați; separare spate/față față de clopot.
    type D = { y: number; fn: () => void };
    const behind: D[] = [], front: D[] = [];
    const push = (y: number, fn: (gg: G) => void) => { (y < 0 ? behind : front).push({ y, fn: () => fn(y < 0 ? ab : af) }); };
    const occluders: Vec[] = [];
    const labelsWanted = new Set<string>();
    for (const pl of w.players) {
      const hero = pl.hero, hs = P(hero.pos), ac = this.accOf(pl, w), local = pl.id === lp.id;
      occluders.push(hs);
      g.fillStyle(0x000000, 0.4); g.fillEllipse(hs.x, hs.y, 34, 15);
      if (!local) { g.lineStyle(2, ac, 0.55); g.strokeEllipse(hs.x, hs.y, 40, 18); }
      const sqv = this.heroSqs.get(pl.id) ?? 0;
      const pose: Pose = { x: hs.x, y: hs.y, sx: 1 + 0.2 * sqv, sy: 1 - 0.2 * sqv, flash: hero.hurtFlash > 0, t: time, accent: ac, dead: !hero.alive };
      push(hs.y, gg => drawHero(gg, hero, pose, time, pl.spear.state === 'held'));
      this.magic.heroOverlay(pl, hs, gl, t, time);
      if (hero.dashT > 0) this.dashGhosts.push({ x: hs.x, y: hs.y, life: 0.2, c: ac });
      if (!local) {
        // Numele și o mică bară de viață deasupra colegului.
        const k = 'n' + pl.id; labelsWanted.add(k);
        let l = this.labels.get(k);
        if (!l) { l = this.scene.add.text(0, 0, pl.name, { fontFamily: 'Georgia, serif', fontSize: '13px', color: hex(ac), stroke: '#0a0706', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5).setDepth(9); this.labels.set(k, l); }
        l.setText(pl.name + (pl.connected ? '' : ' (deconectat)') + (pl.mode !== 'manual' ? ' [auto]' : '')).setColor(hex(ac)).setPosition(hs.x, hs.y - 84);
        const hy = hs.y - 74;
        t.fillStyle(0x000000, 0.8); t.fillRect(hs.x - 21, hy - 1, 42, 6);
        t.fillStyle(ac, 1); t.fillRect(hs.x - 20, hy, 40 * Math.max(0, hero.hp / hero.maxHp), 4);
      }
    }
    this.dashGhosts = this.dashGhosts.filter(d => (d.life -= dt) > 0);
    for (const d of this.dashGhosts) {
      t.fillStyle(d.c, d.life * 1.6); t.fillEllipse(d.x, d.y - 24, 18, 44);
    }

    for (const e of w.enemies) {
      this.lastSeen.set(e.id, e);
      const s = P(e.pos);
      occluders.push(s);
      const sqv = this.sq.get(e.id) ?? 0;
      const sp = this.spawnT.get(e.id);
      let sx = 1 + 0.22 * sqv, sy = 1 - 0.22 * sqv;
      if (sp !== undefined) { const k = 1 - sp / 0.55, ease = 1 - Math.pow(1 - k, 3); sy = Math.max(0.04, ease); sx = 0.7 + 0.3 * ease; }
      const pose: Pose = { x: s.x, y: s.y, sx, sy, flash: e.hitFlash > 0, t: time };
      g.fillStyle(0x000000, 0.42); g.fillEllipse(s.x, s.y, e.radius * 2.2, e.radius * 1.1);
      const hk = w.players.find(q => q.spear.hookedId === e.id);
      if (e.hooked || hk) { g.lineStyle(3, this.accOf(hk, w), 0.9); g.strokeEllipse(s.x, s.y, e.radius * 3, e.radius * 1.5); }
      if (e.vulnerable && e.kind !== 'dummy') {
        const k = 0.6 + 0.4 * Math.sin(time * 10);
        gl.fillStyle(PAL.counter, 0.18 * k); gl.fillEllipse(s.x, s.y, e.radius * 5, e.radius * 2.5);
        g.lineStyle(4, PAL.counter, 0.95); g.strokeEllipse(s.x, s.y, e.radius * 3.4, e.radius * 1.7);
      }
      push(s.y, gg => {
        this.drawEnemy(gg, e, pose);
        if (e.hp < e.maxHp && e.kind !== 'boss' && dummyRole(e) !== 'target') this.hpBar(gg, s.x, s.y - (e.variant === 'bellringer' ? 98 : e.variant === 'echo' ? 66 : e.kind === 'riveter' ? 84 : e.kind === 'dummy' ? (dummyRole(e) === 'valve' ? 82 : 104) : e.variant === 'elite' ? 66 : 46), e.hp / e.maxHp);
      });
      this.enemyExtras(e, s, gl, t, w);
      this.magic.enemyOverlay(e, s, g, gl, t, time);
    }
    for (const d of this.dying) {
      d.t -= dt;
      const s = P(d.e.pos);
      const k = clamp(d.t / (d.e.kind === 'boss' ? 0.6 : 0.28), 0, 1);
      const pose: Pose = { x: s.x, y: s.y, sx: 1 + (1 - k) * 0.5, sy: Math.max(0.03, k), flash: k > 0.3, t: time };
      push(s.y, gg => this.drawEnemy(gg, d.e, pose));
    }
    this.dying = this.dying.filter(d => d.t > 0);
    this.pushProps(w, push, occluders, gl, dt);
    if (hubMode) {
      this.hub.collect(w.geom.obstacles, time, w.time, dt, occluders, push, gl);
      const near = lp.hero.alive ? nearNpc(lp) : null;
      this.hub.overlay(g, gl, t, time, near ? near.id : null);
      this.hub.roadSigns(time);
    }
    this.magic.collect(w, push, gl, time);
    behind.sort((a, b) => a.y - b.y); front.sort((a, b) => a.y - b.y);
    for (const d of behind) d.fn();

    // Clopotul: devine semitransparent dacă ascunde ceva din spatele lui.
    const bellOb = w.geom.obstacles.find(o => o.kind === 'bell');
    const R = bellOb ? bellOb.r : 0, H = R * (hubMode ? 1.55 : 2.15);
    for (const p of w.projectiles) occluders.push(P(p.pos));
    for (const pl of w.players) if (pl.spear.state !== 'held') occluders.push(P(pl.spear.pos));
    for (const e of w.enemies) if (e.telegraph) {
      const c = e.telegraph.kind === 'line' ? e.telegraph.from : e.telegraph.kind === 'rect' ? e.telegraph.origin : e.telegraph.center;
      occluders.push(P(c));
    }
    const hidden = occluders.some(o => o.y < 12 && o.y > -H - 30 && Math.abs(o.x) < R * 1.2);
    this.bellAlpha += ((hidden ? 0.3 : 1) - this.bellAlpha) * (1 - Math.exp(-12 * dt));
    bg.setAlpha(this.bellAlpha);
    if (bellOb) { if (hubMode) drawBellShard(bg, time, this.bellSwing, R); else drawBell(bg, time, this.bellSwing, 0, R); }
    // Siluetă punctată a clopotului când e semitransparent, ca reperul să rămână.
    if (bellOb && this.bellAlpha < 0.9) { gl.fillStyle(PAL.bronzeHot, 0.06); gl.fillEllipse(0, -H * 0.5, R * 1.8, H); }
    for (const d of front) d.fn();

    // Proiectile inamice (deasupra, saturate).
    for (const p of w.projectiles) {
      const s = P(p.pos), a = Math.atan2(p.vel.y, p.vel.x);
      const tail = toScreen(Math.cos(a) * -30, Math.sin(a) * -30);
      gl.lineStyle(10, PAL.danger, 0.4); gl.lineBetween(s.x, s.y - 18, s.x + tail.x, s.y - 18 + tail.y);
      t.lineStyle(4, PAL.dangerHot, 0.9); t.lineBetween(s.x, s.y - 18, s.x + tail.x * 0.6, s.y - 18 + tail.y * 0.6);
      t.fillStyle(0x000000, 1); t.fillCircle(s.x, s.y - 18, 8);
      t.fillStyle(PAL.danger, 1); t.fillCircle(s.x, s.y - 18, 6.5);
      t.fillStyle(0xffffff, 1); t.fillCircle(s.x, s.y - 18, 2.5);
      g.fillStyle(0x000000, 0.4); g.fillEllipse(s.x, s.y, 14, 7);
    }

    // Lovitura scurtă (arc).
    for (const pl of w.players) if (pl.hero.meleeSwing > 0 && pl.hero.alive) this.drawSwing(t, gl, pl, this.accOf(pl, w));

    // Sulița și lanțul: mereu în stratul de sus.
    for (const pl of w.players) this.drawSpear(g, gl, t, w, dt, pl, pl.id === lp.id, this.accOf(pl, w));

    for (const e of w.enemies) if (e.alive && e.kind === 'riveter') this.offscreenArrow(t, gl, P(e.pos), PAL.danger, 0.8);
    this.drawParticles(gl, t, dt);
    this.drawRings(gl, dt);
    this.drawMotes(gl, dt);
    this.updateLabels(w);

    for (const ft of this.texts) {
      ft.life -= dt;
      ft.t.y += ft.vy * dt;
      const k = 1 - ft.life / ft.max;
      ft.t.setScale(1 + (ft.pop - 1) * Math.max(0, 1 - k * 7));
      ft.t.setAlpha(clamp(ft.life * 3, 0, 1));
      if (ft.life <= 0) ft.t.destroy();
    }
    this.texts = this.texts.filter(f => f.life > 0);
    if (this.lastSeen.size > 80) for (const id of this.lastSeen.keys()) { if (!w.enemies.some(e => e.id === id)) { this.lastSeen.delete(id); if (this.lastSeen.size <= 40) break; } }
  }

  private drawEnemy(gg: G, e: Enemy, pose: Pose) {
    switch (e.variant) {
      case 'echo': return drawEcho(gg, e, pose);
      case 'clone': return drawEcho(gg, e, pose, true);
      case 'bellringer': return drawBellringer(gg, e, pose);
      case 'cantor': return drawCantor(gg, e, pose);
      default: break;
    }
    if (e.kind === 'dummy') drawDummy(gg, e, pose);
    else if (e.kind === 'grunt') {
      if (e.variant === 'elite') {
        // Elita: Zgură mai mare, cu coroană de țepi de bronz și crăpături aurii.
        drawGrunt(gg, e, { ...pose, sx: pose.sx * 1.3, sy: pose.sy * 1.3 });
        gg.save(); gg.translateCanvas(pose.x, pose.y); gg.scaleCanvas(pose.sx * 1.3, pose.sy * 1.3);
        for (let i = -2; i <= 2; i++) { gg.fillStyle(0x0a0706, 1); gg.fillTriangle(i * 6 - 5, -30, i * 6 + 5, -30, i * 6, -42 - (2 - Math.abs(i)) * 3); gg.fillStyle(pose.flash ? 0xffffff : PAL.bronzeHot, 1); gg.fillTriangle(i * 6 - 3, -30, i * 6 + 3, -30, i * 6, -39 - (2 - Math.abs(i)) * 3); }
        gg.restore();
      } else drawGrunt(gg, e, pose);
    }
    else if (e.kind === 'riveter') drawRiveter(gg, e, pose);
    else drawBoss(gg, e, pose);
  }

  private pose(s: Vec, sqv: number, _x: boolean, flash: boolean): Pose {
    return { x: s.x, y: s.y, sx: 1 + 0.2 * sqv, sy: 1 - 0.2 * sqv, flash, t: this.time };
  }

  private hpBar(g: G, x: number, y: number, k: number) {
    g.fillStyle(0x000000, 0.8); g.fillRect(x - 19, y - 1, 38, 6);
    g.fillStyle(0xe8d8c0, 1); g.fillRect(x - 18, y, 36 * k, 4);
  }

  /** Elemente peste inamici: stele la amețeală, etichetă la fereastra de contraatac. */
  private enemyExtras(e: Enemy, s: Vec, gl: G, t: G, w: World) {
    const top = e.variant === 'cantor' ? 190 : e.kind === 'boss' ? 168 : e.variant === 'bellringer' ? 100 : e.kind === 'riveter' ? 84 : e.variant === 'echo' ? 70 : 50;
    const g = this.ground, tm = this.time;
    if (e.variant === 'bellringer' && e.alive) {
      // Raza de legare (punctată) și legăturile vizibile spre aliații protejați.
      const R = e.guardRadius ?? 0;
      if (R > 0) { g.lineStyle(2, PAL.candle, 0.3 + 0.1 * Math.sin(tm * 3)); this.dashedPoly(g, Array.from({ length: 36 }, (_, i) => ({ x: e.pos.x + Math.cos((i / 36) * Math.PI * 2) * R, y: e.pos.y + Math.sin((i / 36) * Math.PI * 2) * R })), 14, Math.floor(tm * 6)); gl.fillStyle(PAL.candle, 0.03); gl.fillEllipse(s.x, s.y, R * 2 * SQ2, R * SQ2); }
    }
    if (e.guardId !== undefined && e.alive) {
      const rg = w.enemyById(e.guardId);
      if (rg && rg.alive) {
        const a = { x: s.x, y: s.y - 34 }, b = P(rg.pos), bb = { x: b.x, y: b.y - 70 };
        const sag = 16, pts: Vec[] = [];
        for (let i = 0; i <= 14; i++) { const f = i / 14; pts.push({ x: a.x + (bb.x - a.x) * f + Math.sin(tm * 3 + f * 6) * 2, y: a.y + (bb.y - a.y) * f + Math.sin(f * Math.PI) * sag }); }
        t.lineStyle(6, 0x000000, 0.55); t.beginPath(); pts.forEach((p, i) => (i ? t.lineTo(p.x, p.y) : t.moveTo(p.x, p.y))); t.strokePath();
        t.lineStyle(2.6, PAL.candle, 0.95); t.beginPath(); pts.forEach((p, i) => (i ? t.lineTo(p.x, p.y) : t.moveTo(p.x, p.y))); t.strokePath();
        gl.lineStyle(10, PAL.candle, 0.18); gl.beginPath(); pts.forEach((p, i) => (i ? gl.lineTo(p.x, p.y) : gl.moveTo(p.x, p.y))); gl.strokePath();
        for (let i = 2; i < 14; i += 4) { t.fillStyle(0xffffff, 0.9); t.fillCircle(pts[i].x, pts[i].y, 2.4); }
        // Scutul protejatului: pictogramă deasupra capului.
        const sy = s.y - top - 12 + Math.sin(tm * 3 + e.id) * 2;
        t.fillStyle(0x000000, 0.9); t.fillRoundedRect(s.x - 9, sy - 11, 18, 21, 5); t.fillStyle(PAL.candle, 1); t.fillRoundedRect(s.x - 7, sy - 9, 14, 17, 4); t.fillStyle(0x0a2a14, 1); t.fillRect(s.x - 1, sy - 6, 2, 10); t.fillRect(s.x - 4, sy - 2, 8, 2);
      }
    }
    if (e.variant === 'elite' && (e.aura ?? 0) > 0 && e.alive) {
      const R = e.aura ?? 0, pu = 0.6 + 0.4 * Math.sin(tm * 4);
      g.lineStyle(3, PAL.bronzeHot, 0.5 * pu); g.strokeEllipse(s.x, s.y, R * 2 * SQ2, R * SQ2); gl.fillStyle(PAL.bronzeHot, 0.07); gl.fillEllipse(s.x, s.y, R * 2 * SQ2, R * SQ2);
    }
    if (e.variant === 'cantor' && e.alive) {
      // Glasul: arce concentrice (undă sonoră) care pleacă din gură spre direcția de privire.
      const f = sdir(e.facing), act = e.state !== 'idle' && e.state !== 'stunned' ? 1 : 0.5;
      for (let i = 0; i < 4; i++) {
        const k = (tm * 0.9 + i / 4) % 1, r = 20 + k * 120;
        t.lineStyle(3 * (1 - k) + 1, PAL.echo, 0.55 * (1 - k) * act); t.beginPath();
        for (let j = -6; j <= 6; j++) { const a = Math.atan2(f.y, f.x) + j * 0.12; const x = s.x + f.x * 10 + Math.cos(a) * r, y = s.y - 112 + f.y * 5 + Math.sin(a) * r * 0.6; if (j === -6) t.moveTo(x, y); else t.lineTo(x, y); }
        t.strokePath();
        gl.lineStyle(8 * (1 - k), PAL.echoDeep, 0.2 * (1 - k) * act); gl.strokeEllipse(s.x, s.y - 112, r * 2, r * 1.2);
      }
    }
    if (e.stun > 0 || e.state === 'stunned') {
      for (let i = 0; i < 3; i++) {
        const a = this.time * 5 + (i * Math.PI * 2) / 3;
        const x = s.x + Math.cos(a) * 20, y = s.y - top + Math.sin(a) * 6;
        t.fillStyle(0x000000, 1); t.fillCircle(x, y, 5.5);
        t.fillStyle(PAL.counter, 1); t.fillCircle(x, y, 4);
      }
    }
    if (e.kind === 'boss' && e.state === 'slamRecover') {
      const k = 0.7 + 0.3 * Math.sin(this.time * 12);
      gl.fillStyle(PAL.counter, 0.2 * k); gl.fillEllipse(s.x, s.y - 60, 220, 220);
    }
  }

  private updateLabels(w: World) {
    const want = new Set<string>();
    for (const e of w.enemies) {
      if (e.kind === 'dummy' && e.alive) {
        const k = 'd' + e.id, s = P(e.pos);
        want.add(k);
        let l = this.labels.get(k);
        const role = dummyRole(e);
        const txt = role === 'valve' ? 'SUPAPĂ' : role === 'target' ? 'ȚINTĂ — Q sau E' : 'DOAR LA RETUR';
        const colr = role === 'valve' ? '#ffa23a' : role === 'target' ? '#ffd27a' : '#4fe3ff';
        if (!l) {
          l = this.scene.add.text(0, 0, txt, { fontFamily: 'Georgia, serif', fontSize: '11px', color: colr, stroke: '#0a0706', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5).setDepth(9);
          this.labels.set(k, l);
        }
        l.setPosition(s.x, s.y - (dummyRole(e) === 'valve' ? 92 : dummyRole(e) === 'target' ? 94 : 116));
      }
      if (e.kind === 'boss' && (e.state === 'slamRecover' || e.state === 'stunned')) {
        const k = 'b' + e.id, s = P(e.pos);
        want.add(k);
        let l = this.labels.get(k);
        if (!l) {
          l = this.scene.add.text(0, 0, '', { fontFamily: 'Georgia, serif', fontSize: '22px', color: '#ffe060', stroke: '#0a0706', strokeThickness: 5, fontStyle: 'bold' }).setOrigin(0.5).setDepth(9);
          this.labels.set(k, l);
        }
        l.setText(e.state === 'stunned' ? 'AMEȚIT — LOVEȘTE!' : 'CIOCAN ÎNFIPT — CONTRAATACĂ!');
        l.setPosition(s.x, s.y - 196 + Math.sin(this.time * 8) * 3);
        l.setColor(hex(PAL.counter));
      }
    }
    const exN = this.lastW?.phase !== 'hub' ? (this.lastW?.dungeon?.exits?.length ?? 0) : 0;
    for (const [k, l] of this.labels) if (!want.has(k) && !(k[0] === 'n' && this.lastW?.players.some(q => 'n' + q.id === k && q.id !== this.localId())) && !(k[0] === 'x' && exN >= 2)) { l.destroy(); this.labels.delete(k); }
  }

  // -------------------------------------------------------------------------------------------------- efecte sol
  private drawFloorFx(g: G, gl: G, dt: number) {
    for (const f of this.floorFx) {
      f.t += dt;
      const k = 1 - f.t / f.max, s = P(f);
      if (f.kind === 'spawn') {
        gl.fillStyle(f.color, 0.45 * k); gl.fillEllipse(s.x, s.y, f.r * 2.6, f.r * 1.3);
        g.lineStyle(3, f.color, k);
        for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.4; g.lineBetween(s.x, s.y, s.x + Math.cos(a) * f.r * 1.2, s.y + Math.sin(a) * f.r * 0.6); }
      } else if (f.kind === 'glyph') {
        const rr = f.r * (1.2 - 0.2 * k);
        gl.fillStyle(f.color, 0.35 * k); gl.fillEllipse(s.x, s.y, rr * 2 * SQ2, rr * SQ2);
        g.lineStyle(3, f.color, k);
        for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + (1 - k) * 3, p = P({ x: f.x + Math.cos(a) * rr, y: f.y + Math.sin(a) * rr }), q = P({ x: f.x + Math.cos(a) * rr * 0.72, y: f.y + Math.sin(a) * rr * 0.72 }); g.lineBetween(p.x, p.y, q.x, q.y); }
      } else if (f.kind === 'scorch') {
        g.fillStyle(0x000000, 0.45 * k); g.fillEllipse(s.x, s.y, f.r * 2.6, f.r * 1.3);
        gl.fillStyle(f.color, 0.3 * k); gl.fillEllipse(s.x, s.y, f.r * 2, f.r);
      } else {
        g.lineStyle(4, 0x0a0706, k);
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2 + 0.2, r = f.r * (0.6 + 0.9 * (1 - k * 0.2) * (0.6 + ((i * 7) % 5) / 8));
          g.lineBetween(s.x, s.y, s.x + Math.cos(a) * r * 1.4, s.y + Math.sin(a) * r * 0.7);
        }
        g.lineStyle(2, f.color, k * 0.9);
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2 + 0.2, r = f.r * (0.6 + 0.9 * (1 - k * 0.2) * (0.6 + ((i * 7) % 5) / 8));
          g.lineBetween(s.x, s.y, s.x + Math.cos(a) * r * 1.4, s.y + Math.sin(a) * r * 0.7);
        }
      }
    }
    this.floorFx = this.floorFx.filter(f => f.t < f.max);
  }

  private drawSeal(g: G, gl: G, t: G, hz: Extract<Hazard, { kind: 'seal' }>, ac: number) {
    const s = P(hz.pos), r = hz.radius, k = Math.max(0, hz.life / hz.maxLife), tm = this.time;
    const rx = r * 2 * SQ2, ry = r * SQ2, fade = Math.min(1, hz.life / 0.6);
    const blink = hz.explosive && hz.life < 1.2 ? 0.55 + 0.45 * Math.sin(tm * 28) : 1;
    g.fillStyle(0x140803, 0.5 * fade); g.fillEllipse(s.x, s.y, rx * 1.05, ry * 1.05);
    g.fillStyle(PAL.ember, 0.16 * fade); g.fillEllipse(s.x, s.y, rx * 0.95, ry * 0.95);
    g.lineStyle(6, 0x000000, 0.6 * fade); g.strokeEllipse(s.x, s.y, rx, ry);
    g.lineStyle(3, ac, 0.95 * fade * blink); g.strokeEllipse(s.x, s.y, rx, ry);
    g.lineStyle(1.5, ac, 0.5 * fade); g.strokeEllipse(s.x, s.y, rx * 0.62, ry * 0.62);
    gl.lineStyle(10, ac, 0.22 * fade); gl.strokeEllipse(s.x, s.y, rx, ry);
    gl.fillStyle(0xff8a1a, 0.2 * fade); gl.fillEllipse(s.x, s.y - 3, rx * 0.9, ry * 0.9);
    // Glife care se rotesc pe inel.
    const n = hz.explosive ? 10 : 8;
    for (let i = 0; i < n; i++) {
      const a = tm * (hz.explosive ? 1.3 : 0.7) + (i * Math.PI * 2) / n;
      const p = P({ x: hz.pos.x + Math.cos(a) * r, y: hz.pos.y + Math.sin(a) * r }), q = P({ x: hz.pos.x + Math.cos(a) * r * 0.8, y: hz.pos.y + Math.sin(a) * r * 0.8 });
      g.lineStyle(3, 0x000000, 0.7 * fade); g.lineBetween(p.x, p.y, q.x, q.y);
      g.lineStyle(2, i % 2 ? 0xffffff : ac, 0.9 * fade); g.lineBetween(p.x, p.y, q.x, q.y);
      g.fillStyle(PAL.ember, 0.9 * fade); g.fillCircle(p.x, p.y, 2.2);
    }
    // Sigiliu central: triunghi dublu (stea) — mai mare și alb-auriu la varianta explozivă.
    const sr = r * (hz.explosive ? 0.5 : 0.36), rot = tm * 0.6;
    for (const off of [0, Math.PI]) {
      g.lineStyle(2.5, hz.explosive ? 0xfff0b0 : ac, 0.9 * fade * blink); g.beginPath();
      for (let i = 0; i <= 3; i++) { const a = rot + off + (i * Math.PI * 2) / 3, p = P({ x: hz.pos.x + Math.cos(a) * sr, y: hz.pos.y + Math.sin(a) * sr }); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
      g.strokePath();
    }
    // Flăcări.
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.5, rr = r * (0.28 + 0.5 * ((i * 5) % 3) / 3), fl = Math.sin(tm * 14 + i * 2) * 0.5 + 0.5;
      const p = P({ x: hz.pos.x + Math.cos(a) * rr, y: hz.pos.y + Math.sin(a) * rr }), hgt = (10 + fl * 12) * fade;
      t.fillStyle(0xff7a1a, 0.85 * fade); t.fillTriangle(p.x - 6, p.y, p.x + 6, p.y, p.x, p.y - hgt);
      t.fillStyle(0xfff0a0, 0.9 * fade); t.fillTriangle(p.x - 3, p.y, p.x + 3, p.y, p.x, p.y - hgt * 0.6);
    }
    if (hz.explosive) {
      // Fitilul: inel care se strânge spre centru cât timp se scurge; ultima secundă pulsează alb.
      const f = 0.3 + 0.7 * k;
      t.lineStyle(3, 0xffffff, 0.85 * fade); t.strokeEllipse(s.x, s.y, rx * f, ry * f);
      gl.fillStyle(0xffffff, (hz.life < 1 ? 0.25 : 0.1) * blink); gl.fillEllipse(s.x, s.y - 4, rx * 0.5, ry * 0.5);
    }
  }

  private drawFirejet(g: G, gl: G, t: G, hz: Extract<Hazard, { kind: 'firejet' }>) {
    const o = hz.origin, d = hz.dir, n = { x: -d.y, y: d.x }, hw = hz.width / 2;
    const quad = (L: number, kk = 1, from = 0): Vec[] => [
      { x: o.x + n.x * hw * kk + d.x * from, y: o.y + n.y * hw * kk + d.y * from }, { x: o.x + n.x * hw * kk + d.x * L, y: o.y + n.y * hw * kk + d.y * L },
      { x: o.x - n.x * hw * kk + d.x * L, y: o.y - n.y * hw * kk + d.y * L }, { x: o.x - n.x * hw * kk + d.x * from, y: o.y - n.y * hw * kk + d.y * from }];
    if (hz.state === 'idle') {
      g.lineStyle(1.5, PAL.dangerDeep, 0.3); this.dashedPoly(g, quad(hz.length), 18, 0);
    } else if (hz.state === 'warn') {
      this.drawTelegraph(g, gl, t, { kind: 'rect', origin: o, dir: d, length: hz.length, width: hz.width, progress: Math.min(1, hz.t / hz.warn) });
    } else {
      const a = Math.min(1, (hz.fire - hz.t) / 0.2 + 0.2), L = hz.length;
      g.fillStyle(PAL.dangerDeep, 0.9 * a); this.polyIso(g, quad(L)); g.fillPath();
      g.fillStyle(0xd8381a, 0.9 * a); this.polyIso(g, quad(L, 0.82)); g.fillPath();
      g.fillStyle(PAL.lavaCore, 0.9 * a); this.polyIso(g, quad(L, 0.5)); g.fillPath();
      g.fillStyle(0xffffff, 0.85 * a); this.polyIso(g, quad(L, 0.2)); g.fillPath();
      gl.fillStyle(0xff7a1a, 0.3 * a); this.polyIso(gl, quad(L, 1.25)); gl.fillPath();
      for (let i = 0; i < Math.floor(L / 34); i++) {
        const q = ((i * 34 + this.time * 520) % L), lat = Math.sin(i * 7.3 + this.time * 9) * hw * 0.8;
        const p = P({ x: o.x + d.x * q + n.x * lat, y: o.y + d.y * q + n.y * lat }), hgt = (22 + 18 * Math.abs(Math.sin(i * 3 + this.time * 16))) * a;
        t.fillStyle(PAL.lavaCore, 0.85 * a); t.fillTriangle(p.x - 9, p.y, p.x + 9, p.y, p.x, p.y - hgt);
        t.fillStyle(0xffffff, 0.8 * a); t.fillTriangle(p.x - 4, p.y, p.x + 4, p.y, p.x, p.y - hgt * 0.6);
      }
      g.lineStyle(3, 0xffffff, 0.9 * a); this.polyIso(g, quad(L)); g.strokePath();
      g.lineStyle(2, PAL.danger, a); this.polyIso(g, quad(L, 0.9)); g.strokePath();
    }
  }

  private drawShard(g: G, gl: G, t: G, hz: Extract<Hazard, { kind: 'shard' }>) {
    const s = P(hz.pos);
    if (hz.state === 'warn') {
      const k = Math.min(1, hz.t / hz.warn);
      this.drawTelegraph(g, gl, t, { kind: 'circle', center: hz.pos, radius: hz.radius, progress: k });
      const h = Math.pow(1 - k, 2) * 460, sy = s.y - h - 30;
      t.fillStyle(0x000000, 1); t.fillTriangle(s.x - 17, sy - 6, s.x + 17, sy - 6, s.x + 2, sy + 40);
      t.fillStyle(PAL.bossMetal, 1); t.fillTriangle(s.x - 13, sy - 4, s.x + 13, sy - 4, s.x + 1, sy + 34);
      t.fillStyle(PAL.bronzeHot, 1); t.fillTriangle(s.x - 13, sy - 4, s.x - 2, sy - 4, s.x + 1, sy + 34);
      gl.fillStyle(PAL.bronzeHot, 0.25); gl.fillEllipse(s.x, sy + 12, 60, 80);
    } else {
      const k = Math.min(1, hz.t / 0.35), rx = hz.radius * 2 * SQ2, ry = hz.radius * SQ2;
      g.fillStyle(0xffffff, 0.55 * (1 - k)); g.fillEllipse(s.x, s.y, rx, ry);
      g.fillStyle(PAL.danger, 0.5 * (1 - k)); g.fillEllipse(s.x, s.y, rx, ry);
      gl.fillStyle(PAL.bronzeHot, 0.4 * (1 - k)); gl.fillEllipse(s.x, s.y, rx * 1.3, ry * 1.3);
      t.lineStyle(4, 0xffffff, 1 - k); t.strokeEllipse(s.x, s.y, rx * (0.7 + 0.5 * k), ry * (0.7 + 0.5 * k));
    }
  }

  /** Fulgerele: arc electric zimțat (alb în miez, bronz la margine, strălucire în culoarea jucătorului), reajustat la ~25 Hz. */
  private drawBolts(gl: G, t: G, dt: number) {
    for (const b of this.bolts) {
      b.life -= dt;
      const k = Math.max(0, b.life / b.max), a = P(b.a), z = b.chain ? 26 : 34;
      const e = P(b.b), ax = a.x, ay = a.y - z, bx = e.x, by = e.y - 26;
      const L = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / L, ny = (bx - ax) / L;
      const segs = Math.max(4, Math.round(L / 28)), seed = Math.floor(this.time * 25);
      const pts: Vec[] = [];
      for (let i = 0; i <= segs; i++) {
        const f = i / segs, amp = i === 0 || i === segs ? 0 : (hash2(i, seed) - 0.5) * 36 * Math.sin(f * Math.PI) + 4;
        pts.push({ x: ax + (bx - ax) * f + nx * amp, y: ay + (by - ay) * f + ny * amp });
      }
      const line = (g: G, w: number, c: number, al: number) => { g.lineStyle(w, c, al); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.strokePath(); };
      line(gl, 18, b.color, 0.3 * k); line(gl, 9, PAL.bronzeHot, 0.35 * k);
      line(t, 6, 0x000000, 0.5 * k); line(t, 4.5, PAL.bronzeHot, 0.95 * k); line(t, 2.4, b.color === PAL.spearGlow ? 0xbff6ff : b.color, k); line(t, 1.2, 0xffffff, k);
      for (let f = 0; f < 2; f++) { // ramificații
        const i = 1 + Math.floor(hash2(f + 3, seed) * (segs - 1)), p = pts[Math.min(i, segs - 1)];
        const sx = (hash2(f, seed + 1) - 0.5) * 70, sy = (hash2(f + 9, seed) - 0.5) * 40;
        t.lineStyle(1.8, 0xffffff, 0.8 * k); t.lineBetween(p.x, p.y, p.x + sx, p.y + sy);
        gl.lineStyle(5, b.color, 0.3 * k); gl.lineBetween(p.x, p.y, p.x + sx, p.y + sy);
      }
      gl.fillStyle(0xffffff, 0.5 * k); gl.fillCircle(bx, by, 14 + 8 * k);
      if (b.chain) { t.fillStyle(0x000000, 0.8 * k); t.fillCircle(ax, ay, 7); t.fillStyle(PAL.bronzeHot, k); t.fillCircle(ax, ay, 5); t.fillStyle(0xffffff, k); t.fillCircle(ax, ay, 2.5); }
    }
    this.bolts = this.bolts.filter(b => b.life > 0);
  }

  /** Elemente ale expediției la sol: ținta altarului, progresul ridicării colegilor. */
  private drawExpeditionGround(g: G, gl: G, t: G, w: World, lp: Player) {
    const dg = w.dungeon; if (!dg) return;
    if (dg.altar) {
      const s = P(dg.altar.target), done = dg.altar.hit[lp.id], pu = 0.6 + 0.4 * Math.sin(this.time * 4);
      const c = done ? 0x6dff8a : PAL.relic;
      g.lineStyle(3, c, (done ? 0.5 : 0.9) * pu); g.strokeEllipse(s.x, s.y, 140 * SQ2, 70 * SQ2);
      g.lineStyle(2, c, 0.5); g.strokeEllipse(s.x, s.y, 80 * SQ2, 40 * SQ2);
      gl.fillStyle(c, 0.12 * pu); gl.fillEllipse(s.x, s.y, 140 * SQ2, 70 * SQ2);
    }
    for (const [pid, prog] of Object.entries(dg.revive)) {
      const pl = w.players.find(q => q.id === pid); if (!pl) continue;
      const s = P(pl.hero.pos), rr = 46;
      g.lineStyle(3, 0x000000, 0.7); g.strokeEllipse(s.x, s.y, rr * 2, rr);
      t.lineStyle(4, PAL.relic, 1); t.beginPath();
      for (let i = 0; i <= 40 * prog; i++) { const a = -Math.PI / 2 + (i / 40) * Math.PI * 2; if (i) t.lineTo(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr * 0.5); else t.moveTo(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr * 0.5); }
      t.strokePath();
      gl.fillStyle(PAL.relic, 0.2 * prog); gl.fillEllipse(s.x, s.y, rr * 3, rr * 1.5);
      t.fillStyle(0x000000, 1); t.fillRect(s.x - 2, s.y - 56, 4, 14); t.fillRect(s.x - 7, s.y - 51, 14, 4);
      t.fillStyle(PAL.relic, 1); t.fillRect(s.x - 1, s.y - 55, 2, 12); t.fillRect(s.x - 6, s.y - 50, 12, 2);
    }
  }

  /** Obstacole, poarta și zona ei: împinse în listele sortate pe adâncime. */
  private pushProps(w: World, push: (y: number, fn: (gg: G) => void) => void, occluders: Vec[], gl: G, dt: number) {
    const dg = w.dungeon, tm = this.time;
    const g = this.ground;
    const hubMode = w.phase === 'hub', crypt = this.kindNow === 'crypt';
    if (hubMode) return;
    w.geom.obstacles.forEach((ob, idx) => {
      if (ob.kind === 'bell') return;
      const s = P(ob.pos), hw = ob.r * SQ2;
      const hgt = ob.kind === 'pillar' ? Math.max(26, Math.min(150, ob.r * 4.2)) : ob.kind === 'conductor' ? 160 : 120;
      const hid = occluders.some(q => Math.abs(q.x - s.x) < hw + 12 && q.y < s.y - 4 && q.y > s.y - hgt - 20);
      const prev = this.obsAlpha.get(idx) ?? 1, al = prev + ((hid ? 0.35 : 1) - prev) * (1 - Math.exp(-12 * dt));
      this.obsAlpha.set(idx, al);
      push(s.y, gg => {
        if (ob.kind === 'pillar') { if (crypt) drawCryptPillar(gg, s.x, s.y, ob.r, al, tm); else drawPillar(gg, s.x, s.y, ob.r, al); }
        else if (ob.kind === 'conductor') drawConductor(gg, gl, s.x, s.y, ob.r, tm, Math.max(this.magic.conductorHeat / 1.2, w.hazards.some(h => h.kind === 'storm') ? 0.6 : 0));
        else if (ob.kind === 'furnace') {
          const jz = w.hazards.find(h => h.kind === 'firejet' && Math.hypot(h.origin.x - (ob.pos.x + h.dir.x * ob.r), h.origin.y - (ob.pos.y + h.dir.y * ob.r)) < 14) as Extract<Hazard, { kind: 'firejet' }> | undefined;
          let jv: JetView | null = null;
          if (jz) { const sd = P(jz.dir); jv = { state: jz.state, k: jz.state === 'warn' ? jz.t / jz.warn : 1, dx: sd.x, dy: sd.y }; }
          drawFurnace(gg, gl, s.x, s.y, ob.r, tm, jv);
        } else if (ob.kind === 'altar') drawAltar(gg, gl, s.x, s.y, ob.r, tm, dg?.altar?.chosen[this.localId(w) ?? ''] ? 1 : 0);
      });
    });
    const exits = dg?.exits ?? [];
    if (dg && exits.length >= 2) {
      const LAB: Record<string, string> = { elite: 'Elita: luptă grea', challenge: 'Provocarea: poziționare' };
      exits.forEach((ex, i) => {
        const xs = ex as { pos: Vec; radius: number; open: boolean; kind?: string; label?: string; name?: string };
        const sp = P(xs.pos), r = xs.radius, open = xs.open;
        this.exitK[i] = (this.exitK[i] ?? 0) + ((open ? 1 : 0) - (this.exitK[i] ?? 0)) * (1 - Math.exp(-5 * dt));
        const pu = 0.6 + 0.4 * Math.sin(tm * 4), rx = r * 2 * SQ2, ry = r * SQ2, col = i === 0 ? PAL.bronzeHot : PAL.spearGlow;
        g.fillStyle(col, open ? 0.1 + 0.06 * pu : 0.05); g.fillEllipse(sp.x, sp.y, rx, ry);
        g.lineStyle(3, col, open ? 0.9 : 0.4); g.strokeEllipse(sp.x, sp.y, rx, ry);
        if (open) { gl.lineStyle(10, col, 0.18 * pu); gl.strokeEllipse(sp.x, sp.y, rx, ry); }
        const name = xs.label ?? xs.name ?? LAB[xs.kind ?? (i === 0 ? 'elite' : 'challenge')] ?? 'Poarta ' + (i + 1);
        const k = 'x' + i; let lb = this.labels.get(k);
        if (!lb) { lb = this.scene.add.text(0, 0, name, { fontFamily: 'Georgia, serif', fontSize: '15px', color: hex(col), stroke: '#0a0706', strokeThickness: 5, fontStyle: 'bold' }).setOrigin(0.5).setDepth(9); this.labels.set(k, lb); }
        lb.setText(name).setPosition(sp.x, sp.y - 160).setAlpha(open ? 1 : 0.65);
        const v = { open, k: this.exitK[i], hold: 0, inGate: 0, needed: 0, radius: r };
        push(sp.y - 6, gg => drawGate(gg, gl, sp.x, sp.y, v, tm));
      });
    } else if (dg && dg.gatePos) {
      const gp = dg.gatePos, s = P(gp), r = dg.gateZoneRadius;
      this.gateK += ((dg.gateOpen ? 1 : 0) - this.gateK) * (1 - Math.exp(-5 * dt));
      const open = dg.gateOpen, pu = 0.6 + 0.4 * Math.sin(tm * 4), rx = r * 2 * SQ2, ry = r * SQ2;
      // Zona de trecere: aurie când poarta e deschisă, bronz stins când e închisă.
      g.fillStyle(open ? PAL.relic : PAL.bronzeDark, open ? 0.12 + 0.06 * pu : 0.08); g.fillEllipse(s.x, s.y, rx, ry);
      g.lineStyle(3, open ? PAL.relic : PAL.bronzeDark, open ? 0.9 : 0.5); if (open) g.strokeEllipse(s.x, s.y, rx, ry); else this.dashedPoly(g, Array.from({ length: 24 }, (_, i) => ({ x: gp.x + Math.cos(i / 24 * Math.PI * 2) * r, y: gp.y + Math.sin(i / 24 * Math.PI * 2) * r })), 12, 0);
      if (open) {
        gl.lineStyle(10, PAL.relic, 0.18 * pu); gl.strokeEllipse(s.x, s.y, rx, ry);
        if (dg.gateHold > 0) {
          this.top.lineStyle(7, 0x000000, 0.7); this.top.strokeEllipse(s.x, s.y, rx, ry);
          this.top.lineStyle(5, 0xffffff, 1); this.top.beginPath();
          for (let i = 0; i <= 60 * dg.gateHold; i++) { const a = -Math.PI / 2 + (i / 60) * Math.PI * 2, p = P({ x: gp.x + Math.cos(a) * r, y: gp.y + Math.sin(a) * r }); if (i) this.top.lineTo(p.x, p.y); else this.top.moveTo(p.x, p.y); }
          this.top.strokePath();
        }
      }
      const v = { open, k: this.gateK, hold: dg.gateHold, inGate: dg.inGate, needed: dg.needed, radius: r };
      push(s.y - 6, gg => drawGate(gg, gl, s.x, s.y, v, tm));
    }
  }

  /** Jar pe lanț: pâlcuri de flăcări aurii cu margine cyan (aparțin jucătorului), distincte de dușmani. */
  private drawEmber(g: G, gl: G, t: G, pos: Vec, r: number, k: number) {
    const s = P(pos);
    g.fillStyle(0x1a0a02, 0.55 * k); g.fillEllipse(s.x, s.y, r * 3.1, r * 1.55);
    g.fillStyle(PAL.ember, 0.35 + 0.4 * k); g.fillEllipse(s.x, s.y, r * 2.5, r * 1.25);
    g.lineStyle(2, PAL.spearGlow, 0.6 * k); g.strokeEllipse(s.x, s.y, r * 2.7, r * 1.35);
    gl.fillStyle(0xff8a1a, 0.25 * k); gl.fillEllipse(s.x, s.y - 4, r * 3.4, r * 1.7);
    const fl = Math.sin(this.time * 17 + pos.x * 0.1) * 0.5 + 0.5;
    t.fillStyle(0xfff0a0, 0.8 * k); t.fillTriangle(s.x - 6, s.y, s.x + 6, s.y, s.x + (fl - 0.5) * 6, s.y - 14 - fl * 12 * k);
    t.fillStyle(PAL.ember, 0.9 * k); t.fillTriangle(s.x - 10, s.y + 1, s.x - 1, s.y, s.x - 6 + fl * 4, s.y - 10 - fl * 6);
  }

  private drawWave(g: G, gl: G, t: G, c: Vec, r: number, thick: number) {
    const s = P(c), rx = r * 2 * SQ2, ry = r * SQ2;
    g.lineStyle(thick * 0.9, PAL.danger, 0.55); g.strokeEllipse(s.x, s.y, rx, ry);
    gl.lineStyle(thick * 1.4, PAL.danger, 0.3); gl.strokeEllipse(s.x, s.y, rx, ry);
    t.lineStyle(3.5, 0xffffff, 0.95); t.strokeEllipse(s.x, s.y, rx + thick * 0.8, ry + thick * 0.4);
    t.lineStyle(3.5, PAL.dangerHot, 0.95); t.strokeEllipse(s.x, s.y, rx - thick * 0.8, ry - thick * 0.4);
  }

  private polyIso(g: G, pts: Vec[]) {
    g.beginPath();
    pts.forEach((p, i) => { const s = P(p); if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y); });
    g.closePath();
  }

  private dashedPoly(g: G, pts: Vec[], dash: number, off: number) {
    for (let i = 0; i < pts.length; i++) {
      const a = P(pts[i]), b = P(pts[(i + 1) % pts.length]);
      const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.floor(L / dash));
      for (let k = 0; k < n; k += 2) {
        const t0 = ((k + off) % n) / n, t1 = Math.min(1, t0 + 1 / n);
        g.lineBetween(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0, a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
      }
    }
  }

  private drawTelegraph(g: G, gl: G, t: G, tg: Telegraph) {
    const pulse = 0.75 + 0.25 * Math.sin(this.time * 18);
    if (tg.kind === 'line' || tg.kind === 'rect') {
      const o = tg.kind === 'line' ? tg.from : tg.origin;
      const d = tg.dir, n = { x: -d.y, y: d.x }, hw = tg.width / 2;
      const quad = (L: number, k = 1): Vec[] => [
        { x: o.x + n.x * hw * k, y: o.y + n.y * hw * k }, { x: o.x + n.x * hw * k + d.x * L, y: o.y + n.y * hw * k + d.y * L },
        { x: o.x - n.x * hw * k + d.x * L, y: o.y - n.y * hw * k + d.y * L }, { x: o.x - n.x * hw * k, y: o.y - n.y * hw * k },
      ];
      const thin = tg.kind === 'line'; // linia Nituitorului: umplere slabă, contur clar (nu acoperă eroul)
      const og = tg.kind === 'rect' ? g : t; // dreptunghiul slam-ului: conturul sub actori, corpul bossului rămâne vizibil
      g.fillStyle(PAL.dangerDeep, thin ? 0.22 : 0.5); this.polyIso(g, quad(tg.length)); g.fillPath();
      g.fillStyle(PAL.danger, thin ? 0.08 + 0.06 * pulse : 0.3 + 0.2 * pulse); this.polyIso(g, quad(tg.length)); g.fillPath();
      const pr = Math.max(0.02, tg.progress);
      g.fillStyle(PAL.danger, thin ? 0.22 : 0.7); this.polyIso(g, quad(tg.length * pr)); g.fillPath();
      if (!thin) { gl.fillStyle(PAL.danger, 0.22); this.polyIso(gl, quad(tg.length * pr)); gl.fillPath(); }
      // Marginea de avans a umplerii.
      const a1 = P({ x: o.x + n.x * hw + d.x * tg.length * pr, y: o.y + n.y * hw + d.y * tg.length * pr });
      const a2 = P({ x: o.x - n.x * hw + d.x * tg.length * pr, y: o.y - n.y * hw + d.y * tg.length * pr });
      og.lineStyle(4, 0xffffff, 0.9); og.lineBetween(a1.x, a1.y, a2.x, a2.y);
      const locked = tg.kind === 'line' ? tg.locked : true;
      og.lineStyle(locked ? 3.5 : 2.5, locked ? 0xffffff : PAL.dangerHot, 0.95);
      if (locked) { this.polyIso(og, quad(tg.length)); og.strokePath(); if (!thin) { og.lineStyle(2, PAL.danger, 1); this.polyIso(og, quad(tg.length, 0.82)); og.strokePath(); } }
      else this.dashedPoly(og, quad(tg.length), 14, Math.floor(this.time * 14));
      if (tg.kind === 'rect') {
        // Hașuri de pericol.
        g.lineStyle(3, 0x000000, 0.4);
        for (let L = 20; L < tg.length; L += 34) { const a = P({ x: o.x + n.x * hw + d.x * L, y: o.y + n.y * hw + d.y * L }); const b = P({ x: o.x - n.x * hw + d.x * (L + 18), y: o.y - n.y * hw + d.y * (L + 18) }); g.lineBetween(a.x, a.y, b.x, b.y); }
      }
    } else if (tg.kind === 'circle') {
      const s = P(tg.center), rx = tg.radius * 2 * SQ2, ry = tg.radius * SQ2;
      g.fillStyle(PAL.dangerDeep, 0.5); g.fillEllipse(s.x, s.y, rx, ry);
      g.fillStyle(PAL.danger, 0.3 + 0.2 * pulse); g.fillEllipse(s.x, s.y, rx, ry);
      g.fillStyle(PAL.danger, 0.7); g.fillEllipse(s.x, s.y, rx * Math.max(0.05, tg.progress), ry * Math.max(0.05, tg.progress));
      gl.fillStyle(PAL.danger, 0.2); gl.fillEllipse(s.x, s.y, rx, ry);
      t.lineStyle(4, 0xffffff, 0.95); t.strokeEllipse(s.x, s.y, rx, ry);
      t.lineStyle(2, PAL.danger, 1); t.strokeEllipse(s.x, s.y, rx * 0.93, ry * 0.93);
    } else {
      const s = P(tg.center), rx = tg.radius * 2 * SQ2, ry = tg.radius * SQ2;
      g.lineStyle(8 + 16 * tg.progress, PAL.danger, 0.45 + 0.4 * tg.progress); g.strokeEllipse(s.x, s.y, rx, ry);
      gl.lineStyle(18 + 24 * tg.progress, PAL.danger, 0.25); gl.strokeEllipse(s.x, s.y, rx, ry);
      t.lineStyle(3.5, 0xffffff, 0.9); t.strokeEllipse(s.x, s.y, rx + 16, ry + 8);
      t.lineStyle(3.5, PAL.dangerHot, 0.9); t.strokeEllipse(s.x, s.y, rx - 16, ry - 8);
      // Pulsul care se strânge spre clopot.
      const k = (this.time * 1.5) % 1;
      t.lineStyle(3, PAL.danger, 0.8 * (1 - k)); t.strokeEllipse(s.x, s.y, rx * (1 - 0.4 * k), ry * (1 - 0.4 * k));
    }
  }

  private drawPickup(g: G, gl: G, a: G, kind: string, pos: Vec, age: number, id: number) {
    const s = P(pos), bob = Math.sin(this.time * 3.5 + id) * 4;
    if (kind === 'relic') {
      const boost = 1 + Math.max(0, 1 - age * 0.8) * 1.2;
      // Raza de lumină (coloană) — vizibilă din toată arena.
      const flick = 0.85 + 0.15 * Math.sin(this.time * 6);
      for (let i = 0; i < 5; i++) { const wd = 56 - i * 11; gl.fillStyle(PAL.relic, 0.045 * boost * flick); gl.fillRect(s.x - wd / 2, s.y - 640, wd, 640); }
      gl.fillStyle(0xffffff, 0.12 * boost); gl.fillRect(s.x - 3, s.y - 640, 6, 640);
      gl.fillStyle(PAL.relic, 0.3 * boost); gl.fillEllipse(s.x, s.y, 130, 65);
      g.lineStyle(2, PAL.relic, 0.9); g.strokeEllipse(s.x, s.y, 56 + Math.sin(this.time * 4) * 6, 28);
      g.lineStyle(2, PAL.relic, 0.5); g.strokeEllipse(s.x, s.y, 90 + Math.sin(this.time * 4 + 1) * 8, 45);
      // Obiectul: romb auriu rotitor.
      const y = s.y - 30 + bob, wd = 13 * Math.abs(Math.cos(this.time * 2.4)) + 3;
      a.fillStyle(0x000000, 1); a.fillTriangle(s.x, y - 20, s.x - wd - 2, y, s.x, y + 20); a.fillTriangle(s.x, y - 20, s.x + wd + 2, y, s.x, y + 20);
      a.fillStyle(PAL.relic, 1); a.fillTriangle(s.x, y - 17, s.x - wd, y, s.x, y + 17);
      a.fillStyle(0xfff3c8, 1); a.fillTriangle(s.x, y - 17, s.x + wd, y, s.x, y + 17);
      if (Math.random() < 0.5) this.particles.push(this.mkP({ x: pos.x + (Math.random() - 0.5) * 30, y: pos.y + (Math.random() - 0.5) * 30 }, 4, 0, 0, 70 + Math.random() * 70, 1.1, PAL.relic, 2.6, 'mote', -20));
    } else if (kind === 'gear') {
      // Piesă de echipament: rază rece de lumină + o suliță care se rotește încet (pradă personală).
      const flick = 0.85 + 0.15 * Math.sin(this.time * 5 + id);
      for (let i = 0; i < 4; i++) { const wd = 40 - i * 9; gl.fillStyle(0x9ff4ff, 0.05 * flick); gl.fillRect(s.x - wd / 2, s.y - 420, wd, 420); }
      gl.fillStyle(0x9ff4ff, 0.22); gl.fillEllipse(s.x, s.y, 96, 48);
      g.lineStyle(2, 0xcdf8ff, 0.85); g.strokeEllipse(s.x, s.y, 48 + Math.sin(this.time * 4) * 5, 24);
      const y = s.y - 26 + bob, ang = this.time * 1.6 + id, dx = Math.cos(ang) * 20, dy = Math.sin(ang) * 7;
      a.lineStyle(6, 0x000000, 1); a.lineBetween(s.x - dx, y - dy + 8, s.x + dx, y + dy - 8);
      a.lineStyle(3, 0xd9c49a, 1); a.lineBetween(s.x - dx, y - dy + 8, s.x + dx, y + dy - 8);
      a.fillStyle(0xeafcff, 1); a.fillCircle(s.x + dx, y + dy - 8, 4);
    } else {
      g.fillStyle(0x000000, 0.4); g.fillEllipse(s.x, s.y, 16, 8);
      gl.fillStyle(PAL.heal, 0.3); gl.fillCircle(s.x, s.y - 14 + bob, 14);
      a.fillStyle(0x000000, 1); a.fillCircle(s.x, s.y - 14 + bob, 9);
      a.fillStyle(PAL.heal, 1); a.fillCircle(s.x, s.y - 14 + bob, 7);
      a.fillStyle(0xffffff, 1); a.fillRect(s.x - 1.5, s.y - 19 + bob, 3, 10); a.fillRect(s.x - 5, s.y - 15.5 + bob, 10, 3);
    }
  }

  private drawSwing(t: G, gl: G, pl: Player, ac: number) {
    const h = pl.hero;
    const fin = h.combo === 2;
    const M = CFG.hero.melee as unknown as { swing: number; range: number; arcDeg: number; finisherRange: number; finisherArcDeg: number };
    const k = clamp(1 - h.meleeSwing / (M.swing * (fin ? 1.4 : 1)), 0, 1);
    const RNG = fin ? M.finisherRange : M.range;
    const base = Math.atan2(h.meleeDir.y, h.meleeDir.x), half = ((fin ? M.finisherArcDeg : M.arcDeg) / 2) * Math.PI / 180;
    const draw = (g: G, wd: number, col: number, al: number, r: number) => {
      g.lineStyle(wd, col, al);
      g.beginPath();
      const a0 = base - half + k * half * 0.5, a1 = base + half - (1 - k) * half * 0.2;
      for (let i = 0; i <= 14; i++) {
        const ang = a0 + ((a1 - a0) * i) / 14;
        const pt = P({ x: h.pos.x + Math.cos(ang) * r, y: h.pos.y + Math.sin(ang) * r });
        if (i === 0) g.moveTo(pt.x, pt.y - 22); else g.lineTo(pt.x, pt.y - 22);
      }
      g.strokePath();
    };
    draw(gl, 16, ac, 0.35 * (1 - k), RNG * 0.95);
    draw(t, fin ? 8 : 5, 0xffffff, 0.9 * (1 - k * 0.8), RNG * 0.95);
    draw(t, 2.5, ac, 0.9 * (1 - k), RNG * 0.8);
  }

  // ------------------------------------------------------------------------------------------------ sulița
  private drawChain(g: G, gl: G, pts: Vec[], rattle: number, taut: boolean, col = PAL.spearGlow) {
    // Fundal închis → lanț cyan → zale albe: se vede pe orice fundal și în orice grup.
    const wob = (i: number) => (taut ? 0 : Math.sin(this.time * 45 + i * 2) * rattle);
    const mk = (fn: (a: Vec, b: Vec, i: number) => void) => { for (let i = 0; i < pts.length - 1; i++) fn(pts[i], pts[i + 1], i); };
    g.lineStyle(7, 0x000000, 0.85); mk((a, b, i) => g.lineBetween(a.x, a.y + wob(i), b.x, b.y + wob(i + 1)));
    gl.lineStyle(10, col, 0.2); mk((a, b, i) => gl.lineBetween(a.x, a.y + wob(i), b.x, b.y + wob(i + 1)));
    g.lineStyle(4, col === PAL.spearGlow ? PAL.chain : col, 1); mk((a, b, i) => g.lineBetween(a.x, a.y + wob(i), b.x, b.y + wob(i + 1)));
    pts.forEach((p, i) => { if (i % 2 === 0) { g.fillStyle(0xffffff, 1); g.fillEllipse(p.x, p.y + wob(i), 5, 3.5); } });
  }

  private drawSpear(g: G, gl: G, t: G, w: World, dt: number, pl: Player, local: boolean, ac: number) {
    const sp = pl.spear, h = pl.hero, hs = P(h.pos);
    const hand = { x: hs.x, y: hs.y - 26 };
    const mod = pl.mod;
    // Contur și strălucire — culoarea de accent a jucătorului (cyan = local).
    const ign = !!sp.ignited && sp.state !== 'held';
    const glowCol = (mod === 'ember_chain' && sp.state === 'returning') || ign ? PAL.ember : ac;
    const trail = this.spearTrails.get(pl.id) ?? [];
    const prevState = this.spearStates.get(pl.id);
    this.spearStates.set(pl.id, sp.state);

    if (sp.state === 'held') {
      const aim = sdir({ x: h.aim.x - h.pos.x, y: h.aim.y - h.pos.y });
      const bx = hand.x + aim.x * 12, by = hand.y + aim.y * 6;
      this.spearShape(g, gl, t, bx - aim.x * 22, by - aim.y * 11, bx + aim.x * 26, by + aim.y * 13, aim, glowCol, mod, false);
      this.spearTrails.set(pl.id, []);
      return;
    }
    const ss = P(sp.pos);
    const embedded = sp.state === 'embedded';
    const dirW = sp.state === 'returning' ? { x: -sp.dir.x, y: -sp.dir.y } : sp.dir;
    // pentru retur, vârful spre erou: sp.dir e spre erou; vârful merge spre erou ⇒ direcția de mers = sp.dir
    const mv = sdir(sp.state === 'returning' ? sp.dir : dirW);
    const z = embedded ? 0 : 24;

    // Dâra de mișcare (în zbor/retur).
    if (!embedded) {
      trail.push({ x: ss.x, y: ss.y - z, life: 0.16 });
      const keep = trail.filter(p => (p.life -= dt) > 0);
      this.spearTrails.set(pl.id, keep);
      for (let i = 1; i < keep.length; i++) {
        const a = keep[i - 1], b = keep[i];
        gl.lineStyle(9 * (b.life / 0.16), glowCol, 0.45 * (b.life / 0.16)); gl.lineBetween(a.x, a.y, b.x, b.y);
        t.lineStyle(2.5, 0xffffff, 0.8 * (b.life / 0.16)); t.lineBetween(a.x, a.y, b.x, b.y);
      }
    } else this.spearTrails.set(pl.id, []);

    // Lanțul: de la mâna eroului la capătul suliței.
    const tailX = embedded ? ss.x - mv.x * 6 : ss.x - mv.x * 26, tailY = embedded ? ss.y - 38 : ss.y - z - mv.y * 13;
    const pts: Vec[] = [];
    const n = 16;
    const sag = embedded ? 16 : sp.state === 'flying' ? 6 : 0;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      pts.push({ x: hand.x + (tailX - hand.x) * k, y: hand.y + (tailY - hand.y) * k + Math.sin(k * Math.PI) * sag });
    }
    this.drawChain(t, gl, pts, sp.state === 'returning' ? 2.2 : 0.6, sp.state !== 'returning', ac);

    if (embedded) {
      // Marcajul clar al locului de înfigere: inele pulsante, coloană de lumină, diamant plutitor.
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
      g.fillStyle(0x000000, 0.5); g.fillEllipse(ss.x, ss.y, 22, 10);
      if (local) {
        g.lineStyle(5, 0x000000, 0.7); g.strokeEllipse(ss.x, ss.y, 52 + pulse * 6, 26 + pulse * 3);
        g.lineStyle(3, ac, 0.95); g.strokeEllipse(ss.x, ss.y, 52 + pulse * 6, 26 + pulse * 3);
        g.lineStyle(2, ac, 0.4); g.strokeEllipse(ss.x, ss.y, 90 + pulse * 14, 45 + pulse * 7);
        gl.fillStyle(ac, 0.2 + 0.1 * pulse); gl.fillEllipse(ss.x, ss.y, 70, 35);
        gl.fillStyle(ac, 0.12); gl.fillRect(ss.x - 7, ss.y - 120, 14, 120);
        gl.fillStyle(0xffffff, 0.1); gl.fillRect(ss.x - 2, ss.y - 120, 4, 120);
        const dy = ss.y - 74 + Math.sin(this.time * 4) * 3;
        t.fillStyle(0x000000, 0.9); t.fillTriangle(ss.x - 9, dy, ss.x + 9, dy, ss.x, dy + 15);
        t.fillStyle(ac, 1); t.fillTriangle(ss.x - 6.5, dy + 1.5, ss.x + 6.5, dy + 1.5, ss.x, dy + 12);
      } else { // sulița colegului: marcaj discret
        g.lineStyle(2, ac, 0.55 + 0.2 * pulse); g.strokeEllipse(ss.x, ss.y, 34, 17);
        gl.fillStyle(ac, 0.1); gl.fillEllipse(ss.x, ss.y, 44, 22);
      }
      this.spearShape(g, gl, t, tailX, tailY, ss.x, ss.y, mv, glowCol, mod, true);
    } else {
      g.fillStyle(0x000000, 0.45); g.fillEllipse(ss.x, ss.y, 20, 9);
      this.spearShape(g, gl, t, ss.x - mv.x * 26, ss.y - z - mv.y * 13, ss.x + mv.x * 22, ss.y - z + mv.y * 11, mv, glowCol, mod, false);
    }

    // Suliță aprinsă (ember_return): flacără pe vârf și pe traseu — cald, distinct de cyan.
    const fire = this.fireTrails.get(pl.id) ?? [];
    if (ign) fire.push({ x: ss.x, y: ss.y - z, life: 0.6 });
    for (const f of fire) f.life -= dt;
    const fl2 = fire.filter(f => f.life > 0); this.fireTrails.set(pl.id, fl2);
    for (const f of fl2) {
      const k = f.life / 0.6, hh = 10 + 26 * k;
      g.fillStyle(0x1a0a02, 0.3 * k); g.fillEllipse(f.x, f.y + z, 30, 13);
      gl.fillStyle(0xff7a1a, 0.3 * k); gl.fillCircle(f.x, f.y, 14 * k + 4);
      t.fillStyle(0xff7a1a, 0.85 * k); t.fillTriangle(f.x - 6 * k - 2, f.y, f.x + 6 * k + 2, f.y, f.x + Math.sin(f.x * 0.3 + this.time * 20) * 3, f.y - hh);
      t.fillStyle(0xfff0a0, 0.9 * k); t.fillTriangle(f.x - 3 * k, f.y, f.x + 3 * k, f.y, f.x, f.y - hh * 0.6);
    }
    if (ign) {
      const fl = 0.7 + 0.3 * Math.sin(this.time * 26);
      gl.fillStyle(0xff7a1a, 0.5 * fl); gl.fillCircle(ss.x, ss.y - z, 30); gl.fillStyle(0xfff0a0, 0.4 * fl); gl.fillCircle(ss.x, ss.y - z, 14);
      for (let i = 0; i < 4; i++) { const o = (i - 1.5) * 6; t.fillStyle(i % 2 ? PAL.ember : 0xff7a1a, 0.95); t.fillTriangle(ss.x + o - 5, ss.y - z - 4, ss.x + o + 5, ss.y - z - 4, ss.x + o, ss.y - z - 24 - 14 * Math.abs(Math.sin(this.time * 18 + i))); }
      if (Math.random() < 0.9) this.particles.push(this.mkP(sp.pos, 18, (Math.random() - 0.5) * 70, (Math.random() - 0.5) * 70, 60 + Math.random() * 90, 0.55, Math.random() < 0.5 ? PAL.ember : 0xff7a1a, 3.2, 'spark', 220));
    }
    // Efecte specifice rechemării.
    if (sp.state === 'returning') {
      if (mod === 'ember_chain') {
        // Jar: scântei și flăcări aurii pe traseu — diferit de cârligul cyan-alb.
        if (Math.random() < 0.9) this.particles.push(this.mkP(sp.pos, 18, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 60 + Math.random() * 80, 0.5, Math.random() < 0.5 ? PAL.ember : 0xff7a1a, 3, 'spark', 200));
        gl.fillStyle(0xff8a1a, 0.35); gl.fillCircle(ss.x, ss.y - 20, 20);
      }
      if (sp.hookedId !== null) {
        const e = w.enemyById(sp.hookedId);
        if (e) {
          const es = P(e.pos);
          const rope: Vec[] = [];
          for (let i = 0; i <= 8; i++) rope.push({ x: ss.x + (es.x - ss.x) * (i / 8), y: ss.y - 20 + (es.y - 28 - ss.y + 20) * (i / 8) });
          this.drawChain(t, gl, rope, 1.5, true, ac);
          t.lineStyle(4, 0xffffff, 0.9); t.strokeEllipse(es.x, es.y - 22, 44, 56);
          gl.lineStyle(10, ac, 0.35); gl.strokeEllipse(es.x, es.y - 22, 48, 60);
        }
      }
    }
    if (prevState !== sp.state && sp.state === 'returning') this.bump(pl.id, 0.3);

    // Indicator la marginea ecranului când sulița locală e în afara vederii.
    if (local) this.offscreenArrow(t, gl, ss, ac);
  }

  /** Sulița propriu-zisă: contur negru gros, strălucire, miez alb, vârf; cu furcă la „Cârlig despicat”. */
  private spearShape(g: G, gl: G, t: G, x0: number, y0: number, x1: number, y1: number, u: Vec, col: number, mod: string, stuck: boolean) {
    void g;
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const ux = (x1 - x0) / l, uy = (y1 - y0) / l;
    gl.lineStyle(16, col, 0.35); gl.lineBetween(x0, y0, x1, y1);
    t.lineStyle(10, 0x000000, 1); t.lineBetween(x0, y0, x1 + ux * 10, y1 + uy * 10);
    t.lineStyle(5, col, 1); t.lineBetween(x0, y0, x1, y1);
    t.lineStyle(2, 0xffffff, 1); t.lineBetween(x0, y0, x1, y1);
    const tx = x1 + ux * 15, ty = y1 + uy * 15, nx = -uy, ny = ux;
    t.fillStyle(0x000000, 1); t.fillTriangle(tx + ux * 3, ty + uy * 3, x1 + nx * 10, y1 + ny * 10, x1 - nx * 10, y1 - ny * 10);
    t.fillStyle(0xffffff, 1); t.fillTriangle(tx, ty, x1 + nx * 6.5, y1 + ny * 6.5, x1 - nx * 6.5, y1 - ny * 6.5);
    if (mod === 'split_hook') {
      // Furca: două cârlige laterale — silueta suliței se schimbă și se citește imediat.
      t.lineStyle(3.5, col, 1);
      t.beginPath(); t.moveTo(x1 - ux * 6, y1 - uy * 6); t.lineTo(x1 - ux * 12 + nx * 12, y1 - uy * 12 + ny * 12); t.lineTo(x1 - ux * 2 + nx * 14, y1 - uy * 2 + ny * 14); t.strokePath();
      t.beginPath(); t.moveTo(x1 - ux * 6, y1 - uy * 6); t.lineTo(x1 - ux * 12 - nx * 12, y1 - uy * 12 - ny * 12); t.lineTo(x1 - ux * 2 - nx * 14, y1 - uy * 2 - ny * 14); t.strokePath();
    } else if (mod === 'ember_chain') {
      const f = 0.6 + 0.4 * Math.sin(this.time * 20);
      t.fillStyle(PAL.ember, 0.9 * f); t.fillCircle(x0, y0, 4); gl.fillStyle(0xff7a1a, 0.5); gl.fillCircle(x0, y0, 9);
    }
    void u; void stuck;
  }

  private offscreenArrow(t: G, gl: G, ss: Vec, ac: number, sc = 1) {
    const cam = this.scene.cameras.main, v = cam.worldView, z = cam.zoom;
    const m = 46 / z;
    if (ss.x > v.x + m && ss.x < v.right - m && ss.y > v.y + m && ss.y < v.bottom - m) return;
    const cx = v.centerX, cy = v.centerY;
    const dx = ss.x - cx, dy = ss.y - cy;
    const sx = (v.width / 2 - m) / Math.max(1e-3, Math.abs(dx)), sy = (v.height / 2 - m) / Math.max(1e-3, Math.abs(dy));
    const k = Math.min(sx, sy, 1);
    const px = cx + dx * k, py = cy + dy * k, a = Math.atan2(dy, dx), s = sc / z;
    const pulse = 1 + 0.12 * Math.sin(this.time * 8);
    const pt = (r: number, ang: number) => ({ x: px + Math.cos(a + ang) * r * s * pulse, y: py + Math.sin(a + ang) * r * s * pulse });
    gl.fillStyle(ac, 0.35); gl.fillCircle(px, py, 30 * s);
    const draw = (c: number, rr: number) => {
      const p0 = pt(rr * 1.0, 0), p1 = pt(rr * 0.85, 2.5), p2 = pt(rr * 0.85, -2.5);
      t.fillStyle(c, 1); t.fillTriangle(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
    };
    draw(0x000000, 26); draw(ac, 20);
    t.fillStyle(0xffffff, 1); t.fillCircle(px - Math.cos(a) * 4 * s, py - Math.sin(a) * 4 * s, 3 * s);
  }

  // ---------------------------------------------------------------------------------------------- particule
  private drawParticles(gl: G, t: G, dt: number) {
    for (const p of this.particles) {
      p.px = p.x; p.py = p.y;
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= p.grav * dt;
      if (p.kind === 'mote') { p.vx *= 0.98; p.vy *= 0.98; }
      if (p.z < 0 && p.kind !== 'mote') { p.z = 0; p.vz *= -0.3; p.vx *= 0.55; p.vy *= 0.55; }
      const k = Math.max(0, p.life / p.max);
      const s = P(p), s0 = P({ x: p.px, y: p.py });
      if (p.kind === 'spark') {
        gl.lineStyle(p.size, p.color, k); gl.lineBetween(s0.x, s0.y - p.z + p.vz * dt, s.x, s.y - p.z);
      } else if (p.kind === 'mote') {
        gl.fillStyle(p.color, 0.8 * k); gl.fillCircle(s.x, s.y - p.z, p.size * (0.5 + k));
      } else {
        t.fillStyle(p.color, Math.min(1, k * 1.5)); t.fillRect(s.x - p.size / 2, s.y - p.z - p.size / 2, p.size, p.size);
      }
    }
    this.particles = this.particles.filter(p => p.life > 0);
  }

  private drawRings(gl: G, dt: number) {
    for (const r of this.rings) {
      r.life -= dt;
      const k = 1 - r.life / r.max, e = 1 - Math.pow(1 - k, 2.2), rad = r.r0 + (r.r1 - r.r0) * e, a = Math.max(0, 1 - k);
      gl.lineStyle(r.w * a + 1, r.color, 0.9 * a);
      gl.strokeEllipse(r.x, r.y, rad * 2 * SQ2, rad * SQ2);
    }
    this.rings = this.rings.filter(r => r.life > 0);
  }

  /** Scântei de cenușă plutitoare (atmosferă), în jurul camerei. */
  private drawMotes(gl: G, dt: number) {
    const v = this.scene.cameras.main.worldView;
    while (this.motes.length < 34) this.motes.push({ x: v.x + Math.random() * v.width, y: v.y + Math.random() * v.height, v: 14 + Math.random() * 26, s: Math.random() * 6 });
    for (const m of this.motes) {
      m.y -= m.v * dt; m.x += Math.sin(this.time * 0.9 + m.s) * 8 * dt;
      if (m.y < v.y - 20 || m.x < v.x - 40 || m.x > v.right + 40) { m.x = v.x + Math.random() * v.width; m.y = v.bottom + 10; }
      const a = 0.3 + 0.3 * Math.sin(this.time * 3 + m.s), cold = this.kindNow === 'crypt';
      gl.fillStyle(cold ? (m.s > 3 ? PAL.candle : 0xaab4ff) : 0xffa23a, cold ? a * 0.8 : a); gl.fillCircle(m.x, m.y, cold ? 1.4 : 1.6);
    }
  }
}
