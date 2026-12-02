// Desenul procedural al arenei și al entităților (Iris). Citește doar starea World + evenimente.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { Enemy, GameEvent, Telegraph, Vec } from '../sim/types';
import type { World } from '../sim/world';

export const PAL = {
  bg: 0x0d0b0a,
  floor: 0x2a2320,
  floorLine: 0x3a302a,
  soot: 0x161210,
  bronze: 0xb8742a,
  bronzeHot: 0xffa23a,
  hero: 0xd9e6e8,
  heroAccent: 0x4fe3ff,
  spear: 0xeafcff,
  spearGlow: 0x4fe3ff,
  chain: 0xc9a45a,
  danger: 0xff2a3a,
  dangerSoft: 0xff5a4a,
  ember: 0xffb02e,
  grunt: 0x3b2f2a,
  gruntCrack: 0xff7a1a,
  riveter: 0x4a3f4f,
  boss: 0x5a4636,
};

interface FloatText { t: Phaser.GameObjects.Text; life: number; vy: number }
interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; color: number; size: number }

const P = (p: Vec) => toScreen(p.x, p.y);

export class Renderer {
  private floor: Phaser.GameObjects.Graphics;
  private ground: Phaser.GameObjects.Graphics;
  private actors: Phaser.GameObjects.Graphics;
  private top: Phaser.GameObjects.Graphics;
  private texts: FloatText[] = [];
  private particles: Particle[] = [];
  private shake = 0;
  private time = 0;
  private bellSwing = 0;
  private flashes: { x: number; y: number; r: number; life: number; color: number }[] = [];

  constructor(private scene: Phaser.Scene) {
    scene.cameras.main.setBackgroundColor(PAL.bg);
    this.floor = scene.add.graphics().setDepth(0);
    this.ground = scene.add.graphics().setDepth(1);
    this.actors = scene.add.graphics().setDepth(2);
    this.top = scene.add.graphics().setDepth(3);
    this.drawFloor();
  }

  reset(_w: World) {
    for (const t of this.texts) t.t.destroy();
    this.texts = [];
    this.particles = [];
    this.flashes = [];
    this.shake = 0;
  }

  onResize() { /* Camera se recentrează în fiecare cadru; nimic de refăcut. */ }

