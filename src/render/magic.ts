// Efectele magiilor noi și ale Criptei (Iris). Citește hazardurile (nova, storm, echo, hot_sector, plate), evenimentele
// (nova, freeze, stormPlace/Arc/Center/Front, overcharge, spearIgnite, boltPrimed, bindingPulse, echoMark/Strike …) și câmpurile
// Enemy.slow / Hero.boltPrimed / Spear.ignited. Culori rezervate:
//   Furtuna = violet-electric (jucătorul) · Fulger = cyan/alb · Nova = gheață (cyan pal, alb) · Ecou = alb-sidefiu cu contur roșu.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { Enemy, GameEvent, Hazard, Vec } from '../sim/types';
import type { Player, World } from '../sim/world';
import { PAL } from './palette';
import { sdir } from './actors';

type G = Phaser.GameObjects.Graphics;
type Storm = Extract<Hazard, { kind: 'storm' }>;
type Echo = Extract<Hazard, { kind: 'echo' }>;
type Hot = Extract<Hazard, { kind: 'hot_sector' }>;
type Plate = Extract<Hazard, { kind: 'plate' }>;
const P = (p: Vec): Vec => toScreen(p.x, p.y);
const SQ2 = Math.SQRT2;
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const hash2 = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Ce îi trebuie magiei de la Renderer (particule, inele, texte plutitoare, zguduiri). */
export interface FxApi {
  sparks(p: Vec, z: number, color: number, n: number, speed: number): void;
  ring(p: Vec, r0: number, r1: number, life: number, color: number, w: number, z: number): void;
  floatText(p: Vec, text: string, color: string, size: number, pop: number, lift?: number): void;
  debris(p: Vec, z: number, color: number, n: number, life?: number): void;
  shake(v: number): void;
  punch(v: number): void;
  flash(r: number, g: number, b: number, ms: number): void;
}

interface NovaFx { x: number; y: number; R: number; t: number; frozen: boolean; spikes: { a: number; r: number; h: number; w: number }[] }
interface ArcFx { a: Vec; b: Vec; life: number; max: number; w: number; col: number; core: number }
interface Pulse { x: number; y: number; R: number; t: number }

export class MagicFx {
  private novas: NovaFx[] = [];
  private arcs: ArcFx[] = [];
  private pulses: Pulse[] = [];
  private frozen = new Map<number, number>();
  private charges = new Map<number, { c: number; t: number }>();
  private flashes: { x: number; y: number; life: number; max: number; col: number; r: number }[] = [];
  private texts = new Map<string, Phaser.GameObjects.Text>();
  private used = new Set<string>();
  private time = 0;
  /** Cât timp (s) rămâne aprins un conductor după o descărcare. */
  conductorHeat = 0;

  constructor(private scene: Phaser.Scene, private fx: FxApi) {}

  reset() {
    this.novas = []; this.arcs = []; this.pulses = []; this.frozen.clear(); this.charges.clear(); this.flashes = [];
    for (const t of this.texts.values()) t.destroy();
    this.texts.clear(); this.used.clear(); this.conductorHeat = 0;
  }

  private txt(key: string, s: string, x: number, y: number, color: string, size: number, alpha = 1, bold = true) {
    let t = this.texts.get(key);
    if (!t) {
      t = this.scene.add.text(0, 0, s, { fontFamily: 'Georgia, serif', fontSize: `${size}px`, color, stroke: '#0a0706', strokeThickness: Math.max(3, size / 4), fontStyle: bold ? 'bold' : 'normal' }).setOrigin(0.5).setDepth(9);
      this.texts.set(key, t);
    }
    t.setText(s).setColor(color).setFontSize(size).setPosition(x, y).setAlpha(alpha).setVisible(true);
    this.used.add(key);
  }
  private endTexts() {
    for (const [k, t] of this.texts) if (!this.used.has(k)) { t.destroy(); this.texts.delete(k); }
    this.used.clear();
  }

