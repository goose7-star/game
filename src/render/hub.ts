// Piața Clopotului (Iris): clădiri cu volum (2.5D izometric), NPC-uri animate, indicații deasupra lor, selecția cu clicul.
// Desenul e sortat pe adâncime împreună cu eroii (push din Renderer); o clădire devine semitransparentă doar când
// acoperă un erou aflat în spatele ei. Textele (nume de locuri, indicații) sunt obiecte Phaser Text.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { HUB, type HubNpc, type NpcId } from '../sim/hub';
import type { Obstacle } from '../sim/geom';
import type { Vec } from '../sim/types';
import { PAL } from './palette';
import { drawAltar } from './props';

type G = Phaser.GameObjects.Graphics;
const TAU = Math.PI * 2;
const P3 = (x: number, y: number, z = 0): Vec => { const s = toScreen(x, y); return { x: s.x, y: s.y - z }; };
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function quad(g: G, pts: Vec[], col: number, a: number) {
  g.fillStyle(col, a); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fillPath();
}
function line(g: G, a: Vec, b: Vec, w: number, col: number, al: number) { g.lineStyle(w, col, al); g.lineBetween(a.x, a.y, b.x, b.y); }

interface Mat { top: number; left: number; right: number; line: number }
const STONE: Mat = { top: 0x5a4c40, left: 0x4a3d33, right: 0x2e241d, line: 0x120d0a };
const DARKSTONE: Mat = { top: 0x4a4038, left: 0x3a312a, right: 0x241c17, line: 0x0e0a08 };
const IRON: Mat = { top: 0x6a6f78, left: 0x4a4f58, right: 0x2a2e36, line: 0x0a0b0e };
const WOOD: Mat = { top: 0x7a5a3a, left: 0x5e4329, right: 0x3a2917, line: 0x120c06 };

function box(g: G, cx: number, cy: number, hx: number, hy: number, z0: number, z1: number, m: Mat, a: number) {
  const q = P3;
  quad(g, [q(cx - hx, cy + hy, z0), q(cx + hx, cy + hy, z0), q(cx + hx, cy + hy, z1), q(cx - hx, cy + hy, z1)], m.left, a);
  quad(g, [q(cx + hx, cy + hy, z0), q(cx + hx, cy - hy, z0), q(cx + hx, cy - hy, z1), q(cx + hx, cy + hy, z1)], m.right, a);
  quad(g, [q(cx - hx, cy - hy, z1), q(cx + hx, cy - hy, z1), q(cx + hx, cy + hy, z1), q(cx - hx, cy + hy, z1)], m.top, a);
  g.lineStyle(1.5, m.line, a);
  const e = [[q(cx - hx, cy + hy, z0), q(cx - hx, cy + hy, z1)], [q(cx + hx, cy + hy, z0), q(cx + hx, cy + hy, z1)], [q(cx + hx, cy - hy, z0), q(cx + hx, cy - hy, z1)],
    [q(cx - hx, cy - hy, z1), q(cx + hx, cy - hy, z1)], [q(cx + hx, cy - hy, z1), q(cx + hx, cy + hy, z1)], [q(cx + hx, cy + hy, z1), q(cx - hx, cy + hy, z1)], [q(cx - hx, cy + hy, z1), q(cx - hx, cy - hy, z1)]];
  for (const [p, r] of e) g.lineBetween(p.x, p.y, r.x, r.y);
}
/** Punct pe fața x (dreapta-jos) sau y (stânga-jos) a unei cutii; u ∈ [-1,1] merge de la stânga la dreapta pe ecran. */
function fp(face: 'x' | 'y', cx: number, cy: number, hx: number, hy: number, u: number, z: number): Vec {
  return face === 'x' ? P3(cx + hx, cy - u * hy, z) : P3(cx + u * hx, cy + hy, z);
}
function faceRect(g: G, face: 'x' | 'y', cx: number, cy: number, hx: number, hy: number, u0: number, u1: number, z0: number, z1: number, col: number, a: number) {
  quad(g, [fp(face, cx, cy, hx, hy, u0, z0), fp(face, cx, cy, hx, hy, u1, z0), fp(face, cx, cy, hx, hy, u1, z1), fp(face, cx, cy, hx, hy, u0, z1)], col, a);
}
function courses(g: G, face: 'x' | 'y', cx: number, cy: number, hx: number, hy: number, z0: number, z1: number, n: number, col: number, a: number) {
  g.lineStyle(1, col, 0.8 * a);
  for (let k = 1; k < n; k++) {
    const z = z0 + ((z1 - z0) * k) / n, p = fp(face, cx, cy, hx, hy, -1, z), q = fp(face, cx, cy, hx, hy, 1, z);
    g.lineBetween(p.x, p.y, q.x, q.y);
    for (let u = -1 + ((k % 2) * 0.25); u < 1; u += 0.5) { const s = fp(face, cx, cy, hx, hy, u, z), t = fp(face, cx, cy, hx, hy, u, z + (z1 - z0) / n); g.lineBetween(s.x, s.y, t.x, t.y); }
  }
}
function hull(pts: Vec[]): Vec[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y), cr = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vec[] = [], up: Vec[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}
function inHull(h: Vec[], p: Vec): boolean {
  for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0) return false; }
  return true;
}

// ----------------------------------------------------------------------------------------------- clădiri
interface HouseSpec { cx: number; cy: number; hx: number; hy: number; h: number; rh: number; door: 'x' | 'y'; roofLit: number; roofDark: number; kind: 'forge' | 'runes' }

function houseHull(s: HouseSpec): Vec[] {
  const o = 14, pts: Vec[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) { pts.push(P3(s.cx + sx * s.hx, s.cy + sy * s.hy, 0), P3(s.cx + sx * (s.hx + o), s.cy + sy * (s.hy + o), s.h)); }
  pts.push(P3(s.cx, s.cy - s.hy - o, s.h + s.rh), P3(s.cx, s.cy + s.hy + o, s.h + s.rh));
  if (s.kind === 'forge') pts.push(P3(s.cx - 30, s.cy - 20, s.h + s.rh + 70));
  return hull(pts);
}

