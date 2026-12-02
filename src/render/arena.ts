// Arena: turnătorie de clopote abandonată. Podea de dale, zid înalt doar în spatele eroului (jumătatea „din spate”
// a cercului), parapet jos în față (nu acoperă nimic), canale de metal topit, lanțuri atârnate de zid.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { Vec } from '../sim/types';
import { PAL } from './palette';

const R = CFG.arena.radius;
const WALL_H = 150;
const CURB_H = 14;
const TAU = Math.PI * 2;

const S = (x: number, y: number) => toScreen(x, y);
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Înălțimea zidului la unghiul a: maximă în spate (a ≈ 5π/4), coboară spre un parapet jos pe margini și în față. */
function wallHeight(a: number): number {
  const back = -(Math.cos(a) + Math.sin(a)) / Math.SQRT2; // 1 în spate, -1 în față
  if (back <= 0) return CURB_H;
  return CURB_H + (WALL_H - CURB_H) * Math.pow(back, 0.55);
}

interface Channel { pts: Vec[]; width: number }
const CHANNELS: Channel[] = [20, 112, 203, 292].map((deg, k) => {
  const pts: Vec[] = [];
  for (let r = 92; r <= R - 6; r += 28) {
    const a = (deg * Math.PI) / 180 + Math.sin(r * 0.018 + k * 2) * 0.05;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return { pts, width: 17 };
});

/** Poziții ale gurilor de cuptor (unghiuri pe arcul din spate). */
const FURNACES = [3.5, 3.95, 4.4, 4.85, 5.3, 5.78].map(a => a - 0.0);
export const furnaceMouths: Vec[] = FURNACES.map(a => {
  const p = S(Math.cos(a) * (R + 10), Math.sin(a) * (R + 10));
  return { x: p.x, y: p.y - wallHeight(a) * 0.32 };
});

function ringPts(r: number, a0 = 0, a1 = TAU, n = 72): Vec[] {
  const pts: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(S(Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}
function poly(g: Phaser.GameObjects.Graphics, pts: Vec[]) {
  g.beginPath();
  pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
  g.closePath();
}

function strip(g: Phaser.GameObjects.Graphics, ch: Channel, w: number) {
  const left: Vec[] = [], right: Vec[] = [];
  ch.pts.forEach((p, i) => {
    const q = ch.pts[Math.min(i + 1, ch.pts.length - 1)], o = ch.pts[Math.max(i - 1, 0)];
    let dx = q.x - o.x, dy = q.y - o.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const grow = 1 + (i / ch.pts.length) * 0.5;
    left.push(S(p.x - dy * w * grow, p.y + dx * w * grow));
    right.push(S(p.x + dy * w * grow, p.y - dx * w * grow));
  });
  poly(g, [...left, ...right.reverse()]);
}

export function drawStatic(g: Phaser.GameObjects.Graphics) {
  // ---- Exteriorul: întuneric cu un inel de dale prăbușite.
  g.fillStyle(PAL.soot, 1);
  poly(g, ringPts(R + 60));
  g.fillPath();

  // ---- Fața exterioară a parapetului din față (grosimea zidului, vizibilă sub marginea podelei).
  for (let i = 0; i < 72; i++) {
    const a0 = (i / 72) * TAU, a1 = ((i + 1) / 72) * TAU, am = (a0 + a1) / 2;
    if (Math.cos(am) + Math.sin(am) < 0) continue; // spatele se desenează ca zid
    const p0 = S(Math.cos(a0) * (R + 12), Math.sin(a0) * (R + 12)), p1 = S(Math.cos(a1) * (R + 12), Math.sin(a1) * (R + 12));
    g.fillStyle(i % 2 ? 0x1a1411 : 0x211a16, 1);
    g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.lineTo(p1.x, p1.y + 26); g.lineTo(p0.x, p0.y + 26); g.closePath(); g.fillPath();
  }

  // ---- Podea.
  g.fillStyle(PAL.floor, 1);
  poly(g, ringPts(R));
  g.fillPath();
  const T = 60;
  for (let ix = -9; ix < 9; ix++) {
    for (let iy = -9; iy < 9; iy++) {
      const x0 = ix * T, y0 = iy * T;
      const corners = [[x0, y0], [x0 + T, y0], [x0 + T, y0 + T], [x0, y0 + T]];
      if (corners.some(([x, y]) => Math.hypot(x, y) > R - 4)) continue;
      const h = hash(ix, iy);
      const col = h < 0.35 ? PAL.floorAlt : PAL.floor;
      g.fillStyle(col, 1);
      const [a, b, c, d] = corners.map(([x, y]) => S(x + 1.5, y + 1.5));
      const [a2, b2, c2, d2] = corners.map(([x, y], k) => S(x + (k === 0 || k === 3 ? 1.5 : -1.5), y + (k < 2 ? 1.5 : -1.5)));
      void a; void b; void c; void d;
      g.beginPath(); g.moveTo(a2.x, a2.y); g.lineTo(b2.x, b2.y); g.lineTo(c2.x, c2.y); g.lineTo(d2.x, d2.y); g.closePath(); g.fillPath();
      if (h > 0.82) { // pată arsă
        const p = S(x0 + T * 0.5, y0 + T * 0.5);
        g.fillStyle(0x000000, 0.22); g.fillEllipse(p.x, p.y, 70 * h, 32 * h);
      }
    }
  }
  // Rosturile dalelor.
  g.lineStyle(1.5, PAL.floorLine, 0.8);
  for (let x = -R; x <= R; x += T) {
    const h = Math.sqrt(Math.max(0, R * R - x * x));
    const a = S(x, -h), b = S(x, h); g.lineBetween(a.x, a.y, b.x, b.y);
    const c = S(-h, x), d = S(h, x); g.lineBetween(c.x, c.y, d.x, d.y);
  }

  // ---- Canale de metal topit (mate, sub nivelul pericolului: nu sunt periculoase).
  for (const ch of CHANNELS) {
    g.fillStyle(0x0c0908, 1); strip(g, ch, ch.width + 7); g.fillPath();
    g.fillStyle(0x6e2f10, 1); strip(g, ch, ch.width); g.fillPath();
    g.fillStyle(PAL.lava, 0.85); strip(g, ch, ch.width * 0.7); g.fillPath();
    g.fillStyle(PAL.lavaCore, 0.55); strip(g, ch, ch.width * 0.32); g.fillPath();
  }
  // Bazinul de turnare de lângă clopot: inel cu strălucire caldă.
  for (let k = 0; k < 6; k++) {
    g.fillStyle(PAL.lava, 0.05 + k * 0.012);
    poly(g, ringPts(CFG.arena.bellRadius + 150 - k * 22, 0, TAU, 48)); g.fillPath();
  }
  g.lineStyle(10, 0x0c0908, 1); poly(g, ringPts(CFG.arena.bellRadius + 34)); g.strokePath();
  g.lineStyle(5, 0x6e2f10, 1); poly(g, ringPts(CFG.arena.bellRadius + 34)); g.strokePath();
  g.lineStyle(2, PAL.lavaCore, 0.5); poly(g, ringPts(CFG.arena.bellRadius + 34)); g.strokePath();

  // ---- Zidul din spate (fața interioară).
  const SEG = 48;
  for (let i = 0; i < SEG; i++) {
    const a0 = Math.PI * 0.75 + (i / SEG) * Math.PI, a1 = Math.PI * 0.75 + ((i + 1) / SEG) * Math.PI;
    const h0 = wallHeight(a0), h1 = wallHeight(a1);
    const r = R + 12;
    const b0 = S(Math.cos(a0) * r, Math.sin(a0) * r), b1 = S(Math.cos(a1) * r, Math.sin(a1) * r);
    const shade = 0.5 + 0.5 * Math.sin(((i + 0.5) / SEG) * Math.PI); // mai luminos spre mijloc
    const col = Phaser.Display.Color.Interpolate.ColorWithColor(
      Phaser.Display.Color.ValueToColor(PAL.wall), Phaser.Display.Color.ValueToColor(PAL.wallLight), 100, shade * 100);
    const c = Phaser.Display.Color.GetColor(col.r, col.g, col.b);
    g.fillStyle(c, 1);
    g.beginPath(); g.moveTo(b0.x, b0.y); g.lineTo(b1.x, b1.y); g.lineTo(b1.x, b1.y - h1); g.lineTo(b0.x, b0.y - h0); g.closePath(); g.fillPath();
    // Rânduri de cărămidă.
    g.lineStyle(1, PAL.brick, 0.85);
    const courses = 7;
    for (let k = 1; k < courses; k++) {
      const f = k / courses;
      g.lineBetween(b0.x, b0.y - h0 * f, b1.x, b1.y - h1 * f);
      const off = (k % 2) * 0.5;
      const t = (i + off) % 1;
      void t;
      if ((i + k) % 2 === 0) { const f2 = (k + 1) / courses; g.lineBetween(b0.x, b0.y - h0 * f, b0.x, b0.y - h0 * f2); }
    }
    // Cornișă înnegrită.
    g.lineStyle(4, PAL.soot, 1); g.lineBetween(b0.x, b0.y - h0, b1.x, b1.y - h1);
    g.lineStyle(1.5, PAL.bronzeDark, 0.7); g.lineBetween(b0.x, b0.y - h0 - 3, b1.x, b1.y - h1 - 3);
  }
  // Contraforți (stâlpi) la fiecare 8 segmente.
  for (let i = 0; i <= SEG; i += 8) {
    const a = Math.PI * 0.75 + (i / SEG) * Math.PI;
    const h = wallHeight(a) + 14, r = R + 14;
    const p = S(Math.cos(a) * r, Math.sin(a) * r);
    g.fillStyle(0x0e0a08, 1); g.fillRect(p.x - 9, p.y - h, 18, h);
    g.fillStyle(0x2c231d, 1); g.fillRect(p.x - 9, p.y - h, 4, h);
    g.fillStyle(0x0e0a08, 1); g.fillRect(p.x - 13, p.y - h - 6, 26, 8);
    // Inele de bronz pe stâlp.
    g.fillStyle(PAL.bronzeDark, 1); g.fillRect(p.x - 10, p.y - h * 0.4, 20, 4); g.fillRect(p.x - 10, p.y - h * 0.75, 20, 4);
  }
  // Guri de cuptor cu pâlpâire (strălucirea animată e în drawAnim).
  FURNACES.forEach(a => {
    const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), h = wallHeight(a);
    const w = 26, ht = h * 0.55;
    g.fillStyle(0x050302, 1);
    g.beginPath(); g.moveTo(p.x - w, p.y - 4); g.lineTo(p.x - w, p.y - ht * 0.7); g.arc(p.x, p.y - ht * 0.7, w, Math.PI, 0, false); g.lineTo(p.x + w, p.y - 4); g.closePath(); g.fillPath();
    g.fillStyle(0x7a2e0c, 1);
    g.beginPath(); g.moveTo(p.x - w + 6, p.y - 4); g.lineTo(p.x - w + 6, p.y - ht * 0.7); g.arc(p.x, p.y - ht * 0.7, w - 6, Math.PI, 0, false); g.lineTo(p.x + w - 6, p.y - 4); g.closePath(); g.fillPath();
    g.lineStyle(3, 0x24190f, 1); g.strokeRect(p.x - w - 3, p.y - 3, w * 2 + 6, 5);
  });
  // Lanțuri groase atârnate între contraforți.
  for (let i = 0; i < SEG; i += 8) {
    const a0 = Math.PI * 0.75 + (i / SEG) * Math.PI + 0.02, a1 = Math.PI * 0.75 + ((i + 8) / SEG) * Math.PI - 0.02;
    const r = R + 12;
    const p0 = S(Math.cos(a0) * r, Math.sin(a0) * r), p1 = S(Math.cos(a1) * r, Math.sin(a1) * r);
    const y0 = p0.y - wallHeight(a0) + 10, y1 = p1.y - wallHeight(a1) + 10;
    swag(g, p0.x, y0, p1.x, y1, 40);
  }
  // Lanțuri verticale care ies din întuneric, lângă margini.
  [3.25, 4.1, 5.0, 5.9].forEach((a, k) => {
    const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), top = p.y - wallHeight(a) + 6;
    for (let y = top; y < top + 50 + k * 14; y += 9) {
      g.fillStyle(PAL.chainDeco, 1); g.fillEllipse(p.x + 22, y, 7, 11);
      g.fillStyle(0x120e0c, 1); g.fillEllipse(p.x + 22, y, 3, 6);
    }
  });

  // ---- Parapetul din față și de pe laturi: jos, ca să nu acopere nimic.
  g.lineStyle(7, 0x15100d, 1); poly(g, ringPts(R + 6, 0.02, Math.PI * 0.74 - 0.02, 40)); g.strokePath();
  g.lineStyle(7, 0x15100d, 1); poly(g, ringPts(R + 6, Math.PI * 1.76, TAU - 0.02, 40)); g.strokePath();
  g.lineStyle(2, 0x3a2e26, 0.9); poly(g, ringPts(R + 3, 0.02, Math.PI * 0.74 - 0.02, 40)); g.strokePath();
  // Marginea interioară a podelei: bordură întunecată.
  g.lineStyle(6, 0x0e0a08, 0.9); poly(g, ringPts(R - 2)); g.strokePath();
}

function swag(g: Phaser.GameObjects.Graphics, x0: number, y0: number, x1: number, y1: number, sag: number) {
  const n = 22;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * sag;
    g.fillStyle(PAL.chainDeco, 1);
    if (i % 2) g.fillEllipse(x, y, 11, 6); else g.fillEllipse(x, y, 6, 10);
    g.fillStyle(0x120e0c, 1);
    if (i % 2) g.fillEllipse(x, y, 6, 2); else g.fillEllipse(x, y, 2, 5);
  }
}