  // ------------------------------------------------------------------------------------------ evenimente
  handle(e: GameEvent): boolean {
    const fx = this.fx;
    switch (e.type) {
      case 'nova': {
        const cnt = Math.round(e.radius / 4.5);
        const spikes = Array.from({ length: cnt }, (_, i) => { const edge = i % 3 === 0; return { a: hash2(i, 3) * TAU, r: e.radius * (edge ? 0.9 + hash2(i, 4) * 0.1 : 0.25 + hash2(i, 4) * 0.65), h: (edge ? 22 : 12) + hash2(i, 5) * 24, w: 3.5 + hash2(i, 7) * 4.5 }; });
        this.novas.push({ x: e.pos.x, y: e.pos.y, R: e.radius, t: 0, frozen: e.frozen, spikes });
        fx.sparks(e.pos, 20, PAL.iceWhite, 18, 380); fx.sparks(e.pos, 20, PAL.ice, 22, 460);
        fx.ring(e.pos, 10, e.radius * 0.5, 0.18, PAL.iceWhite, 6, 10);
        fx.shake(4); fx.punch(0.02);
        return true;
      }
      case 'freeze':
        this.frozen.set(e.enemyId, this.time + e.duration);
        fx.sparks(e.pos, 26, PAL.iceWhite, 16, 260); fx.floatText(e.pos, 'ÎNGHEȚAT', '#bff4ff', 15, 1.4, 70);
        return true;
      case 'stormPlace':
        for (const r of e.rods) { fx.ring(r, 4, 40, 0.45, PAL.storm, 4, 4); fx.sparks(r, 30, PAL.stormHot, 8, 200); }
        fx.floatText(e.pos, 'FURTUNĂ', '#e3c6ff', 16, 1.4, 30);
        return true;
      case 'stormArc':
        this.arcs.push({ a: e.from, b: e.to, life: 0.9, max: 0.9, w: 1, col: PAL.storm, core: 0xffffff });
        fx.sparks(e.from, 40, PAL.stormHot, 12, 300); fx.sparks(e.to, 40, 0xffffff, 8, 260); fx.shake(3);
        this.conductorHeat = 1.2;
        return true;
      case 'stormCenter': {
        fx.ring(e.pos, 8, CFG.skills.storm.centerRadius * 1.5, 0.5, 0xffffff, 8, 6);
        fx.ring(e.pos, 8, CFG.skills.storm.centerRadius * 1.1, 0.4, PAL.storm, 6, 6);
        fx.sparks(e.pos, 20, 0xffffff, 40, 520); fx.sparks(e.pos, 20, PAL.storm, 30, 420); fx.debris(e.pos, 10, 0x3a2f28, 14);
        this.flashes.push({ x: e.pos.x, y: e.pos.y, life: e.second ? 0.3 : 0.55, max: e.second ? 0.3 : 0.55, col: 0xffffff, r: 100 });
        fx.floatText(e.pos, e.second ? 'OCHIUL FURTUNII' : 'LOVITURĂ CENTRALĂ', '#ffffff', e.second ? 17 : 24, 1.8, 120);
        fx.shake(e.second ? 8 : 14); fx.punch(e.second ? 0.02 : 0.04);
        return true;
      }
      case 'stormFront':
        this.arcs.push({ a: e.from, b: e.to, life: 0.45, max: 0.45, w: 0.7, col: PAL.storm, core: PAL.stormHot });
        fx.sparks(e.to, 28, PAL.storm, 14, 300);
        return true;
      case 'conductorDischarge': {
        const pts = e.points;
        for (let i = 0; i < pts.length; i++) this.arcs.push({ a: pts[i], b: pts[(i + 1) % pts.length], life: 1.0, max: 1.0, w: 1, col: PAL.storm, core: 0xffffff });
        for (const p of pts) { fx.sparks(p, 140, PAL.stormHot, 14, 300); fx.ring(p, 6, 60, 0.5, PAL.storm, 4, 120); }
        this.conductorHeat = 3; fx.shake(5);
        return true;
      }
      case 'overcharge': {
        this.charges.set(e.enemyId, { c: e.burst ? 0 : e.charge, t: this.time });
        if (e.burst) {
          fx.ring(e.pos, 8, 110, 0.45, 0xffffff, 8, 30); fx.ring(e.pos, 8, 80, 0.4, PAL.spearGlow, 5, 30);
          fx.sparks(e.pos, 30, 0xffffff, 30, 480); fx.sparks(e.pos, 30, PAL.spearGlow, 20, 400);
          fx.floatText(e.pos, 'SUPRASARCINĂ ×3', '#ffffff', 20, 1.8, 96); fx.shake(8); fx.punch(0.02);
          this.flashes.push({ x: e.pos.x, y: e.pos.y, life: 0.3, max: 0.3, col: PAL.spearGlow, r: 70 });
        } else {
          fx.sparks(e.pos, 50, PAL.spearGlow, 8, 220);
          fx.floatText(e.pos, `încărcătură ${e.charge}/${CFG.skills.bolt.overcharge.stacks}`, '#9ff4ff', 13, 1.3, 86);
        }
        return true;
      }
      case 'spearIgnite':
        fx.ring(e.pos, 6, 60, 0.4, PAL.ember, 5, 22); fx.sparks(e.pos, 22, PAL.ember, 26, 340); fx.sparks(e.pos, 22, 0xff7a1a, 14, 260);
        fx.floatText(e.pos, 'SULIȚĂ APRINSĂ', '#ffb02e', 17, 1.6, 80);
        return true;
      case 'boltPrimed':
        if (e.consumed) { fx.ring(e.pos, 6, 70, 0.3, PAL.spearGlow, 4, 30); fx.sparks(e.pos, 30, 0xffffff, 16, 320); }
        else { fx.ring(e.pos, 8, 80, 0.5, PAL.spearGlow, 5, 12); fx.sparks(e.pos, 30, PAL.spearGlow, 20, 300); fx.floatText(e.pos, 'FULGER ÎNCĂRCAT', '#9ff4ff', 16, 1.6, 90); }
        return true;
      case 'bindingPulse':
        this.pulses.push({ x: e.pos.x, y: e.pos.y, R: e.radius, t: 0 });
        fx.floatText(e.pos, 'ÎNCETINIȚI', '#ffe9a0', 16, 1.5, 60);
        return true;
      case 'echoMark':
        fx.sparks(e.pos, 10, PAL.echo, 12, 200); fx.ring(e.pos, 6, 50, 0.4, PAL.echo, 3, 4);
        return true;
      case 'echoStrike':
        fx.ring(e.pos, 6, 90, 0.35, PAL.danger, 6, 4); fx.ring(e.pos, 6, 60, 0.3, 0xffffff, 4, 4); fx.sparks(e.pos, 12, 0xffffff, 18, 360); fx.sparks(e.pos, 12, PAL.danger, 10, 300);
        fx.shake(5);
        return true;
      case 'guardBreak':
        fx.sparks(e.pos, 40, PAL.candle, 20, 300); fx.ring(e.pos, 8, 70, 0.4, PAL.candle, 4, 30); fx.floatText(e.pos, 'LEGĂTURĂ ruptă', '#c8ffc0', 15, 1.5, 80);
        return true;
      case 'branchDone':
        fx.ring(e.pos, 10, 220, 0.9, PAL.relic, 8, 4); fx.sparks(e.pos, 30, PAL.relic, 50, 420);
        fx.floatText(e.pos, e.kind === 'elite' ? 'ELITĂ ÎNVINSĂ' : 'PROVOCARE ÎNDEPLINITĂ', '#ffd27a', 24, 1.8, 140);
        return true;
      case 'expeditionComplete':
        fx.flash(255, 220, 140, 360);
        for (let i = 0; i < 5; i++) fx.sparks({ x: (Math.random() - 0.5) * 300, y: (Math.random() - 0.5) * 300 }, 50, PAL.relic, 24, 460);
        return true;
      case 'hearthExtend':
        fx.floatText(e.pos, `+${e.add}s`, '#ffd24a', 14, 1.3, 50); fx.sparks(e.pos, 20, PAL.ember, 10, 200);
        return true;
      default: return false;
    }
  }