function drawHouse(g: G, gl: G, s: HouseSpec, time: number, a: number) {
  const { cx, cy, hx, hy, h, rh } = s, ov = 14;
  // Umbra la sol.
  g.fillStyle(0x000000, 0.34 * a);
  g.beginPath(); [P3(cx - hx, cy + hy, 0), P3(cx + hx, cy + hy, 0), P3(cx + hx + 46, cy + hy - 10, 0), P3(cx + hx + 46, cy - hy - 14, 0), P3(cx + hx, cy - hy, 0)].forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fillPath();
  // Zidurile.
  const wall: Mat = s.kind === 'forge' ? { top: 0x4a4038, left: 0x4e3f34, right: 0x2b2019, line: 0x0e0a08 } : { top: 0x4a4650, left: 0x48444e, right: 0x2a2730, line: 0x0e0b10 };
  box(g, cx, cy, hx, hy, 0, h, wall, a);
  courses(g, 'y', cx, cy, hx, hy, 0, h, 7, wall.line, a); courses(g, 'x', cx, cy, hx, hy, 0, h, 7, wall.line, a);
  // Soclu și colțare de bronz.
  faceRect(g, 'y', cx, cy, hx, hy, -1, 1, 0, 14, 0x1c1511, a); faceRect(g, 'x', cx, cy, hx, hy, -1, 1, 0, 14, 0x14100c, a);
  // Ferestre cu lumină caldă și ușa.
  const glow = (face: 'x' | 'y', u0: number, u1: number, z0: number, z1: number, col: number, k = 1) => {
    faceRect(g, face, cx, cy, hx, hy, u0 - 0.06, u1 + 0.06, z0 - 4, z1 + 4, 0x0a0706, a);
    faceRect(g, face, cx, cy, hx, hy, u0, u1, z0, z1, col, a);
    faceRect(g, face, cx, cy, hx, hy, u0 + (u1 - u0) * 0.15, u1 - (u1 - u0) * 0.15, z0 + (z1 - z0) * 0.2, z1 - (z1 - z0) * 0.15, 0xffe6a8, a * 0.75);
    const m = fp(face, cx, cy, hx, hy, (u0 + u1) / 2, (z0 + z1) / 2);
    line(g, fp(face, cx, cy, hx, hy, (u0 + u1) / 2, z0), fp(face, cx, cy, hx, hy, (u0 + u1) / 2, z1), 3, 0x0a0706, a);
    line(g, fp(face, cx, cy, hx, hy, u0, (z0 + z1) / 2), fp(face, cx, cy, hx, hy, u1, (z0 + z1) / 2), 3, 0x0a0706, a);
    const f = (0.8 + 0.2 * Math.sin(time * 5 + u0 * 9 + cx)) * k;
    gl.fillStyle(0xff9a3a, 0.16 * f * a); gl.fillEllipse(m.x, m.y + 6, 120, 70);
    gl.fillStyle(0xffc060, 0.2 * f * a); gl.fillEllipse(m.x, m.y + 2, 44, 36);
  };
  const dface = s.door, oface: 'x' | 'y' = dface === 'x' ? 'y' : 'x';
  glow(oface, -0.55, -0.2, 40, 78, 0xd8801f); glow(oface, 0.2, 0.55, 40, 78, 0xd8801f);
  if (s.kind === 'forge') glow('y', -0.5, -0.15, 42, 80, 0xd8801f); // (a doua față vizibilă)
  // Ușa.
  faceRect(g, dface, cx, cy, hx, hy, -0.3, 0.3, 0, 74, 0x0a0706, a);
  faceRect(g, dface, cx, cy, hx, hy, -0.25, 0.25, 0, 68, s.kind === 'forge' ? 0xa5521a : 0x5a4a78, a);
  faceRect(g, dface, cx, cy, hx, hy, -0.18, 0.18, 0, 58, s.kind === 'forge' ? 0xffb050 : 0xcfc0ff, a * 0.85);
  { const m = fp(dface, cx, cy, hx, hy, 0, 30); const f = 0.8 + 0.2 * Math.sin(time * 6 + cx); gl.fillStyle(s.kind === 'forge' ? 0xff8a1a : 0xb9a0ff, 0.22 * f * a); gl.fillEllipse(m.x, m.y + 16, 150, 80); }
  // Acoperiș în două ape (creasta pe axa y), streașină, țigle.
  const E1 = P3(cx + hx + ov, cy - hy - ov, h), E2 = P3(cx + hx + ov, cy + hy + ov, h), R2 = P3(cx, cy + hy + ov, h + rh), R1 = P3(cx, cy - hy - ov, h + rh);
  quad(g, [P3(cx - hx, cy + hy, h), P3(cx + hx, cy + hy, h), P3(cx, cy + hy, h + rh)], wall.left, a); // frontonul
  g.lineStyle(1, wall.line, a); { const q = [P3(cx - hx, cy + hy, h), P3(cx, cy + hy, h + rh), P3(cx + hx, cy + hy, h)]; g.lineBetween(q[0].x, q[0].y, q[1].x, q[1].y); g.lineBetween(q[1].x, q[1].y, q[2].x, q[2].y); }
  // Planul din stânga (-x) văzut ca o fâșie întunecată sub creastă.
  quad(g, [P3(cx - hx - ov, cy + hy + ov, h), P3(cx, cy + hy + ov, h + rh), P3(cx, cy + hy + ov, h + rh - 5), P3(cx - hx - ov, cy + hy + ov, h - 5)], s.roofDark, a);
  quad(g, [E1, E2, R2, R1], s.roofLit, a);
  g.lineStyle(1.2, s.roofDark, 0.9 * a);
  for (let k = 1; k < 8; k++) { const f = k / 8; const p = P3(cx + hx * (1 + ov / hx) * (1 - f), cy - hy - ov, h + rh * f), q = P3(cx + hx * (1 + ov / hx) * (1 - f), cy + hy + ov, h + rh * f); g.lineBetween(p.x, p.y, q.x, q.y); }
  g.lineStyle(3, 0x0a0706, a); g.lineBetween(R1.x, R1.y, R2.x, R2.y); g.lineBetween(E2.x, E2.y, R2.x, R2.y); g.lineBetween(E1.x, E1.y, E2.x, E2.y);
  g.lineStyle(1.5, s.roofLit === 0x7a3a22 ? 0xd88a5a : 0x9ad8c4, 0.6 * a); g.lineBetween(R1.x, R1.y - 2, R2.x, R2.y - 2);
  if (s.kind === 'forge') {
    // Horn de cărămidă cu fum.
    box(g, cx - 28, cy - 20, 14, 14, h + 4, h + rh + 62, STONE, a);
    const t = P3(cx - 28, cy - 20, h + rh + 62); g.fillStyle(0x0a0706, a); g.fillEllipse(t.x, t.y, 30, 14);
    gl.fillStyle(0xff6a1a, 0.18 * a); gl.fillEllipse(t.x, t.y - 4, 40, 20);
    for (let i = 0; i < 6; i++) {
      const k = (time * 0.22 + i / 6) % 1, sx = t.x + Math.sin(time * 0.8 + i) * 8 + k * 26, sy = t.y - k * 120;
      gl.fillStyle(0x6a6460, 0.2 * (1 - k) * a); gl.fillEllipse(sx, sy, 20 + k * 40, 12 + k * 22);
    }
  } else {
    // Rună mare pe fronton, cu pulsație.
    const m = P3(cx, cy + hy, h + rh * 0.42), f = 0.7 + 0.3 * Math.sin(time * 2.2);
    g.lineStyle(3, 0x0a0706, a); g.strokeCircle(m.x, m.y, 14); g.lineStyle(2, 0xcfc0ff, 0.9 * f * a); g.strokeCircle(m.x, m.y, 12);
    g.lineStyle(2, 0xcfc0ff, f * a); g.lineBetween(m.x - 4, m.y - 8, m.x + 4, m.y); g.lineBetween(m.x + 4, m.y, m.x - 4, m.y + 8);
    gl.fillStyle(0xb9a0ff, 0.25 * f * a); gl.fillCircle(m.x, m.y, 26);
  }
  // Consolă cu lanternă lângă ușă.
  const lamp = dface === 'x' ? P3(cx + hx + 4, cy - hy * 0.42, 84) : P3(cx + hx * 0.42 + 0, cy + hy + 4, 84);
  g.fillStyle(0x0a0706, a); g.fillRect(lamp.x - 4, lamp.y - 6, 8, 14); g.fillStyle(PAL.bronze, a); g.fillRect(lamp.x - 3, lamp.y - 4, 6, 10);
  const fl = 0.8 + 0.2 * Math.sin(time * 9 + cx); gl.fillStyle(0xffb04a, 0.4 * fl * a); gl.fillCircle(lamp.x, lamp.y, 9); gl.fillStyle(0xff9a2a, 0.1 * fl * a); gl.fillEllipse(lamp.x, lamp.y + 10, 130, 90);
}