/** Strălucire animată (strat aditiv): guri de cuptor și scântei care aleargă pe canalele de metal topit. */
export function drawAnim(g: Phaser.GameObjects.Graphics, time: number) {
  furnaceMouths.forEach((p, i) => {
    const f = 0.75 + 0.25 * Math.sin(time * 5 + i * 1.7) + 0.1 * Math.sin(time * 13 + i);
    g.fillStyle(0xff7a1a, 0.10 * f); g.fillEllipse(p.x, p.y + 10, 150, 90);
    g.fillStyle(0xffa23a, 0.14 * f); g.fillEllipse(p.x, p.y + 6, 62, 70);
    g.fillStyle(0xffd27a, 0.18 * f); g.fillEllipse(p.x, p.y + 12, 26, 34);
  });
  for (const ch of CHANNELS) {
    const n = ch.pts.length;
    for (let k = 0; k < 3; k++) {
      const t = ((((time * 0.09 + k / 3 + ch.pts[0].x * 0.001) % 1) + 1) % 1);
      const f = t * (n - 1), i = Math.floor(f), fr = f - i;
      const a = ch.pts[i], b = ch.pts[Math.min(i + 1, n - 1)];
      const s = S(a.x + (b.x - a.x) * fr, a.y + (b.y - a.y) * fr);
      g.fillStyle(0xffd27a, 0.35); g.fillEllipse(s.x, s.y, 22, 10);
    }
  }
  const pulse = 0.85 + 0.15 * Math.sin(time * 2.2);
  g.fillStyle(0xff7a1a, 0.06 * pulse); g.fillEllipse(0, 0, 360, 180);
}