  private drawFloor() {
    const g = this.floor;
    const R = CFG.arena.radius;
    // Podea: disc izometric cu dale.
    g.fillStyle(PAL.floor, 1);
    g.beginPath();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const s = toScreen(Math.cos(a) * R, Math.sin(a) * R);
      if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y);
    }
    g.closePath(); g.fillPath();
    g.lineStyle(1, PAL.floorLine, 0.7);
    for (let x = -R; x <= R; x += 60) {
      const h = Math.sqrt(Math.max(0, R * R - x * x));
      const a = toScreen(x, -h), b = toScreen(x, h);
      g.lineBetween(a.x, a.y, b.x, b.y);
      const c = toScreen(-h, x), d = toScreen(h, x);
      g.lineBetween(c.x, c.y, d.x, d.y);
    }
    // Margine de zidărie.
    g.lineStyle(10, PAL.soot, 1);
    g.beginPath();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const s = toScreen(Math.cos(a) * (R + 5), Math.sin(a) * (R + 5));
      if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y);
    }
    g.strokePath();
  }

  handle(events: GameEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          this.floatText(e.pos, String(e.amount), e.source === 'return' ? '#7ff0ff' : e.source === 'ember' ? '#ffc04a' : '#ffffff', e.heavy ? 22 : 16);
          this.burst(e.pos, e.source === 'return' ? PAL.spearGlow : PAL.bronzeHot, e.heavy ? 14 : 7);
          this.shake = Math.max(this.shake, e.heavy ? 7 : 3);
          break;
        }
        case 'immune': this.floatText(e.pos, 'doar la retur!', '#9aa8b0', 13); break;
        case 'kill': this.burst(e.pos, PAL.gruntCrack, 18); break;
        case 'heroHurt': this.shake = Math.max(this.shake, 10); this.floatText(e.pos, '-' + e.amount, '#ff5050', 18); break;
        case 'spearEmbed': this.burst(e.pos, e.surface === 'bell' ? PAL.bronzeHot : 0xbbbbbb, 8); if (e.surface === 'bell') this.bellSwing = 1; break;
        case 'bellToll': this.bellSwing = e.strong ? 2 : 1; this.shake = Math.max(this.shake, e.strong ? 12 : 5); break;
        case 'bossSlam': this.shake = Math.max(this.shake, 14); this.burst(e.pos, PAL.bronzeHot, 24); break;
        case 'hook': this.flash(e.pos, 40, PAL.spearGlow); break;
        case 'pickup': this.flash(e.pos, 50, e.kind === 'relic' ? 0xffd27a : 0xff6060); break;
      }
    }
  }

  private flash(p: Vec, r: number, color: number) {
    const s = P(p);
    this.flashes.push({ x: s.x, y: s.y, r, life: 0.25, color });
  }

  private floatText(p: Vec, text: string, color: string, size: number) {
    const s = P(p);
    const t = this.scene.add.text(s.x + (Math.random() - 0.5) * 16, s.y - 40, text, {
      fontFamily: 'Georgia, serif', fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 4, fontStyle: 'bold',
    }).setOrigin(0.5).setDepth(10);
    this.texts.push({ t, life: 0.8, vy: -50 });
  }

  private burst(p: Vec, color: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 80 + Math.random() * 180;
      this.particles.push({ x: p.x, y: p.y, z: 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 80 + Math.random() * 160, life: 0.5, max: 0.5, color, size: 2 + Math.random() * 2 });
    }
  }

  draw(w: World, dt: number) {
    this.time += dt;
    const cam = this.scene.cameras.main;
    if (this.shake > 0.1) {
      cam.scrollX += (Math.random() - 0.5) * this.shake;
      cam.scrollY += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-14 * dt);
    }
    this.bellSwing *= Math.exp(-2 * dt);
    const g = this.ground, a = this.actors, t = this.top;
    g.clear(); a.clear(); t.clear();

    // Pericole la sol.
    for (const hz of w.hazards) {
      if (hz.kind === 'ember') {
        const s = P(hz.pos), k = hz.life / hz.maxLife;
        g.fillStyle(PAL.ember, 0.25 + 0.35 * k);
        g.fillEllipse(s.x, s.y, hz.radius * 2 * 1.4, hz.radius * 1.4);
      } else {
        this.ringIso(g, hz.center, hz.r, hz.thickness, PAL.danger, 0.75);
      }
    }
    // Semnalizări (telegraph) — mereu sub actori, dar foarte saturate.
    for (const e of w.enemies) if (e.telegraph) this.drawTelegraph(g, e.telegraph);

    // Pickups.
    for (const p of w.pickups) {
      const s = P(p.pos);
      const bob = Math.sin(this.time * 4 + p.id) * 4;
      if (p.kind === 'relic') {
        g.fillStyle(0xffd27a, 0.15); g.fillRect(s.x - 10, s.y - 300, 20, 300);
        a.fillStyle(0xffd27a, 1); a.fillCircle(s.x, s.y - 18 + bob, 9);
        a.lineStyle(2, 0xffffff, 1); a.strokeCircle(s.x, s.y - 18 + bob, 12);
      } else {
        a.fillStyle(0xff4040, 1); a.fillCircle(s.x, s.y - 10 + bob, 6);
      }
    }

    // Actori sortați după adâncime.
    type D = { y: number; fn: () => void };
    const list: D[] = [];
    const hs = P(w.hero.pos);
    list.push({ y: hs.y, fn: () => this.drawHero(a, w) });
    for (const e of w.enemies) { const s = P(e.pos); list.push({ y: s.y, fn: () => this.drawEnemy(a, e) }); }
    list.push({ y: 0, fn: () => this.drawBell(a) });
    list.sort((p, q) => p.y - q.y);
    for (const d of list) d.fn();

    // Proiectile.
    for (const p of w.projectiles) {
      const s = P(p.pos);
      t.fillStyle(PAL.danger, 1); t.fillCircle(s.x, s.y - 16, 6);
      t.lineStyle(2, 0xffffff, 1); t.strokeCircle(s.x, s.y - 16, 6);
    }

    // Sulița și lanțul — mereu deasupra, ca să fie vizibile chiar în grupuri.
    this.drawSpear(t, w);

    // Particule.
    for (const p of this.particles) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= 600 * dt;
      if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.6; p.vy *= 0.6; }
      const s = P(p); t.fillStyle(p.color, Math.max(0, p.life / p.max)); t.fillRect(s.x, s.y - p.z, p.size, p.size);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const f of this.flashes) {
      f.life -= dt; t.lineStyle(3, f.color, Math.max(0, f.life * 4)); t.strokeEllipse(f.x, f.y, f.r * 2 * (1.3 - f.life), f.r * (1.3 - f.life));
    }
    this.flashes = this.flashes.filter(f => f.life > 0);
    for (const ft of this.texts) { ft.life -= dt; ft.t.y += ft.vy * dt; ft.t.setAlpha(Math.min(1, ft.life * 3)); if (ft.life <= 0) ft.t.destroy(); }
    this.texts = this.texts.filter(f => f.life > 0);
  }

  private ringIso(g: Phaser.GameObjects.Graphics, c: Vec, r: number, thick: number, color: number, alpha: number) {
    const s = P(c);
    g.lineStyle(thick * 0.7, color, alpha);
    g.strokeEllipse(s.x, s.y, r * 2 * Math.SQRT2, r * Math.SQRT2);
  }

  private polyIso(g: Phaser.GameObjects.Graphics, pts: Vec[]) {
    g.beginPath();
    pts.forEach((p, i) => { const s = P(p); if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y); });
    g.closePath();
  }

  private drawTelegraph(g: Phaser.GameObjects.Graphics, tg: Telegraph) {
    if (tg.kind === 'line' || tg.kind === 'rect') {
      const o = tg.kind === 'line' ? tg.from : tg.origin;
      const d = tg.dir, n = { x: -d.y, y: d.x }, hw = tg.width / 2;
      const quad = (L: number) => [
        { x: o.x + n.x * hw, y: o.y + n.y * hw }, { x: o.x + n.x * hw + d.x * L, y: o.y + n.y * hw + d.y * L },
        { x: o.x - n.x * hw + d.x * L, y: o.y - n.y * hw + d.y * L }, { x: o.x - n.x * hw, y: o.y - n.y * hw },
      ];
      g.fillStyle(PAL.danger, 0.18); this.polyIso(g, quad(tg.length)); g.fillPath();
      g.fillStyle(PAL.danger, 0.45); this.polyIso(g, quad(tg.length * tg.progress)); g.fillPath();
      g.lineStyle(2, PAL.dangerSoft, 0.9); this.polyIso(g, quad(tg.length)); g.strokePath();
    } else if (tg.kind === 'circle') {
      const s = P(tg.center);
      g.fillStyle(PAL.danger, 0.2); g.fillEllipse(s.x, s.y, tg.radius * 2 * Math.SQRT2, tg.radius * Math.SQRT2);
      g.fillStyle(PAL.danger, 0.4); g.fillEllipse(s.x, s.y, tg.radius * 2 * Math.SQRT2 * tg.progress, tg.radius * Math.SQRT2 * tg.progress);
    } else {
      this.ringIso(g, tg.center, tg.radius, 6 + 10 * tg.progress, PAL.danger, 0.4 + 0.5 * tg.progress);
    }
  }

  private drawHero(g: Phaser.GameObjects.Graphics, w: World) {
    const h = w.hero, s = P(h.pos);
    g.fillStyle(0x000000, 0.45); g.fillEllipse(s.x, s.y, 34, 16);
    const blink = h.invuln > 0 && h.dashT <= 0 && Math.floor(this.time * 20) % 2 === 0;
    const body = h.hurtFlash > 0 ? 0xff7070 : blink ? 0x8899aa : PAL.hero;
    g.fillStyle(0x2a3a44, 1); g.fillRoundedRect(s.x - 10, s.y - 38, 20, 34, 7);
    g.fillStyle(body, 1); g.fillRoundedRect(s.x - 8, s.y - 36, 16, 22, 6);
    g.fillStyle(body, 1); g.fillCircle(s.x, s.y - 44, 8);
    g.fillStyle(PAL.heroAccent, 1); g.fillRect(s.x - 8, s.y - 28, 16, 3);
    // Direcția privirii.
    const f = toScreen(h.facing.x, h.facing.y);
    g.lineStyle(2, PAL.heroAccent, 0.6); g.lineBetween(s.x, s.y, s.x + f.x * 26, s.y + f.y * 26);
    if (h.meleeSwing > 0) {
      const k = 1 - h.meleeSwing / CFG.hero.melee.swing;
      const base = Math.atan2(h.meleeDir.y, h.meleeDir.x);
      const half = (CFG.hero.melee.arcDeg / 2) * Math.PI / 180;
      g.lineStyle(5, 0xffffff, 0.8 * (1 - k));
      g.beginPath();
      for (let i = 0; i <= 12; i++) {
        const ang = base - half + (i / 12) * half * 2;
        const pt = P({ x: h.pos.x + Math.cos(ang) * CFG.hero.melee.range, y: h.pos.y + Math.sin(ang) * CFG.hero.melee.range });
        if (i === 0) g.moveTo(pt.x, pt.y - 20); else g.lineTo(pt.x, pt.y - 20);
      }
      g.strokePath();
    }
  }

  private drawEnemy(g: Phaser.GameObjects.Graphics, e: Enemy) {
    const s = P(e.pos), r = e.radius;
    g.fillStyle(0x000000, 0.45); g.fillEllipse(s.x, s.y, r * 2.2, r * 1.1);
    const flash = e.hitFlash > 0;
    if (e.kind === 'dummy') {
      g.fillStyle(flash ? 0xffffff : 0x6b5a48, 1); g.fillRect(s.x - 3, s.y - 50, 6, 50);
      g.fillStyle(flash ? 0xffffff : 0x8a7458, 1); g.fillRoundedRect(s.x - 14, s.y - 46, 28, 26, 5);
      g.lineStyle(2, PAL.spearGlow, 0.5 + 0.3 * Math.sin(this.time * 4)); g.strokeEllipse(s.x, s.y, r * 2.6, r * 1.3);
    } else {
      const col = e.kind === 'grunt' ? PAL.grunt : e.kind === 'riveter' ? PAL.riveter : PAL.boss;
      const hgt = e.kind === 'boss' ? 110 : e.kind === 'riveter' ? 46 : 34;
      g.fillStyle(flash ? 0xffffff : col, 1); g.fillRoundedRect(s.x - r, s.y - hgt, r * 2, hgt, r * 0.6);
      g.fillStyle(e.vulnerable ? 0xffe060 : PAL.gruntCrack, 1); g.fillCircle(s.x, s.y - hgt * 0.7, e.kind === 'boss' ? 9 : 4);
      if (e.stun > 0 || e.vulnerable) { g.lineStyle(3, 0xffe060, 0.9); g.strokeEllipse(s.x, s.y - hgt - 10, 30, 10); }
    }
    if (e.hp < e.maxHp && e.kind !== 'boss') {
      g.fillStyle(0x000000, 0.7); g.fillRect(s.x - 18, s.y - (e.kind === 'dummy' ? 62 : 52), 36, 5);
      g.fillStyle(0xff4040, 1); g.fillRect(s.x - 17, s.y - (e.kind === 'dummy' ? 61 : 51), 34 * (e.hp / e.maxHp), 3);
    }
  }

  private drawBell(g: Phaser.GameObjects.Graphics) {
    const R = CFG.arena.bellRadius;
    const sw = Math.sin(this.time * 6) * 4 * this.bellSwing;
    g.fillStyle(0x000000, 0.5); g.fillEllipse(0, 0, R * 2 * Math.SQRT2, R * Math.SQRT2);
    // Corpul clopotului.
    g.fillStyle(0x6a4320, 1);
    g.fillRoundedRect(-R * 1.0 + sw, -R * 2.1, R * 2.0, R * 2.1, { tl: R * 0.9, tr: R * 0.9, bl: 6, br: 6 });
    g.fillStyle(PAL.bronze, 1);
    g.fillRoundedRect(-R * 0.85 + sw, -R * 2.0, R * 0.5, R * 1.9, { tl: R * 0.4, tr: 0, bl: 4, br: 0 });
    g.fillStyle(0x4a2e16, 1); g.fillEllipse(sw, -4, R * 2.1, 26);
    // Crăpătura incandescentă.
    g.lineStyle(3, PAL.bronzeHot, 0.8 + 0.2 * Math.sin(this.time * 3));
    g.beginPath(); g.moveTo(10 + sw, -R * 1.9); g.lineTo(-4 + sw, -R * 1.3); g.lineTo(14 + sw, -R * 0.9); g.lineTo(2 + sw, -R * 0.3); g.strokePath();
    // Lanțul de suspendare.
    g.lineStyle(4, PAL.chain, 0.6); g.lineBetween(sw * 0.5, -R * 2.1, 0, -R * 2.1 - 300);
  }

  private drawSpear(g: Phaser.GameObjects.Graphics, w: World) {
    const sp = w.spear, h = w.hero;
    if (sp.state === 'held') return;
    const hs = P(h.pos), ss = P(sp.pos);
    const z = sp.state === 'embedded' ? 8 : 22;
    // Lanțul.
    g.lineStyle(2, PAL.chain, 0.9);
    const n = 14;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 0.6) / n;
      const sag = (tt: number) => Math.sin(tt * Math.PI) * (sp.state === 'embedded' ? 14 : 4);
      g.lineBetween(hs.x + (ss.x - hs.x) * t0, hs.y - 26 + (ss.y - z - hs.y + 26) * t0 + sag(t0), hs.x + (ss.x - hs.x) * t1, hs.y - 26 + (ss.y - z - hs.y + 26) * t1 + sag(t1));
    }
    // Umbra și marcajul de la sol.
    g.fillStyle(0x000000, 0.5); g.fillEllipse(ss.x, ss.y, 18, 8);
    if (sp.state === 'embedded') {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
      g.lineStyle(3, PAL.spearGlow, 0.5 + 0.5 * pulse); g.strokeEllipse(ss.x, ss.y, 44 + pulse * 8, 22 + pulse * 4);
    }
    // Corpul suliței.
    const dir = sp.state === 'returning' ? { x: -sp.dir.x, y: -sp.dir.y } : sp.dir;
    const d = toScreen(dir.x, dir.y);
    const dl = Math.hypot(d.x, d.y) || 1;
    const ux = d.x / dl, uy = d.y / dl;
    const tipX = ss.x + ux * 18, tipY = ss.y - z + uy * 18 + (sp.state === 'embedded' ? 8 : 0);
    const tailX = ss.x - ux * 30, tailY = ss.y - z - uy * 30 - (sp.state === 'embedded' ? 22 : 0);
    g.lineStyle(9, PAL.spearGlow, 0.35); g.lineBetween(tailX, tailY, tipX, tipY);
    g.lineStyle(4, PAL.spear, 1); g.lineBetween(tailX, tailY, tipX, tipY);
    g.fillStyle(0xffffff, 1); g.fillTriangle(tipX + ux * 10, tipY + uy * 10, tipX - uy * 6, tipY + ux * 6, tipX + uy * 6, tipY - ux * 6);
  }
}