// ------------------------------------------------------------------------------------------------ elemente
function drawHearth(g: G, gl: G, x: number, y: number, time: number, a: number) {
  const hx = 46, hy = 44, h = 70;
  g.fillStyle(0x000000, 0.35 * a); const sh = P3(x, y, 0); g.fillEllipse(sh.x + 12, sh.y + 2, 190, 80);
  box(g, x, y, hx, hy, 0, h, DARKSTONE, a);
  courses(g, 'x', x, y, hx, hy, 0, h, 6, 0x0e0a08, a); courses(g, 'y', x, y, hx, hy, 0, h, 6, 0x0e0a08, a);
  // Gura: arc, interior incandescent (fața x, spre fierar).
  faceRect(g, 'x', x, y, hx, hy, -0.55, 0.55, 8, 50, 0x050302, a);
  const f = 0.8 + 0.2 * Math.sin(time * 8) + 0.1 * Math.sin(time * 21);
  faceRect(g, 'x', x, y, hx, hy, -0.45, 0.45, 8, 44, 0x9a3a10, a);
  faceRect(g, 'x', x, y, hx, hy, -0.34, 0.34, 8, 36, 0xff8a1a, a * f);
  faceRect(g, 'x', x, y, hx, hy, -0.2, 0.2, 8, 26, 0xfff0a0, a * f);
  for (let i = 0; i < 5; i++) { // flăcări
    const u = -0.36 + i * 0.18, p = fp('x', x, y, hx, hy, u, 10), fl = 0.5 + 0.5 * Math.sin(time * 13 + i * 2.1), hgt = 14 + 16 * fl;
    g.fillStyle(0xff7a1a, 0.95 * a); g.fillTriangle(p.x - 8, p.y, p.x + 8, p.y, p.x + Math.sin(time * 9 + i) * 3, p.y - hgt);
    g.fillStyle(0xfff0a0, 0.95 * a); g.fillTriangle(p.x - 4, p.y, p.x + 4, p.y, p.x, p.y - hgt * 0.6);
  }
  const m = P3(x + hx, y, 26);
  gl.fillStyle(0xff6a1a, 0.26 * f * a); gl.fillEllipse(m.x, m.y + 6, 230, 150);
  gl.fillStyle(0xffa23a, 0.2 * f * a); gl.fillEllipse(m.x, m.y + 18, 90, 50);
  // Coș, benzi de bronz.
  faceRect(g, 'x', x, y, hx, hy, -1, 1, h * 0.8, h * 0.8 + 5, PAL.bronzeDark, a);
  box(g, x, y, 16, 16, h, h + 52, DARKSTONE, a);
  const t = P3(x, y, h + 52); g.fillStyle(0x0a0706, a); g.fillEllipse(t.x, t.y, 36, 17);
  gl.fillStyle(0xff7a1a, 0.15 * a); gl.fillEllipse(t.x, t.y - 6, 44, 22);
  // Foale: două plăci de piele lângă horn.
  const b = P3(x - 6, y + hy + 12, 20); g.fillStyle(0x0a0706, a); g.fillRect(b.x - 18, b.y - 10, 36, 20); g.fillStyle(0x6a4a2a, a); g.fillRect(b.x - 16, b.y - 8, 32, 16); g.fillStyle(0x3a2a18, a); g.fillTriangle(b.x - 16, b.y - 8, b.x + 16, b.y - 8, b.x + 24, b.y - 18);
}

function drawAnvil(g: G, gl: G, x: number, y: number, strike: number, a: number) {
  const s = P3(x, y, 0);
  g.fillStyle(0x000000, 0.4 * a); g.fillEllipse(s.x, s.y + 2, 60, 24);
  box(g, x, y, 10, 10, 0, 24, WOOD, a); // butuc
  box(g, x, y, 14, 8, 24, 34, IRON, a); // corp
  const t = P3(x, y, 34); g.fillStyle(0x8a909a, a); g.fillEllipse(t.x, t.y, 38, 14); // față
  g.fillStyle(0x2a2e36, a); g.fillTriangle(t.x + 16, t.y - 2, t.x + 34, t.y + 2, t.x + 16, t.y + 6); // cornul
  if (strike > 0) { // scântei la lovitură
    gl.fillStyle(0xffd27a, 0.7 * strike * a); gl.fillEllipse(t.x, t.y - 4, 70, 36);
    gl.fillStyle(0xffffff, 0.7 * strike * a); gl.fillCircle(t.x, t.y - 3, 8);
    for (let i = 0; i < 9; i++) { const an = i * 0.7 + 0.3, r = (1 - strike) * 50 + 6; gl.lineStyle(2.4, i % 2 ? 0xffb04a : 0xffffff, strike * a); gl.lineBetween(t.x + Math.cos(an) * r * 0.5, t.y - 4 + Math.sin(an) * r * 0.3 - (1 - strike) * 10, t.x + Math.cos(an) * r, t.y - 4 + Math.sin(an) * r * 0.5 - (1 - strike) * 22); }
  }
}

function drawRack(g: G, x: number, y: number, a: number) {
  const s = P3(x, y, 0);
  g.fillStyle(0x000000, 0.35 * a); g.fillEllipse(s.x + 6, s.y + 2, 110, 36);
  box(g, x, y, 34, 8, 0, 6, WOOD, a);
  for (const px of [-30, 30]) box(g, x + px, y, 4, 4, 0, 74, WOOD, a);
  box(g, x, y, 34, 3, 56, 62, WOOD, a);
  // Sulițe sprijinite, cu vârfuri argintii; două topoare.
  for (let i = 0; i < 6; i++) {
    const u = -26 + i * 10.4, b = P3(x + u, y + 6, 4), tp = P3(x + u + 4, y + 6, 100 - (i % 3) * 8);
    g.lineStyle(4, 0x0a0706, a); g.lineBetween(b.x, b.y, tp.x, tp.y); g.lineStyle(2, 0x9a7a52, a); g.lineBetween(b.x, b.y, tp.x, tp.y);
    g.fillStyle(0x0a0706, a); g.fillTriangle(tp.x - 5, tp.y + 2, tp.x + 5, tp.y + 2, tp.x, tp.y - 14);
    g.fillStyle(i === 2 ? PAL.spear : 0xc8d0d8, a); g.fillTriangle(tp.x - 3.5, tp.y + 1, tp.x + 3.5, tp.y + 1, tp.x, tp.y - 11);
  }
}