  // ------------------------------------------------------------------------------------------ desen sol
  /** Desenul la sol și deasupra (nova, furtună, ecou, sector încins, placă). `g` sol, `gl` aditiv, `t` strat de sus. */
  draw(w: World, g: G, gl: G, t: G, time: number, dt: number) {
    this.time += dt;
    this.conductorHeat = Math.max(0, this.conductorHeat - dt);
    let si = 0, ei = 0, hi = 0;
    for (const hz of w.hazards) {
      if (hz.kind === 'storm') this.drawStorm(hz, w, g, gl, t, time, si++);
      else if (hz.kind === 'echo') this.drawEcho(hz, g, gl, t, time, ei++);
      else if (hz.kind === 'hot_sector') this.drawHot(hz, g, gl, t, time, hi++);
      else if (hz.kind === 'plate') this.drawPlate(hz, g, gl, time);
    }
    this.drawNovas(g, gl, t, dt);
    this.drawArcs(gl, t, dt);
    this.drawPulses(g, gl, t, dt);
    for (const f of this.flashes) {
      f.life -= dt; const k = Math.max(0, f.life / f.max), s = P(f);
      gl.fillStyle(f.col, 0.5 * k); gl.fillEllipse(s.x, s.y - 20, f.r * 2 * (1.4 - k * 0.4), f.r * 1.4);
    }
    this.flashes = this.flashes.filter(f => f.life > 0);
    for (const [id, c] of this.charges) if (this.time - c.t > CFG.skills.bolt.overcharge.window) this.charges.delete(id);
    for (const [id, u] of this.frozen) if (u < this.time) this.frozen.delete(id);
    this.endTexts();
  }

  /** Poziții de sortare pentru paratrăsnetele furtunilor (desenate ca actori). */
  collect(w: World, push: (y: number, fn: (gg: G) => void) => void, gl: G, time: number) {
    for (const hz of w.hazards) {
      if (hz.kind !== 'storm') continue;
      const k = clamp(hz.t / hz.delay, 0, 1), armed = hz.stage === 'charge', ready = hz.spearReady;
      hz.rods.forEach((r, i) => {
        const s = P(r);
        push(s.y, gg => this.drawRod(gg, gl, s.x, s.y, armed ? k : 1, ready, time, i, hz.stage));
      });
    }
  }

  private drawRod(g: G, gl: G, x: number, y: number, k: number, ready: boolean, time: number, i: number, stage: string) {
    const H = 92;
    g.fillStyle(0x000000, 0.45); g.fillEllipse(x, y, 30, 13);
    g.fillStyle(0x0a0710, 1); g.fillEllipse(x, y, 26, 11); g.fillStyle(0x4a3a6a, 1); g.fillEllipse(x, y - 1, 22, 9);
    g.lineStyle(8, 0x0a0710, 1); g.lineBetween(x, y - 2, x, y - H);
    g.lineStyle(4, 0x8e7ab8, 1); g.lineBetween(x, y - 2, x, y - H);
    g.lineStyle(1.5, 0xffffff, 0.8); g.lineBetween(x - 1, y - 2, x - 1, y - H);
    for (let j = 0; j < 3; j++) { g.lineStyle(5, 0x0a0710, 1); g.strokeEllipse(x, y - 22 - j * 18, 18, 8); g.lineStyle(2.5, PAL.storm, 1); g.strokeEllipse(x, y - 22 - j * 18, 18, 8); }
    g.fillStyle(0x0a0710, 1); g.fillTriangle(x - 6, y - H + 4, x + 6, y - H + 4, x, y - H - 20);
    g.fillStyle(PAL.stormHot, 1); g.fillTriangle(x - 3.5, y - H + 3, x + 3.5, y - H + 3, x, y - H - 15);
    const f = 0.6 + 0.4 * Math.sin(time * (8 + 14 * k) + i);
    const a = (0.2 + 0.5 * k) * (stage === 'charge' ? 1 : 1.4);
    gl.fillStyle(PAL.storm, a * f * 0.7); gl.fillCircle(x, y - H - 4, 18 + 14 * k);
    gl.fillStyle(0xffffff, a * 0.6 * f); gl.fillCircle(x, y - H - 6, 4 + 3 * k);
    gl.fillStyle(PAL.storm, 0.22 * k); gl.fillEllipse(x, y, 90, 40);
    if (k > 0.4) for (let j = 0; j < 2; j++) { const an = time * 11 + j * 3 + i, l = 10 + 18 * k; gl.lineStyle(2, PAL.stormHot, 0.8); gl.lineBetween(x, y - H - 6, x + Math.cos(an) * l, y - H - 6 + Math.sin(an * 1.4) * l * 0.7); }
    if (ready) { gl.fillStyle(0xffffff, 0.25 * f); gl.fillCircle(x, y - H - 6, 24); }
  }