function drawTable(gl: G, g: G, x: number, y: number, time: number, a: number) {
  const s = P3(x, y, 0);
  g.fillStyle(0x000000, 0.35 * a); g.fillEllipse(s.x + 8, s.y + 2, 150, 54);
  box(g, x, y, 42, 28, 0, 30, { top: 0x6a6070, left: 0x48444e, right: 0x2a2730, line: 0x0e0b10 }, a);
  box(g, x, y, 48, 34, 30, 38, { top: 0x7a7080, left: 0x58525e, right: 0x38343e, line: 0x0e0b10 }, a);
  // Rune gravate pe blat, pulsând.
  const f = 0.6 + 0.4 * Math.sin(time * 2.4);
  for (let i = 0; i < 6; i++) {
    const rx = x - 30 + i * 12, ry = y + Math.sin(i * 2) * 10, p = P3(rx, ry, 38), q = P3(rx + 5, ry + 4, 38);
    g.lineStyle(2, 0x0e0b10, a); g.lineBetween(p.x, p.y, q.x, q.y);
    g.lineStyle(1.8, 0xcfc0ff, (0.4 + 0.5 * f * (0.5 + 0.5 * Math.sin(time * 3 + i))) * a); g.lineBetween(p.x - 2, p.y - 3, q.x + 2, q.y + 1);
    gl.fillStyle(0xb9a0ff, 0.12 * f * a); gl.fillEllipse(p.x, p.y, 30, 14);
  }
  // Cuțit de gravat + lumânări + rună plutitoare.
  const c1 = P3(x + 36, y - 14, 38), c2 = P3(x - 38, y + 12, 38);
  for (const c of [c1, c2]) { g.fillStyle(0xe8dcc0, a); g.fillRect(c.x - 2, c.y - 12, 4, 12); const fl = 0.7 + 0.3 * Math.sin(time * 11 + c.x); g.fillStyle(0xffd27a, a); g.fillTriangle(c.x - 3, c.y - 12, c.x + 3, c.y - 12, c.x, c.y - 21 * fl); gl.fillStyle(0xffb04a, 0.3 * a); gl.fillCircle(c.x, c.y - 14, 12); }
  const fy = P3(x, y, 78 + Math.sin(time * 2) * 4);
  gl.fillStyle(0xb9a0ff, 0.3 * f * a); gl.fillCircle(fy.x, fy.y, 24);
  g.fillStyle(0x0e0b10, a); g.fillTriangle(fy.x, fy.y - 14, fy.x - 9, fy.y, fy.x, fy.y + 14); g.fillTriangle(fy.x, fy.y - 14, fy.x + 9, fy.y, fy.x, fy.y + 14);
  g.fillStyle(0xcfc0ff, a); g.fillTriangle(fy.x, fy.y - 12, fy.x - 7, fy.y, fy.x, fy.y + 12); g.fillStyle(0xffffff, a); g.fillTriangle(fy.x, fy.y - 12, fy.x + 7, fy.y, fy.x, fy.y + 12);
}

/** Fragmentul de clopot crăpat din mijlocul pieței: corp de bronz cu marginea ruptă, interior întunecat, crăpătură incandescentă. */
export function drawBellShard(g: G, time: number, swing: number, R: number) {
  const sw = Math.sin(time * 9) * 3 * swing, H = R * 1.55;
  g.fillStyle(0x000000, 0.45); g.fillEllipse(0, 0, R * 2.8, R * 1.4);
  g.fillStyle(0x15100d, 1); g.fillEllipse(0, 2, R * 2.4, R * 1.2);
  g.fillStyle(0x2a2018, 1); g.fillEllipse(0, -1, R * 2.2, R * 1.1);
  const prof = (f: number) => R * (0.66 + 0.38 * Math.pow(1 - f, 2.2));
  const zig = [0.2, 0.7, 0.35, 1, 0.45, 0.85, 0.15, 0.6, 0.3];
  const outline = (e: number): Vec[] => {
    const pts: Vec[] = [];
    for (let i = 0; i <= 6; i++) { const f = (0.74 * i) / 6; pts.push({ x: -(prof(f) - e) + sw * f, y: -H * f }); }
    const fl = 0.74, xl = prof(fl) - e;
    zig.forEach((z, i) => pts.push({ x: -xl + (2 * xl * (i + 1)) / (zig.length + 1) + sw, y: -H * (fl + 0.2 * z) }));
    for (let i = 6; i >= 0; i--) { const f = (0.74 * i) / 6; pts.push({ x: prof(f) - e + sw * f, y: -H * f }); }
    return pts;
  };
  const shell = (c: number, e: number) => { g.fillStyle(c, 1); g.beginPath(); outline(e).forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.fillPath(); };
  shell(0x0a0706, -3); shell(0x6a4320, 0);
  g.fillStyle(PAL.bronze, 1); g.beginPath(); g.moveTo(-prof(0), -2); g.lineTo(-prof(0.74), -H * 0.74); g.lineTo(-prof(0.74) + R * 0.3, -H * 0.84); g.lineTo(-R * 0.36, -H * 0.5); g.lineTo(-R * 0.5, -2); g.closePath(); g.fillPath();
  g.fillStyle(0x3a2412, 0.7); g.beginPath(); g.moveTo(R * 0.5, -2); g.lineTo(R * 0.4, -H * 0.8); g.lineTo(prof(0.74), -H * 0.74); g.lineTo(prof(0), -2); g.closePath(); g.fillPath();
  g.lineStyle(5, 0x3a2412, 1); g.lineBetween(-R * 0.95, -H * 0.3, R * 0.95, -H * 0.3);
  g.lineStyle(2, PAL.bronzeHot, 0.5); g.lineBetween(-R * 0.95, -H * 0.3 - 3, R * 0.95, -H * 0.3 - 3);
  // Interiorul ruptei (întuneric) și crăpătura aprinsă.
  g.fillStyle(0x0a0706, 1); g.fillEllipse(0, -H * 0.9, R * 1.0, R * 0.3); g.fillStyle(0x24150a, 1); g.fillEllipse(0, -H * 0.9, R * 0.78, R * 0.2);
  const pulse = 0.8 + 0.2 * Math.sin(time * 3) + swing * 0.4;
  const crack = [[-4, -H * 0.9], [-12, -H * 0.7], [6, -H * 0.55], [-8, -H * 0.38], [7, -H * 0.2], [-2, -3]];
  g.lineStyle(8, PAL.bronzeHot, 0.2 * pulse); g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokePath();
  g.lineStyle(4, 0x1a0800, 1); g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokePath();
  g.lineStyle(2.2, 0xffd27a, Math.min(1, pulse)); g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokePath();
}

function drawGatePier(g: G, x: number, y: number, a: number) {
  const s = P3(x, y, 0);
  g.fillStyle(0x000000, 0.4 * a); g.fillEllipse(s.x + 8, s.y + 2, 120, 50);
  box(g, x, y, 28, 28, 0, 18, STONE, a);
  box(g, x, y, 22, 22, 18, 150, STONE, a);
  courses(g, 'x', x, y, 22, 22, 18, 150, 9, 0x120d0a, a); courses(g, 'y', x, y, 22, 22, 18, 150, 9, 0x120d0a, a);
  box(g, x, y, 27, 27, 150, 164, DARKSTONE, a);
  faceRect(g, 'x', x, y, 22, 22, -1, 1, 60, 66, PAL.bronzeDark, a); faceRect(g, 'y', x, y, 22, 22, -1, 1, 60, 66, PAL.bronze, a);
  faceRect(g, 'x', x, y, 22, 22, -1, 1, 112, 118, PAL.bronzeDark, a); faceRect(g, 'y', x, y, 22, 22, -1, 1, 112, 118, PAL.bronze, a);
}

/** Arcada porții (între cei doi stâlpi): buiandrug, pilon central, două deschideri luminate diferit. */
function drawGateArch(g: G, gl: G, x: number, y0: number, y1: number, time: number, a: number) {
  const ym = (y0 + y1) / 2, hy = (y1 - y0) / 2 + 22;
  // Fundalul deschiderilor (planul x): stânga = Turnătoria (jar), dreapta = Cripta (rece, verzui).
  const open = (u0: number, u1: number, cold: boolean) => {
    const A = P3(x + 4, ym - u0 * hy, 0), B = P3(x + 4, ym - u1 * hy, 0), C = P3(x + 4, ym - u1 * hy, 118), D = P3(x + 4, ym - u0 * hy, 118);
    quad(g, [A, B, C, D], 0x050302, a * 0.28);
    const f = 0.8 + 0.2 * Math.sin(time * 3 + (cold ? 2 : 0));
    const lo = cold ? 0x1d2a4a : 0x7a2e0c, hi = cold ? 0x6f86c8 : 0xff9a2a;
    for (let k = 0; k < 6; k++) { const z = 118 * (k / 6); const A2 = P3(x + 4, ym - u0 * hy, z), B2 = P3(x + 4, ym - u1 * hy, z), C2 = P3(x + 4, ym - u1 * hy, z + 118 / 6), D2 = P3(x + 4, ym - u0 * hy, z + 118 / 6); quad(g, [A2, B2, C2, D2], k < 3 ? lo : hi, (0.06 + 0.035 * (5 - k)) * a * f * (k < 3 ? 1 : 0.6)); }
    const m = P3(x + 20, ym - (u0 + u1) / 2 * hy, 40);
    gl.fillStyle(cold ? 0x7a9cff : 0xff8a1a, 0.18 * f * a); gl.fillEllipse(m.x, m.y, 150, 100);
    gl.fillStyle(cold ? PAL.candle : 0xffd27a, 0.1 * f * a); gl.fillEllipse(m.x, m.y + 16, 70, 40);
    // Arc de piatră pe deschidere.
    const lt = P3(x + 6, ym - u0 * hy, 118), rt = P3(x + 6, ym - u1 * hy, 118), mid = P3(x + 6, ym - (u0 + u1) / 2 * hy, 142);
    g.lineStyle(6, 0x0a0706, a); g.beginPath(); g.moveTo(lt.x, lt.y); g.lineTo(mid.x, mid.y); g.lineTo(rt.x, rt.y); g.strokePath();
    g.lineStyle(3, 0x6a584a, a); g.beginPath(); g.moveTo(lt.x, lt.y); g.lineTo(mid.x, mid.y); g.lineTo(rt.x, rt.y); g.strokePath();
  };
  open(-0.92, -0.06, false); open(0.06, 0.92, true);
  // Pilon central.
  box(g, x, ym, 10, 8, 0, 126, STONE, a);
  // Buiandrug.
  box(g, x, ym, 22, hy + 8, 150, 172, DARKSTONE, a);
  faceRect(g, 'x', x, ym, 22, hy + 8, -1, 1, 150, 156, PAL.bronzeDark, a);
  // Clopot-emblemă pe buiandrug.
  const m = P3(x + 24, ym, 161); g.fillStyle(0x0a0706, a); g.fillTriangle(m.x - 12, m.y + 8, m.x + 12, m.y + 8, m.x, m.y - 12); g.fillStyle(PAL.bronze, a); g.fillTriangle(m.x - 9, m.y + 6, m.x + 9, m.y + 6, m.x, m.y - 9);
  // Lanterne atârnate la capete.
  for (const yy of [y0 + 14, y1 - 14]) { const p = P3(x + 28, yy, 118); const f = 0.8 + 0.2 * Math.sin(time * 8 + yy); g.fillStyle(0x0a0706, a); g.fillRect(p.x - 5, p.y - 6, 10, 16); g.fillStyle(PAL.bronzeHot, a); g.fillRect(p.x - 3.5, p.y - 4, 7, 12); gl.fillStyle(0xffb04a, 0.35 * f * a); gl.fillCircle(p.x, p.y + 2, 12); }
}

// ------------------------------------------------------------------------------------------ personaje
function begin(g: G, x: number, y: number, sx = 1, sy = 1) { g.save(); g.translateCanvas(x, y); g.scaleCanvas(sx, sy); }
const end = (g: G) => g.restore();