  private bolt(gl: G, t: G, a: Vec, b: Vec, w: number, col: number, core: number, al: number, seed: number, amp = 30) {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
    const segs = Math.max(4, Math.round(L / 22)), pts: Vec[] = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs, off = i === 0 || i === segs ? 0 : (hash2(i, seed) - 0.5) * amp * Math.sin(f * Math.PI);
      pts.push({ x: a.x + (b.x - a.x) * f + nx * off, y: a.y + (b.y - a.y) * f + ny * off });
    }
    const draw = (gg: G, wd: number, c: number, aa: number) => { gg.lineStyle(wd, c, aa); gg.beginPath(); pts.forEach((p, i) => (i ? gg.lineTo(p.x, p.y) : gg.moveTo(p.x, p.y))); gg.strokePath(); };
    draw(gl, 22 * w, col, 0.28 * al); draw(gl, 10 * w, col, 0.4 * al);
    draw(t, 8 * w, 0x000000, 0.55 * al); draw(t, 5.5 * w, col, 0.95 * al); draw(t, 2.8 * w, core, al); draw(t, 1.3 * w, 0xffffff, al);
  }

  private drawArcs(gl: G, t: G, dt: number) {
    for (const a of this.arcs) {
      a.life -= dt;
      const k = Math.max(0, a.life / a.max), seed = Math.floor(this.time * 20), s0 = P(a.a), s1 = P(a.b);
      this.bolt(gl, t, { x: s0.x, y: s0.y - 90 }, { x: s1.x, y: s1.y - 90 }, a.w, a.col, a.core, k, seed, 24);
    }
    this.arcs = this.arcs.filter(a => a.life > 0);
  }

  // ------------------------------------------------------------------------------------------ Furtuna
  private drawStorm(hz: Storm, w: World, g: G, gl: G, t: G, time: number, idx: number) {
    const S = CFG.skills.storm, rods = hz.rods.map(P), cen = P(hz.center);
    const k = clamp(hz.t / hz.delay, 0, 1), charge = hz.stage === 'charge', ready = hz.spearReady && charge;
    const flick = 0.75 + 0.25 * Math.sin(time * (10 + 22 * k));
    const tri = (gg: G, pts: Vec[]) => { gg.beginPath(); pts.forEach((p, i) => (i ? gg.lineTo(p.x, p.y) : gg.moveTo(p.x, p.y))); gg.closePath(); };
    const shrink = (f: number) => rods.map(r => ({ x: cen.x + (r.x - cen.x) * f, y: cen.y + (r.y - cen.y) * f }));
    // Umplere: violet, se aprinde pe măsură ce se apropie descărcarea; alb-violet când sulița conduce.
    g.fillStyle(PAL.stormDeep, 0.16 + 0.3 * k); tri(g, rods); g.fillPath();
    if (charge) { g.fillStyle(PAL.storm, (0.14 + 0.1 * flick) * (ready ? 1.7 : 1)); tri(g, shrink(1 - k)); g.fillPath(); }
    gl.fillStyle(PAL.storm, (0.1 + 0.16 * k) * (ready ? 1.8 : 1)); tri(gl, rods); gl.fillPath();
    // Conturul, imediat: bază neagră, violet, miez alb; latura se „încarcă” cu puncte care aleargă pe ea.
    const edges: [Vec, Vec][] = [[rods[0], rods[1]], [rods[1], rods[2]], [rods[2], rods[0]]];
    edges.forEach(([a, b], i) => {
      const lit = !charge && hz.edge > i, age = hz.t - (hz.delay + i * S.edgeT), fade = lit ? clamp(1 - age / 0.9, 0, 1) : 1;
      t.lineStyle(9, 0x000000, 0.65 * (lit ? 0.5 + fade * 0.5 : 1)); t.lineBetween(a.x, a.y, b.x, b.y);
      t.lineStyle(5, ready ? PAL.stormHot : PAL.storm, (charge ? 0.8 + 0.2 * flick : 0.6 + 0.4 * fade)); t.lineBetween(a.x, a.y, b.x, b.y);
      t.lineStyle(2, 0xffffff, charge ? 0.55 + 0.4 * k : fade); t.lineBetween(a.x, a.y, b.x, b.y);
      gl.lineStyle(16, PAL.storm, (0.18 + 0.25 * k) * (lit ? fade : 1)); gl.lineBetween(a.x, a.y, b.x, b.y);
      if (charge) for (let d = 0; d < 4; d++) { const f = ((time * (0.6 + k * 2) + d / 4 + i * 0.3) % 1); gl.fillStyle(0xffffff, 0.85); gl.fillCircle(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, 3.2); }
      if (lit) this.bolt(gl, t, { x: a.x, y: a.y - 90 }, { x: b.x, y: b.y - 90 }, 0.7, PAL.storm, PAL.stormHot, fade * 0.8, Math.floor(time * 20) + i, 18);
    });
    // Cronometrul: număr secunde + arc care se umple, în centrul triunghiului.
    if (charge) {
      const rem = Math.max(0, hz.delay - hz.t), r0 = 22, ar = -Math.PI / 2;
      t.lineStyle(6, 0x000000, 0.7); t.beginPath(); t.arc(cen.x, cen.y - 6, r0, 0, TAU); t.strokePath();
      t.lineStyle(4, PAL.stormHot, 1); t.beginPath(); t.arc(cen.x, cen.y - 6, r0, ar, ar + TAU * k, false); t.strokePath();
      gl.fillStyle(PAL.storm, 0.3 + 0.3 * k); gl.fillCircle(cen.x, cen.y - 6, r0 + 4);
      this.txt('st' + idx, rem.toFixed(1), cen.x, cen.y - 6, '#ffffff', 17, 1);
    }
    // Sulița conduce: vârful ei se APRINDE și leagă paratrăsnetele (conductor valid pentru centru).
    const owner = w.players.find(q => q.id === hz.spearOwner);
    if (owner && owner.spear.state === 'embedded' && (ready || (hz.centerActive && hz.stage === 'arc'))) this.drawSpearTip(owner, rods, gl, t, time, charge ? 1 : clamp(1 - (hz.t - hz.delay) / 0.8, 0, 1), idx);
    // Lovitura centrală: coloană albă din cer + inel la poziția suliței.
    if (hz.stage === 'arc' && hz.centerActive && hz.centerPos) {
      const age = hz.t - hz.delay, a = clamp(1 - age / 0.7, 0, 1), c = P(hz.centerPos), R = S.centerRadius;
      if (a > 0) {
        const wd = 46 * a + 6;
        gl.fillStyle(PAL.storm, 0.35 * a); gl.fillRect(c.x - wd, c.y - 700, wd * 2, 700);
        t.fillStyle(0xffffff, 0.9 * a); t.fillRect(c.x - wd * 0.28, c.y - 700, wd * 0.56, 700);
        t.fillStyle(PAL.stormHot, 0.6 * a); t.fillRect(c.x - wd * 0.6, c.y - 700, wd * 1.2, 700);
        g.fillStyle(0xffffff, 0.45 * a); g.fillEllipse(c.x, c.y, R * 2 * SQ2, R * SQ2);
        t.lineStyle(5, 0xffffff, a); t.strokeEllipse(c.x, c.y, R * 2 * SQ2, R * SQ2);
        t.lineStyle(3, PAL.storm, a); t.strokeEllipse(c.x, c.y, R * 1.6 * SQ2, R * 0.8 * SQ2);
        for (const r of rods) this.bolt(gl, t, { x: r.x, y: r.y - 90 }, { x: c.x, y: c.y - 20 }, 0.8, PAL.storm, PAL.stormHot, a, Math.floor(time * 20) + 7, 26);
      }
    }
  }

  private drawSpearTip(pl: Player, rods: Vec[], gl: G, t: G, time: number, k: number, idx: number) {
    const ss = P(pl.spear.pos), mv = sdir(pl.spear.dir), tx = ss.x - mv.x * 6, ty = ss.y - 38;
    const f = 0.7 + 0.3 * Math.sin(time * 24);
    // Flacără violet-albă pe vârf (capătul vizibil al suliței).
    gl.fillStyle(PAL.storm, 0.5 * k); gl.fillCircle(tx, ty - 8, 34); gl.fillStyle(0xffffff, 0.5 * k * f); gl.fillCircle(tx, ty - 8, 14);
    for (let i = 0; i < 5; i++) {
      const o = (i - 2) * 5, hgt = (24 + 18 * Math.abs(Math.sin(time * 16 + i * 1.7))) * k;
      t.fillStyle(PAL.storm, 0.95); t.fillTriangle(tx + o - 6, ty, tx + o + 6, ty, tx + o + Math.sin(time * 9 + i) * 4, ty - hgt);
      t.fillStyle(0xffffff, 0.95); t.fillTriangle(tx + o - 3, ty, tx + o + 3, ty, tx + o, ty - hgt * 0.6);
    }
    gl.fillStyle(PAL.storm, 0.18 * k); gl.fillRect(tx - 6, ty - 500, 12, 500);
    // Linii de curent spre cele trei paratrăsnete.
    for (const r of rods) this.bolt(gl, t, { x: tx, y: ty - 10 }, { x: r.x, y: r.y - 92 }, 0.45, PAL.storm, PAL.stormHot, 0.7 * k, Math.floor(time * 14) + idx, 14);
    t.lineStyle(4, 0x000000, 0.7 * k); t.strokeEllipse(ss.x, ss.y, 70, 35); t.lineStyle(3, 0xffffff, 0.9 * k); t.strokeEllipse(ss.x, ss.y, 70 + Math.sin(time * 10) * 4, 35);
    this.txt('sp' + idx, 'SULIȚA CONDUCE', tx, ty - 62, '#e3c6ff', 12, k);
  }

  // ------------------------------------------------------------------------------------------ Nova
  private drawNovas(g: G, gl: G, t: G, dt: number) {
    const N = CFG.skills.nova;
    for (const n of this.novas) {
      n.t += dt;
      const sp = N.speed, rNow = Math.min(n.R, sp * n.t), done = rNow >= n.R, linger = Math.max(0, 1 - (n.t - n.R / sp) / 1.5);
      if (linger <= 0) continue;
      const s = P(n), rx = rNow * 2 * SQ2 * 0.5 * 1, ry = rNow * SQ2 * 0.5 * 1;
      // Câmp de gheață pe podea (rămâne și se topește).
      g.fillStyle(PAL.iceDeep, 0.26 * linger); g.fillEllipse(s.x, s.y, rx * 2, ry * 2);
      g.fillStyle(PAL.ice, 0.18 * linger); g.fillEllipse(s.x, s.y, rx * 1.7, ry * 1.7);
      g.lineStyle(2, PAL.iceWhite, 0.55 * linger);
      for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU + hash2(i, 1) * 0.3, r1 = rNow * (0.4 + hash2(i, 2) * 0.55), p0 = P({ x: n.x + Math.cos(a) * r1 * 0.2, y: n.y + Math.sin(a) * r1 * 0.2 }), p1 = P({ x: n.x + Math.cos(a) * r1, y: n.y + Math.sin(a) * r1 }); g.lineBetween(p0.x, p0.y, p1.x, p1.y); }
      // Inelul în expansiune: bandă albă cu strălucire cyan.
      const front = done ? 0 : 1;
      gl.lineStyle(26 * (front + 0.3 * linger), PAL.ice, (0.3 * linger + 0.3 * front)); gl.strokeEllipse(s.x, s.y, rx * 2, ry * 2);
      t.lineStyle(7 * (0.3 + 0.7 * linger), 0x0a2030, 0.5 * linger); t.strokeEllipse(s.x, s.y, rx * 2, ry * 2);
      t.lineStyle(4 * (0.3 + 0.7 * linger), PAL.iceWhite, 0.95 * linger); t.strokeEllipse(s.x, s.y, rx * 2, ry * 2);
      // Cristale: apar când inelul trece peste ele, cresc repede, apoi se topesc odată cu câmpul.
      for (const sk of n.spikes) {
        const age = n.t - sk.r / sp; if (age < 0) continue;
        const p = P({ x: n.x + Math.cos(sk.a) * sk.r, y: n.y + Math.sin(sk.a) * sk.r });
        const h = sk.h * clamp(age * 7, 0, 1) * (0.35 + 0.65 * linger);
        if (h < 2) continue;
        t.fillStyle(0x0a2030, 0.9 * linger); t.fillTriangle(p.x - sk.w - 1.5, p.y + 1, p.x + sk.w + 1.5, p.y + 1, p.x, p.y - h - 2);
        t.fillStyle(PAL.ice, 0.95 * linger); t.fillTriangle(p.x - sk.w, p.y, p.x + sk.w, p.y, p.x, p.y - h);
        t.fillStyle(PAL.iceWhite, 0.95 * linger); t.fillTriangle(p.x - sk.w, p.y, p.x - 1, p.y, p.x, p.y - h);
      }
      gl.fillStyle(PAL.ice, 0.14 * linger); gl.fillEllipse(s.x, s.y, rx * 2, ry * 2);
    }
    this.novas = this.novas.filter(n => n.t < n.R / N.speed + 1.5);
  }

  // ------------------------------------------------------------------------------------------ Puls de legătură
  private drawPulses(g: G, gl: G, t: G, dt: number) {
    for (const p of this.pulses) {
      p.t += dt;
      const k = clamp(p.t / 0.7, 0, 1), r = p.R * (0.2 + 0.8 * k), a = 1 - k, s = P(p);
      t.lineStyle(5, 0x7fb4ff, a); t.strokeEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2);
      t.lineStyle(2, 0xffe9a0, a); t.strokeEllipse(s.x, s.y, r * 1.8 * SQ2, r * 0.9 * SQ2);
      gl.fillStyle(0x7fb4ff, 0.2 * a); gl.fillEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2);
      for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU + p.t, q = P({ x: p.x + Math.cos(an) * r, y: p.y + Math.sin(an) * r }); g.fillStyle(0xffe9a0, a); g.fillCircle(q.x, q.y, 3); }
    }
    this.pulses = this.pulses.filter(p => p.t < 0.7);
  }

  // ------------------------------------------------------------------------------------------ Ecou (Cantor)
  private drawEcho(hz: Echo, g: G, gl: G, t: G, time: number, idx: number) {
    const strike = hz.state === 'strike';
    const dur = (hz.n > 0 && hz.gap ? hz.gap : hz.delay) || 1;
    const k = strike ? clamp(hz.t / (hz.strike || 0.3), 0, 1) : clamp(hz.t / dur, 0, 1);
    const rem = Math.max(0, dur - hz.t);
    const pulse = 0.7 + 0.3 * Math.sin(time * 14);
    const PEARL = PAL.echo, RED = PAL.danger;
    // Geometria (în coordonate de lume → ecran) ca listă de poligon sau elipsă.
    let center: Vec; let outline: (gg: G, inflate: number) => void; let fill: (gg: G, inflate: number) => void; let hatch: (gg: G) => void;
    if (hz.shape === 'circle') {
      const c = hz.path[0], R = hz.radius; center = c; const s = P(c);
      const el = (gg: G, inf: number, stroke: boolean) => { const r = R + inf; if (stroke) gg.strokeEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2); else gg.fillEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2); };
      outline = (gg, inf) => el(gg, inf, true); fill = (gg, inf) => el(gg, inf, false);
      hatch = gg => { gg.lineStyle(2, PEARL, 0.25); for (let i = -4; i <= 4; i++) { const o = i * R * 0.22 + ((time * 14) % (R * 0.22)); const a = P({ x: c.x + o - R * 0.5, y: c.y - R * 0.5 }), b = P({ x: c.x + o + R * 0.5, y: c.y + R * 0.5 }); if (Math.abs(o) < R) gg.lineBetween(a.x, a.y, b.x, b.y); } };
    } else {
      const a0 = hz.path[0], a1 = hz.path[1] ?? hz.path[0], d = { x: a1.x - a0.x, y: a1.y - a0.y }, L = Math.hypot(d.x, d.y) || 1;
      const u = { x: d.x / L, y: d.y / L }, n = { x: -u.y, y: u.x };
      center = { x: (a0.x + a1.x) / 2, y: (a0.y + a1.y) / 2 };
      const quad = (inf: number): Vec[] => { const hw = hz.width / 2 + inf; return [
        P({ x: a0.x + n.x * hw - u.x * inf, y: a0.y + n.y * hw - u.y * inf }), P({ x: a1.x + n.x * hw + u.x * inf, y: a1.y + n.y * hw + u.y * inf }),
        P({ x: a1.x - n.x * hw + u.x * inf, y: a1.y - n.y * hw + u.y * inf }), P({ x: a0.x - n.x * hw - u.x * inf, y: a0.y - n.y * hw - u.y * inf })]; };
      const path = (gg: G, inf: number) => { const q = quad(inf); gg.beginPath(); q.forEach((p, i) => (i ? gg.lineTo(p.x, p.y) : gg.moveTo(p.x, p.y))); gg.closePath(); };
      outline = (gg, inf) => { path(gg, inf); gg.strokePath(); }; fill = (gg, inf) => { path(gg, inf); gg.fillPath(); };
      hatch = gg => { gg.lineStyle(2, PEARL, 0.25); const hw = hz.width / 2; for (let l = (time * 40) % 36; l < L; l += 36) { const p = P({ x: a0.x + u.x * l + n.x * hw, y: a0.y + u.y * l + n.y * hw }), q = P({ x: a0.x + u.x * (l + 18) - n.x * hw, y: a0.y + u.y * (l + 18) - n.y * hw }); gg.lineBetween(p.x, p.y, q.x, q.y); } };
    }
    const cs = P(center);
    if (!strike) {
      g.fillStyle(PEARL, 0.1 + 0.2 * k); fill(g, 0); hatch(g);
      gl.fillStyle(PEARL, 0.06 + 0.1 * k); fill(gl, 4);
      // Ondulații care se întind spre exterior (ecoul).
      for (let i = 0; i < 3; i++) { const ph = (time * 0.9 + i / 3) % 1; t.lineStyle(2, PEARL, 0.5 * (1 - ph)); outline(t, ph * 26); }
      t.lineStyle(7, 0x000000, 0.55); outline(t, 0);
      t.lineStyle(4, RED, 0.55 + 0.45 * k * pulse); outline(t, 0);
      t.lineStyle(1.8, PEARL, 0.9); outline(t, -3);
      // Clopoțel-cronometru: arc care se umple + secunde rămase.
      const r0 = 20;
      t.lineStyle(7, 0x000000, 0.75); t.beginPath(); t.arc(cs.x, cs.y - 8, r0, 0, TAU); t.strokePath();
      t.lineStyle(5, RED, 1); t.beginPath(); t.arc(cs.x, cs.y - 8, r0, -Math.PI / 2, -Math.PI / 2 + TAU * k, false); t.strokePath();
      t.lineStyle(2, PEARL, 1); t.beginPath(); t.arc(cs.x, cs.y - 8, r0 - 4, 0, TAU); t.strokePath();
      gl.fillStyle(PEARL, 0.35); gl.fillCircle(cs.x, cs.y - 8, r0 + 2);
      this.txt('ec' + idx, rem.toFixed(1), cs.x, cs.y - 8, '#ffffff', 15, 1);
      // Repetări rămase: puncte sidefii sub cronometru.
      const reps = Math.max(1, hz.repeats), left = clamp(reps - hz.n, 0, reps);
      for (let i = 0; i < reps; i++) { const px = cs.x + (i - (reps - 1) / 2) * 12, py = cs.y + 22; t.fillStyle(0x000000, 0.9); t.fillCircle(px, py, 5); t.fillStyle(i < left ? PEARL : 0x4a4f6e, 1); t.fillCircle(px, py, 3.5); }
      if (hz.extra) this.txt('ex' + idx, 'ECOU SUPLIMENTAR', cs.x, cs.y - 42, '#ffb0c0', 11, 0.9);
    } else {
      const a = 1 - k * 0.6;
      g.fillStyle(0xffffff, 0.55 * a); fill(g, 0); g.fillStyle(RED, 0.3 * a); fill(g, 0);
      gl.fillStyle(RED, 0.35 * a); fill(gl, 10); gl.fillStyle(0xffffff, 0.25 * a); fill(gl, 0);
      t.lineStyle(9, 0x000000, 0.7); outline(t, 0); t.lineStyle(6, RED, a); outline(t, 0); t.lineStyle(2.5, 0xffffff, a); outline(t, -2);
    }
  }

  // ------------------------------------------------------------------------------------------ Sector încins
  private drawHot(hz: Hot, g: G, gl: G, t: G, time: number, idx: number) {
    const warn = hz.state === 'warn', k = warn ? clamp(hz.t / (hz.warn || 1), 0, 1) : 1, pul = 0.7 + 0.3 * Math.sin(time * (warn ? 16 : 9));
    const N = 22, arc = (r: number, i: number) => { const a = hz.a0 + ((hz.a1 - hz.a0) * i) / N; return P({ x: hz.center.x + Math.cos(a) * r, y: hz.center.y + Math.sin(a) * r }); };
    const sector = (gg: G, r0: number, r1: number) => {
      gg.beginPath();
      for (let i = 0; i <= N; i++) { const p = arc(r1, i); if (i) gg.lineTo(p.x, p.y); else gg.moveTo(p.x, p.y); }
      for (let i = N; i >= 0; i--) { const p = arc(r0, i); gg.lineTo(p.x, p.y); }
      gg.closePath();
    };
    const mid = (hz.rIn + hz.rOut) / 2;
    if (warn) {
      g.fillStyle(PAL.dangerDeep, 0.3); sector(g, hz.rIn, hz.rOut); g.fillPath();
      g.fillStyle(PAL.hotSector, 0.15 + 0.4 * k); sector(g, hz.rIn, hz.rIn + (hz.rOut - hz.rIn) * Math.max(0.05, k)); g.fillPath();
      t.lineStyle(7, 0x000000, 0.6); sector(t, hz.rIn, hz.rOut); t.strokePath();
      t.lineStyle(4, PAL.danger, 0.6 + 0.4 * pul); sector(t, hz.rIn, hz.rOut); t.strokePath();
      t.lineStyle(1.8, 0xffffff, 0.8); sector(t, hz.rIn + 3, hz.rOut - 3); t.strokePath();
      gl.fillStyle(PAL.danger, 0.15 * pul); sector(gl, hz.rIn, hz.rOut); gl.fillPath();
    } else {
      g.fillStyle(0x3a0a04, 0.8); sector(g, hz.rIn, hz.rOut); g.fillPath();
      g.fillStyle(PAL.lava, 0.8); sector(g, hz.rIn + 4, hz.rOut - 4); g.fillPath();
      g.fillStyle(PAL.lavaCore, 0.55 * pul); sector(g, hz.rIn + (hz.rOut - hz.rIn) * 0.3, hz.rOut - (hz.rOut - hz.rIn) * 0.3); g.fillPath();
      gl.fillStyle(0xff7a1a, 0.3 * pul); sector(gl, hz.rIn - 6, hz.rOut + 6); gl.fillPath();
      t.lineStyle(3, 0xffffff, 0.9); sector(t, hz.rIn, hz.rOut); t.strokePath();
      for (let i = 0; i < 10; i++) { const a = hz.a0 + (hz.a1 - hz.a0) * ((i + 0.5 + Math.sin(time * 3 + i)) / 10.5), r = mid + Math.sin(time * 5 + i * 2) * (hz.rOut - hz.rIn) * 0.3, p = P({ x: hz.center.x + Math.cos(a) * r, y: hz.center.y + Math.sin(a) * r }), hh = 14 + 14 * Math.abs(Math.sin(time * 9 + i * 3)); t.fillStyle(PAL.lavaCore, 0.85); t.fillTriangle(p.x - 7, p.y, p.x + 7, p.y, p.x, p.y - hh); t.fillStyle(0xffffff, 0.8); t.fillTriangle(p.x - 3, p.y, p.x + 3, p.y, p.x, p.y - hh * 0.55); }
    }
    // Calea de evitare: săgeți cyan pe traseu.
    if (hz.avoid && hz.avoid.length > 1) {
      const pts = hz.avoid.map(P);
      t.lineStyle(7, 0x000000, 0.5); t.beginPath(); pts.forEach((p, i) => (i ? t.lineTo(p.x, p.y) : t.moveTo(p.x, p.y))); t.strokePath();
      t.lineStyle(3.5, PAL.spearGlow, 0.9); t.beginPath(); pts.forEach((p, i) => (i ? t.lineTo(p.x, p.y) : t.moveTo(p.x, p.y))); t.strokePath();
      const l = pts[pts.length - 1], pr = pts[pts.length - 2], an = Math.atan2(l.y - pr.y, l.x - pr.x);
      t.fillStyle(PAL.spearGlow, 1); t.fillTriangle(l.x + Math.cos(an) * 14, l.y + Math.sin(an) * 14, l.x + Math.cos(an + 2.5) * 12, l.y + Math.sin(an + 2.5) * 12, l.x + Math.cos(an - 2.5) * 12, l.y + Math.sin(an - 2.5) * 12);
    }
    void idx;
  }

  private drawPlate(hz: Plate, g: G, gl: G, time: number) {
    const s = P(hz.pos), r = hz.radius, lit = hz.state === 'lit', warn = hz.state === 'warn', pul = 0.6 + 0.4 * Math.sin(time * (warn ? 18 : 6));
    const col = lit ? PAL.danger : warn ? PAL.bronzeHot : 0x6a7298;
    g.fillStyle(0x05060c, 0.7); g.fillEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2);
    g.fillStyle(col, lit ? 0.7 : warn ? 0.3 + 0.3 * pul : 0.18); g.fillEllipse(s.x, s.y, r * 1.8 * SQ2, r * 0.9 * SQ2);
    g.lineStyle(3, col, 0.9); g.strokeEllipse(s.x, s.y, r * 2 * SQ2, r * SQ2);
    g.lineStyle(1.5, col, 0.6); g.strokeEllipse(s.x, s.y, r * 1.2 * SQ2, r * 0.6 * SQ2);
    if (lit || warn) { gl.fillStyle(col, 0.3 * pul); gl.fillEllipse(s.x, s.y, r * 2.6 * SQ2, r * 1.3 * SQ2); }
  }

  // ------------------------------------------------------------------------------------------ inamici / eroi
  /** Înghețat, încetinit, încărcături de Suprasarcină — deasupra inamicului (la sol: `g`, deasupra: `t`). */
  enemyOverlay(e: Enemy, s: Vec, g: G, gl: G, t: G, time: number) {
    const fz = this.frozen.get(e.id), h = e.kind === 'boss' ? 150 : e.kind === 'riveter' ? 76 : 48;
    if (fz !== undefined && fz > this.time) {
      const k = clamp((fz - this.time) / 0.4, 0, 1), r = e.radius + 12;
      gl.fillStyle(PAL.ice, 0.25 * k); gl.fillEllipse(s.x, s.y - h * 0.5, r * 3, h * 1.3);
      for (const sg of [-1, 0, 1]) {
        const hh = h * (0.9 - Math.abs(sg) * 0.25), x = s.x + sg * r * 0.8;
        t.fillStyle(0x0a2030, 0.9); t.fillTriangle(x - 12, s.y + 2, x + 12, s.y + 2, x + sg * 3, s.y - hh - 3);
        t.fillStyle(PAL.ice, 0.62 * k + 0.2); t.fillTriangle(x - 10, s.y, x + 10, s.y, x + sg * 3, s.y - hh);
        t.fillStyle(PAL.iceWhite, 0.8); t.fillTriangle(x - 10, s.y, x, s.y, x + sg * 3, s.y - hh);
      }
      t.lineStyle(3, PAL.iceWhite, 0.9 * k); t.strokeEllipse(s.x, s.y, r * 2.4, r * 1.2);
    } else if ((e.slow ?? 0) > 0 && (e.slowT ?? 0) > 0) {
      const k = clamp((e.slowT ?? 0) / 0.5, 0, 1);
      g.lineStyle(3, PAL.ice, 0.8 * k); g.strokeEllipse(s.x, s.y, e.radius * 3, e.radius * 1.5);
      g.fillStyle(PAL.ice, 0.18 * k); g.fillEllipse(s.x, s.y, e.radius * 3, e.radius * 1.5);
      for (let i = 0; i < 3; i++) { const a = time * 2 + (i * TAU) / 3, x = s.x + Math.cos(a) * e.radius * 1.4, y = s.y + Math.sin(a) * e.radius * 0.7; t.fillStyle(PAL.iceWhite, 0.9 * k); t.fillTriangle(x - 3, y, x + 3, y, x, y - 8); }
    }
    const ch = this.charges.get(e.id);
    if (ch && ch.c > 0) {
      const n = CFG.skills.bolt.overcharge.stacks - 1;
      for (let i = 0; i < n; i++) {
        const a = time * 3 + (i * TAU) / n, x = s.x + Math.cos(a) * 22, y = s.y - h - 8 + Math.sin(a) * 7, on = i < ch.c;
        t.fillStyle(0x000000, 1); t.fillTriangle(x - 7, y - 3, x + 7, y - 3, x, y + 10); t.fillTriangle(x - 7, y + 3, x + 7, y + 3, x, y - 10);
        t.fillStyle(on ? PAL.spearGlow : 0x2a3a44, 1); t.fillTriangle(x - 5, y - 2, x + 5, y - 2, x, y + 8); t.fillTriangle(x - 5, y + 2, x + 5, y + 2, x, y - 8);
        if (on) { gl.fillStyle(PAL.spearGlow, 0.4); gl.fillCircle(x, y, 11); }
      }
    }
  }

  /** Fulger încărcat (charged_return): scântei cyan în jurul eroului și al suliței din mână. */
  heroOverlay(pl: Player, hs: Vec, gl: G, t: G, time: number) {
    if (!pl.hero.boltPrimed || !pl.hero.alive) return;
    const f = 0.7 + 0.3 * Math.sin(time * 12);
    gl.fillStyle(PAL.spearGlow, 0.25 * f); gl.fillEllipse(hs.x, hs.y - 26, 70, 90);
    t.lineStyle(2.5, PAL.spearGlow, 0.9); t.strokeEllipse(hs.x, hs.y, 44 + 4 * f, 20 + 2 * f);
    for (let i = 0; i < 4; i++) {
      const a = time * 7 + (i * TAU) / 4, x = hs.x + Math.cos(a) * 20, y = hs.y - 26 + Math.sin(a * 1.3) * 22;
      const x2 = x + (hash2(i, Math.floor(time * 20)) - 0.5) * 16, y2 = y + (hash2(i + 5, Math.floor(time * 20)) - 0.5) * 16;
      t.lineStyle(2, 0xffffff, 0.95); t.lineBetween(x, y, x2, y2); t.lineStyle(4, PAL.spearGlow, 0.5); t.lineBetween(x, y, x2, y2);
    }
    this.txt('pr' + pl.id, 'Q: FULGER ÎNCĂRCAT', hs.x, hs.y - 88, '#9ff4ff', 12, 0.95);
  }
}