function drawSmith(g: G, x: number, y: number, phase: number, time: number) {
  begin(g, x, y);
  // phase 0..1: 0 = lovitura; ridicare lentă, cădere rapidă.
  const up = phase < 0.75 ? Math.sin((phase / 0.75) * Math.PI * 0.5) : 1 - Math.min(1, (phase - 0.75) / 0.08), lean = up * 2;
  const hand = { x: 16 + 4 * up, y: -34 - 40 * up };
  g.fillStyle(0x0a0706, 1); g.fillRect(-9, -16, 7, 16); g.fillRect(2, -16, 7, 16); g.fillStyle(0x3a2e24, 1); g.fillRect(-8, -16, 5, 14); g.fillRect(3, -16, 5, 14);
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-16, -54, 32, 42, 9); g.fillStyle(0x7a5a3a, 1); g.fillRoundedRect(-14, -52, 28, 38, 8); // tunică/șorț
  g.fillStyle(0x3a2412, 1); g.fillRoundedRect(-11, -42, 22, 30, 4); g.fillStyle(0x5a3a1c, 1); g.fillRect(-11, -42, 22, 3);
  g.lineStyle(10, 0x0a0706, 1); g.lineBetween(-14, -48, -20, -30); g.lineStyle(6, 0xc08a62, 1); g.lineBetween(-14, -48, -20, -30); // brațul stâng pe nicovală
  g.lineStyle(11, 0x0a0706, 1); g.lineBetween(13, -48, hand.x, hand.y); g.lineStyle(7, 0xc08a62, 1); g.lineBetween(13, -48, hand.x, hand.y); // brațul cu ciocan
  const ha = Math.atan2(-1, 0.2) + up * -0.2 + (1 - up) * 1.1;
  const hx = hand.x + Math.cos(ha) * 8, hy = hand.y + Math.sin(ha) * 8;
  g.lineStyle(5, 0x0a0706, 1); g.lineBetween(hand.x, hand.y, hand.x + Math.cos(ha) * 22, hand.y + Math.sin(ha) * 22);
  g.lineStyle(3, 0x8a6a44, 1); g.lineBetween(hand.x, hand.y, hand.x + Math.cos(ha) * 22, hand.y + Math.sin(ha) * 22);
  const th = { x: hx + Math.cos(ha) * 15, y: hy + Math.sin(ha) * 15 };
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(th.x - 9, th.y - 6, 18, 12, 2); g.fillStyle(0x8a909a, 1); g.fillRoundedRect(th.x - 7, th.y - 4.5, 14, 9, 2);
  g.fillStyle(0x0a0706, 1); g.fillCircle(0 + lean, -62, 11); g.fillStyle(0xc08a62, 1); g.fillCircle(0 + lean, -62, 9);
  g.fillStyle(0x2a1a0e, 1); g.fillRoundedRect(-9 + lean, -72, 18, 7, 3); // bandană
  g.fillStyle(0x4a2a12, 1); g.fillTriangle(-8 + lean, -58, 8 + lean, -58, lean, -46); // barbă
  g.fillStyle(0x0a0706, 1); g.fillCircle(3 + lean, -63, 1.5);
  void time;
  end(g);
}
function drawMaestra(g: G, x: number, y: number, time: number) {
  begin(g, x, y);
  const bob = Math.sin(time * 2) * 1.2, f = 0.7 + 0.3 * Math.sin(time * 2.6);
  g.fillStyle(0x0a0706, 1); g.beginPath(); g.moveTo(-13, -44 + bob); g.lineTo(13, -44 + bob); g.lineTo(18, 0); g.lineTo(-18, 0); g.closePath(); g.fillPath();
  g.fillStyle(0x3a2e5e, 1); g.beginPath(); g.moveTo(-11, -43 + bob); g.lineTo(11, -43 + bob); g.lineTo(16, -2); g.lineTo(-16, -2); g.closePath(); g.fillPath();
  g.fillStyle(0x5a4a8e, 1); g.beginPath(); g.moveTo(-11, -43 + bob); g.lineTo(-2, -43 + bob); g.lineTo(-6, -2); g.lineTo(-16, -2); g.closePath(); g.fillPath();
  g.fillStyle(0xcfc0ff, 1); g.fillRect(-14, -24, 28, 2.5); // cingătoare de rune
  for (let i = 0; i < 4; i++) { g.fillStyle(0xcfc0ff, 0.6 + 0.4 * f); g.fillRect(-9 + i * 6, -20, 2, 5); }
  g.lineStyle(9, 0x0a0706, 1); g.lineBetween(11, -40 + bob, 22, -52 + bob); g.lineStyle(5, 0x3a2e5e, 1); g.lineBetween(11, -40 + bob, 22, -52 + bob);
  g.lineStyle(9, 0x0a0706, 1); g.lineBetween(-11, -40 + bob, -22, -50 + bob); g.lineStyle(5, 0x3a2e5e, 1); g.lineBetween(-11, -40 + bob, -22, -50 + bob);
  // Rună plutind deasupra palmei.
  const ry = -70 + Math.sin(time * 2.4) * 4;
  g.fillStyle(0xb9a0ff, 0.25 * f); g.fillCircle(-24, ry, 16);
  g.fillStyle(0x0a0706, 1); g.fillTriangle(-24, ry - 11, -32, ry, -24, ry + 11); g.fillTriangle(-24, ry - 11, -16, ry, -24, ry + 11);
  g.fillStyle(0xcfc0ff, 1); g.fillTriangle(-24, ry - 9, -30, ry, -24, ry + 9); g.fillStyle(0xffffff, 1); g.fillTriangle(-24, ry - 9, -18, ry, -24, ry + 9);
  g.fillStyle(0x0a0706, 1); g.fillCircle(0, -56 + bob, 11); g.fillStyle(0xd8b090, 1); g.fillCircle(0, -56 + bob, 9);
  g.fillStyle(0x0a0706, 1); g.beginPath(); g.moveTo(-12, -54 + bob); g.lineTo(0, -74 + bob); g.lineTo(12, -54 + bob); g.lineTo(0, -52 + bob); g.closePath(); g.fillPath(); // glugă
  g.fillStyle(0x3a2e5e, 1); g.beginPath(); g.moveTo(-10, -55 + bob); g.lineTo(0, -71 + bob); g.lineTo(10, -55 + bob); g.lineTo(0, -53 + bob); g.closePath(); g.fillPath();
  g.fillStyle(0x1a1226, 1); g.fillCircle(3, -56 + bob, 1.4);
  end(g);
}
function drawGuard(g: G, x: number, y: number, time: number) {
  begin(g, x, y);
  const br = Math.sin(time * 1.6) * 1;
  g.fillStyle(0x0a0706, 1); g.fillRect(-9, -22, 8, 22); g.fillRect(2, -22, 8, 22); g.fillStyle(0x4a4f58, 1); g.fillRect(-8, -22, 6, 20); g.fillRect(3, -22, 6, 20);
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-14, -58 + br, 28, 40, 8); g.fillStyle(0x6a6f78, 1); g.fillRoundedRect(-12, -56 + br, 24, 36, 7); g.fillStyle(0x8a909a, 1); g.fillRect(-12, -56 + br, 7, 36);
  g.fillStyle(PAL.bronze, 1); g.fillRect(-12, -38 + br, 24, 3);
  // Halebardă planată.
  g.lineStyle(6, 0x0a0706, 1); g.lineBetween(22, 0, 22, -112); g.lineStyle(3, 0x8a6a44, 1); g.lineBetween(22, 0, 22, -112);
  g.fillStyle(0x0a0706, 1); g.fillTriangle(15, -108, 29, -108, 22, -130); g.fillTriangle(22, -104, 38, -96, 22, -88); g.fillStyle(0xc8d0d8, 1); g.fillTriangle(17, -109, 27, -109, 22, -126); g.fillTriangle(22, -102, 34, -96, 22, -90);
  g.lineStyle(7, 0x0a0706, 1); g.lineBetween(12, -50 + br, 22, -52 + br); g.lineStyle(4, 0x6a6f78, 1); g.lineBetween(12, -50 + br, 22, -52 + br);
  // Scut cu clopot.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-30, -52 + br, 20, 28, 6); g.fillStyle(0x3a2e26, 1); g.fillRoundedRect(-28, -50 + br, 16, 24, 5); g.fillStyle(PAL.bronze, 1); g.fillTriangle(-26, -30 + br, -14, -30 + br, -20, -46 + br);
  g.fillStyle(0x0a0706, 1); g.fillCircle(0, -66 + br, 11); g.fillStyle(0x7a808a, 1); g.fillCircle(0, -66 + br, 9);
  g.fillStyle(0x0a0706, 1); g.fillRect(-7, -68 + br, 14, 4); g.fillStyle(0xffb04a, 1); g.fillRect(-6, -67 + br, 12, 2);
  g.fillStyle(PAL.danger, 1); g.fillTriangle(-3, -76 + br, 3, -76 + br, 8 + Math.sin(time * 2) * 2, -92 + br); // pană
  end(g);
}

// ----------------------------------------------------------------------------------------------- HubView
interface Prop { id: string; sortY: number; hull: Vec[]; draw: (g: G, gl: G, a: number) => void }
const NPC_FIG: Record<NpcId, Vec> = { smith: { x: -440, y: 12 }, runes: { x: 95, y: -385 }, gate: { x: 565, y: 300 }, reborn: { x: -330, y: 380 } };
const FIGURE_H: Record<NpcId, number> = { smith: 80, runes: 90, gate: 135, reborn: 110 };
const PLACE_COL: Record<NpcId, string> = { smith: '#ffb04a', runes: '#cfc0ff', gate: '#ffd27a', reborn: '#ffe9a0' };

export class HubView {
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private alpha = new Map<string, number>();
  private props: Prop[] = [];
  private built = false;
  private promptBg: G;

  constructor(private scene: Phaser.Scene) { this.promptBg = scene.add.graphics().setDepth(8.5); }

  reset() { this.hide(); this.props = []; this.built = false; this.alpha.clear(); }
  hide() { for (const l of this.labels.values()) l.destroy(); this.labels.clear(); this.promptBg.clear(); }

  /** Poziția pe ecran (coordonate iso Phaser) a unui NPC (silueta). */
  figure(id: NpcId): Vec { const f = NPC_FIG[id]; return P3(f.x, f.y, 0); }

  /** NPC-ul de sub un punct al lumii (coordonatele simulării): silueta lui sau locul de interacțiune. */
  pickNpc(p: Vec): NpcId | null {
    let best: NpcId | null = null, bd = Infinity;
    for (const n of HUB.npcs) {
      const f = NPC_FIG[n.id], d = Math.min(Math.hypot(p.x - f.x, p.y - f.y), Math.hypot(p.x - n.pos.x, p.y - n.pos.y) * 0.9);
      const lim = n.id === 'gate' ? 95 : 70;
      if (d < lim && d < bd) { bd = d; best = n.id; }
    }
    return best;
  }
  /** NPC-ul de sub un pixel al canvasului (folosește camera scenei); tolerant la silueta înaltă. */
  npcAtScreen(px: number, py: number): NpcId | null {
    const w = this.scene.cameras.main.getWorldPoint(px, py);
    let best: NpcId | null = null, bd = Infinity;
    for (const n of HUB.npcs) {
      const f = this.figure(n.id), m = P3(n.pos.x, n.pos.y, 0), h = FIGURE_H[n.id];
      const inFig = Math.abs(w.x - f.x) < 34 && w.y > f.y - h - 10 && w.y < f.y + 12;
      const inMark = ((w.x - m.x) / 90) ** 2 + ((w.y - m.y) / 45) ** 2 < 1;
      const d = Math.hypot(w.x - f.x, w.y - (f.y - h / 2));
      if ((inFig || inMark) && d < bd) { bd = d; best = n.id; }
    }
    return best;
  }

  private build(obs: Obstacle[]) {
    this.props = [];
    const add = (id: string, wx: number, wy: number, hull0: Vec[], draw: Prop['draw'], bias = 0) => this.props.push({ id, sortY: P3(wx, wy).y + bias, hull: hull0, draw });
    const boxHull = (cx: number, cy: number, hx: number, hy: number, z: number) => hull([P3(cx - hx, cy - hy, 0), P3(cx + hx, cy - hy, 0), P3(cx + hx, cy + hy, 0), P3(cx - hx, cy + hy, 0), P3(cx - hx, cy - hy, z), P3(cx + hx, cy - hy, z), P3(cx + hx, cy + hy, z), P3(cx - hx, cy + hy, z)]);
    for (const o of obs) {
      const { x, y } = o.pos;
      if (o.kind === 'building') {
        const forge = x < -300;
        const spec: HouseSpec = forge
          ? { cx: x, cy: y, hx: 80, hy: 82, h: 118, rh: 58, door: 'x', roofLit: 0x7a3a22, roofDark: 0x4a2214, kind: 'forge' }
          : { cx: x, cy: y, hx: 82, hy: 80, h: 112, rh: 60, door: 'y', roofLit: 0x2f6a5e, roofDark: 0x1c4038, kind: 'runes' };
        add(forge ? 'forge' : 'runes', x, y, houseHull(spec), (g, gl, a) => drawHouse(g, gl, spec, this.t, a));
      } else if (o.kind === 'furnace') add('hearth', x, y, boxHull(x, y, 46, 44, 125), (g, gl, a) => drawHearth(g, gl, x, y, this.t, a));
      else if (o.kind === 'stall' && x < -300) add('rack', x, y, boxHull(x, y, 34, 8, 110), (g, _gl, a) => drawRack(g, x, y, a));
      else if (o.kind === 'stall') add('table', x, y, boxHull(x, y, 46, 30, 100), (g, gl, a) => drawTable(gl, g, x, y, this.t, a));
      else if (o.kind === 'pillar') add('pier' + Math.round(y), x, y, boxHull(x, y, 28, 28, 165), (g, _gl, a) => drawGatePier(g, x, y, a));
      else if (o.kind === 'altar') add('altar', x, y, boxHull(x, y, 50, 50, 190), (g, gl, a) => { void a; drawAltar(g, gl, P3(x, y).x, P3(x, y).y, o.r, this.t, 1); drawRebornExtras(gl, g, P3(x, y), this.t); });
    }
    // Arcada porții, între stâlpi.
    const piers = obs.filter(o => o.kind === 'pillar').sort((a, b) => a.pos.y - b.pos.y);
    if (piers.length >= 2) {
      const x = piers[0].pos.x, y0 = piers[0].pos.y, y1 = piers[1].pos.y;
      add('arch', x, (y0 + y1) / 2, hull(archPts(x, y0, y1)), (g, gl, a) => drawGateArch(g, gl, x, y0, y1, this.t, a));
    }
    // Nicovala (decor, lângă fierărie) — o legăm de poziția fierarului.
    const sm = NPC_FIG.smith;
    add('anvil', sm.x - 5, sm.y - 54, boxHull(sm.x - 5, sm.y - 54, 16, 10, 44), (g, gl, a) => drawAnvil(g, gl, sm.x - 5, sm.y - 54, this.strike, a));
    this.built = true;
  }

  private t = 0;
  private strike = 0;

  /** Împinge în listele sortate clădirile, nicovala, NPC-urile. `occ` = pozițiile (ecran) ale celor care pot fi acoperiți. */
  collect(obs: Obstacle[], time: number, wtime: number, dt: number, occ: Vec[], push: (y: number, fn: (gg: G) => void) => void, gl: G) {
    if (!this.built) this.build(obs);
    this.t = time;
    const ph = (wtime % 2.2) / 2.2;
    this.strike = Math.max(0, 1 - ph * 7);
    for (const p of this.props) {
      const hid = occ.some(q => q.y < p.sortY - 2 && inHull(p.hull, { x: q.x, y: q.y - 34 }));
      const prev = this.alpha.get(p.id) ?? 1, al = prev + ((hid ? 0.32 : 1) - prev) * (1 - Math.exp(-12 * dt));
      this.alpha.set(p.id, al);
      push(p.sortY, gg => p.draw(gg, gl, al));
    }
    const fig = (id: NpcId, fn: (gg: G, x: number, y: number) => void) => { const f = this.figure(id); push(f.y, gg => { gg.fillStyle(0x000000, 0.4); gg.fillEllipse(f.x, f.y, 36, 15); fn(gg, f.x, f.y); }); };
    fig('smith', (gg, x, y) => drawSmith(gg, x, y, ph, time));
    fig('runes', (gg, x, y) => drawMaestra(gg, x, y, time));
    fig('gate', (gg, x, y) => drawGuard(gg, x, y, time));
  }

  /** Marcajele de la sol, numele locurilor și indicația NPC-ului aflat în raza eroului. */
  overlay(ground: G, gl: G, top: G, time: number, nearId: NpcId | null) {
    this.promptBg.clear();
    const want = new Set<string>();
    for (const n of HUB.npcs) {
      const m = P3(n.pos.x, n.pos.y, 0), near = nearId === n.id, pul = 0.5 + 0.5 * Math.sin(time * 3 + n.pos.x);
      const rx = n.radius * 2 * Math.SQRT2 * 0.5, ry = n.radius * Math.SQRT2 * 0.5;
      ground.lineStyle(near ? 4 : 2, near ? 0xffe9a0 : PAL.relic, near ? 0.95 : 0.3 + 0.12 * pul); ground.strokeEllipse(m.x, m.y, rx * 2, ry * 2);
      ground.fillStyle(PAL.relic, near ? 0.16 : 0.05); ground.fillEllipse(m.x, m.y, rx * 2, ry * 2);
      gl.fillStyle(PAL.relic, (near ? 0.18 : 0.06) + 0.04 * pul); gl.fillEllipse(m.x, m.y, rx * 1.4, ry * 1.4);
      // Romb de interacțiune plutitor.
      const dy = -6 + Math.sin(time * 3 + n.pos.y) * 3;
      top.fillStyle(0x000000, 0.9); top.fillTriangle(m.x - 8, m.y + dy - 14, m.x + 8, m.y + dy - 14, m.x, m.y + dy - 1);
      top.fillStyle(near ? 0xffffff : PAL.relic, 1); top.fillTriangle(m.x - 6, m.y + dy - 13, m.x + 6, m.y + dy - 13, m.x, m.y + dy - 3);
      // Numele locului (mereu), indicația completă când e aproape.
      const f = this.figure(n.id), key = 'p' + n.id, kk = 'k' + n.id;
      const top0 = n.id === 'reborn' ? m.y - 190 : n.id === 'gate' ? P3(610, 265).y - 232 : f.y - FIGURE_H[n.id] - 28;
      const cx = n.id === 'reborn' ? P3(-420, 440).x : n.id === 'gate' ? P3(610, 265).x : f.x;
      want.add(key);
      let t = this.labels.get(key);
      if (!t) { t = this.scene.add.text(0, 0, '', { fontFamily: 'Georgia, serif', fontSize: '13px', color: PLACE_COL[n.id], stroke: '#0a0706', strokeThickness: 4, fontStyle: 'bold', align: 'center' }).setOrigin(0.5, 1).setDepth(9); this.labels.set(key, t); }
      if (near) {
        const body = n.prompt.replace(/^E\s*[—-]\s*/, '');
        t.setText(body).setFontSize(15).setColor('#fff3d0').setStroke('#0a0706', 5);
        const wdt = t.width, hgt = t.height, bx = cx + 14, by = top0 - 6;
        t.setPosition(bx, by).setAlpha(1);
        const left = bx - wdt / 2 - 30, topY = by - hgt - 6;
        this.promptBg.fillStyle(0x000000, 0.72); this.promptBg.fillRoundedRect(left - 6, topY - 4, wdt + 48, hgt + 14, 8);
        this.promptBg.lineStyle(2, PAL.relic, 0.9); this.promptBg.strokeRoundedRect(left - 6, topY - 4, wdt + 48, hgt + 14, 8);
        // Tasta E evidențiată.
        const kx = left + 10, ky = topY + (hgt + 6) / 2 - 2, pu = 0.85 + 0.15 * Math.sin(time * 6);
        this.promptBg.fillStyle(0x000000, 1); this.promptBg.fillRoundedRect(kx - 13, ky - 13, 26, 26, 5);
        this.promptBg.fillStyle(PAL.relic, pu); this.promptBg.fillRoundedRect(kx - 11, ky - 11, 22, 22, 4);
        this.promptBg.fillStyle(0xfff0c0, 1); this.promptBg.fillRoundedRect(kx - 11, ky - 11, 22, 8, 4);
        let kt = this.labels.get(kk);
        if (!kt) { kt = this.scene.add.text(0, 0, 'E', { fontFamily: 'Georgia, serif', fontSize: '17px', color: '#2a1606', fontStyle: 'bold' }).setOrigin(0.5).setDepth(9.1); this.labels.set(kk, kt); }
        kt.setPosition(kx, ky).setVisible(true); want.add(kk);
        t.setX(bx + 12);
      } else {
        t.setText(n.place.toUpperCase()).setFontSize(12).setColor(PLACE_COL[n.id]).setStroke('#0a0706', 4).setPosition(cx, top0).setAlpha(0.85);
        const kt = this.labels.get(kk); if (kt) kt.setVisible(false);
        want.add(kk);
      }
    }
    for (const [k, l] of this.labels) if (!want.has(k)) { l.destroy(); this.labels.delete(k); }
  }

  /** Etichetele mici ale celor două drumuri ale porții (Turnătoria / Cripta). */
  roadSigns(time: number) {
    const key = 'sign';
    const defs: [string, number, string][] = [['TURNĂTORIA', 0.5, '#ffb04a'], ['CRIPTA', -0.5, '#a9b8ff']];
    const ym = 265, hy = 135;
    defs.forEach(([txt, u, col], i) => {
      const k = key + i; let t = this.labels.get(k);
      if (!t) { t = this.scene.add.text(0, 0, txt, { fontFamily: 'Georgia, serif', fontSize: '12px', color: col, stroke: '#0a0706', strokeThickness: 4, fontStyle: 'bold' }).setOrigin(0.5).setDepth(9); this.labels.set(k, t); }
      const p = P3(632, ym - u * hy * -1, 188);
      t.setPosition(p.x, p.y + Math.sin(time * 1.5 + i) * 1.5);
    });
  }
}

function archPts(x: number, y0: number, y1: number): Vec[] {
  const ym = (y0 + y1) / 2, hy = (y1 - y0) / 2 + 30, o: Vec[] = [];
  for (const sx of [-22, 22]) for (const sy of [-hy, hy]) o.push(P3(x + sx, ym + sy, 150), P3(x + sx, ym + sy, 172));
  return o;
}

function drawRebornExtras(gl: G, g: G, s: Vec, time: number) {
  // Coloană de lumină aurie, jeratic ascendent, ghirlandă de lumânări la baza altarului.
  const f = 0.75 + 0.25 * Math.sin(time * 2.2);
  for (let i = 0; i < 4; i++) { const w = 54 - i * 12; gl.fillStyle(0xffd27a, 0.045 * f); gl.fillRect(s.x - w / 2, s.y - 300, w, 300); }
  gl.fillStyle(0xffffff, 0.07 * f); gl.fillRect(s.x - 3, s.y - 300, 6, 300);
  gl.fillStyle(0xffa23a, 0.2 * f); gl.fillEllipse(s.x, s.y, 220, 110);
  for (let i = 0; i < 14; i++) {
    const k = (time * 0.25 + i / 14) % 1, x = s.x + Math.sin(i * 2.7 + time * 0.8) * (24 + k * 10), y = s.y - 30 - k * 170;
    gl.fillStyle(i % 2 ? 0xffd27a : 0xffffff, 0.85 * (1 - k)); gl.fillCircle(x, y, 2.4 * (1 - k * 0.6));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.3, c = { x: s.x + Math.cos(a) * 78, y: s.y + 6 + Math.sin(a) * 40 };
    g.fillStyle(0x0a0706, 1); g.fillRect(c.x - 3, c.y - 12, 6, 12); g.fillStyle(0xe8dcc0, 1); g.fillRect(c.x - 2, c.y - 11, 4, 11);
    const fl = 0.6 + 0.4 * Math.sin(time * 10 + i * 2); g.fillStyle(0xffd27a, 1); g.fillTriangle(c.x - 3, c.y - 11, c.x + 3, c.y - 11, c.x, c.y - 11 - 9 * fl);
    gl.fillStyle(0xffb04a, 0.3); gl.fillCircle(c.x, c.y - 14, 9);
  }
}

export { clamp as _clamp, hash as _hash };
export type { HubNpc };
