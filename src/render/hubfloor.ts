// Decorul de podea al Pieței Clopotului (Iris): pavaj uzat în jurul fragmentului de clopot, drumuri spre cele patru locuri,
// curtea de antrenament cu marcaje, cercul de rune de la altar. Se desenează o singură dată (strat static).
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { HUB } from '../sim/hub';
import type { Vec } from '../sim/types';
import { PAL } from './palette';

type G = Phaser.GameObjects.Graphics;
const S = (x: number, y: number) => toScreen(x, y);
const TAU = Math.PI * 2;
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

function poly(g: G, pts: Vec[]) {
  g.beginPath();
  pts.forEach((p, i) => { const s = S(p.x, p.y); if (i === 0) g.moveTo(s.x, s.y); else g.lineTo(s.x, s.y); });
  g.closePath();
}
function ellipseW(g: G, cx: number, cy: number, rx: number, ry: number, n = 64): Vec[] {
  return Array.from({ length: n }, (_, i) => ({ x: cx + Math.cos((i / n) * TAU) * rx, y: cy + Math.sin((i / n) * TAU) * ry }));
}
function ring(g: G, cx: number, cy: number, r: number, w: number, col: number, a: number) {
  g.lineStyle(w, col, a);
  const pts = ellipseW(g, cx, cy, r, r, 72);
  poly(g, pts); g.strokePath();
}
function quadW(g: G, x0: number, y0: number, x1: number, y1: number) { poly(g, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]); }

/** Drum de lespezi: bandă între două puncte (lume), cu lățime w. */
function road(g: G, a: Vec, b: Vec, w: number, col: number, al: number) {
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
  g.fillStyle(col, al);
  poly(g, [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]); g.fillPath();
}

export function drawHubFloor(g: G) {
  // Pavaj cald, mai deschis, în jurul clopotului (inele concentrice de dale).
  for (let k = 0; k < 6; k++) {
    g.fillStyle(0x5a4a3c, 0.12); poly(g, ellipseW(g, 0, 0, 330 - k * 38, 330 - k * 38)); g.fillPath();
  }
  for (const [r, w, c, a] of [[210, 10, 0x15100d, 1], [210, 4, 0x6e5a48, 1], [150, 6, 0x15100d, 0.9], [150, 2, 0x8a6a44, 0.9], [330, 4, 0x15100d, 0.7]] as [number, number, number, number][]) ring(g, 0, 0, r, w, c, a);
  for (let i = 0; i < 28; i++) { // glife pe inelul de piatră
    const a = (i / 28) * TAU, r0 = 196, r1 = 224;
    const p = S(Math.cos(a) * r0, Math.sin(a) * r0), q = S(Math.cos(a) * r1, Math.sin(a) * r1);
    g.lineStyle(2.5, 0x15100d, 1); g.lineBetween(p.x, p.y, q.x, q.y);
    if (i % 2) { g.lineStyle(1.2, PAL.bronze, 0.55); g.lineBetween(p.x, p.y, q.x, q.y); }
  }
  // Drumurile spre cele patru locuri.
  const C = { x: 0, y: 0 };
  for (const n of HUB.npcs) {
    const k = Math.hypot(n.pos.x, n.pos.y) || 1, a = { x: n.pos.x / k * 215, y: n.pos.y / k * 215 };
    road(g, a, n.pos, 54, 0x2a2019, 0.5);
    road(g, a, n.pos, 44, 0x6a5848, 0.22);
    // Pietre de pavaj pe drum.
    const l = Math.hypot(n.pos.x - a.x, n.pos.y - a.y);
    for (let d = 14; d < l - 8; d += 28) for (const off of [-12, 12]) {
      const px = a.x + (n.pos.x - a.x) * (d / l) + (-(n.pos.y - a.y) / l) * off, py = a.y + (n.pos.y - a.y) * (d / l) + ((n.pos.x - a.x) / l) * off;
      const s = S(px, py), h = hash(px, py);
      g.fillStyle(0x15100d, 0.5); g.fillEllipse(s.x, s.y, 30 + h * 8, 13 + h * 3);
      g.fillStyle(h < 0.5 ? 0x7a6652 : 0x6a5848, 0.5); g.fillEllipse(s.x, s.y - 1, 26 + h * 8, 10 + h * 3);
    }
  }
  void C;
  // Curtea de antrenament: pământ bătătorit, bordură de lemn, linie de aruncare, cercuri de rune sub ținte.
  const Y = HUB.yard;
  g.fillStyle(0x2b2119, 0.9); quadW(g, Y.min.x - 8, Y.min.y - 8, Y.max.x + 8, Y.max.y + 8); g.fillPath();
  g.fillStyle(0x6f5a43, 0.9); quadW(g, Y.min.x, Y.min.y, Y.max.x, Y.max.y); g.fillPath();
  g.fillStyle(0x7e684d, 0.5); for (let i = 0; i < 26; i++) { const s = S(Y.min.x + hash(i, 1) * (Y.max.x - Y.min.x), Y.min.y + hash(i, 2) * (Y.max.y - Y.min.y)); g.fillEllipse(s.x, s.y, 40 * hash(i, 3) + 14, 16 * hash(i, 4) + 6); }
  g.lineStyle(2, 0xe8d8b0, 0.55); poly(g, [{ x: Y.min.x + 10, y: Y.min.y + 10 }, { x: Y.max.x - 10, y: Y.min.y + 10 }, { x: Y.max.x - 10, y: Y.max.y - 10 }, { x: Y.min.x + 10, y: Y.max.y - 10 }]); g.strokePath();
  // Linie de aruncare (cretă) și săgeți spre ținte.
  const lineY = Y.max.y - 34;
  const a0 = S(Y.min.x + 40, lineY), a1 = S(Y.max.x - 40, lineY);
  g.lineStyle(4, 0x1a120b, 0.6); g.lineBetween(a0.x, a0.y, a1.x, a1.y);
  g.lineStyle(2.5, 0xf4e6c0, 0.85); g.lineBetween(a0.x, a0.y, a1.x, a1.y);
  for (const t of HUB.targets) {
    ring(g, t.x, t.y, 46, 6, 0x120c08, 0.6); ring(g, t.x, t.y, 46, 2.5, PAL.relic, 0.8); ring(g, t.x, t.y, 24, 2, PAL.relic, 0.7);
    const p = S(t.x, t.y), q = S(t.x, lineY); // linie punctată de la linia de aruncare la țintă
    g.lineStyle(1.5, 0xf4e6c0, 0.3); for (let k = 0; k < 10; k++) { const f0 = k / 10, f1 = f0 + 0.04; g.lineBetween(q.x + (p.x - q.x) * f0, q.y + (p.y - q.y) * f0, q.x + (p.x - q.x) * f1, q.y + (p.y - q.y) * f1); }
  }
  // Cerc de rune la altarul de reborn.
  const al = { x: -420, y: 440 };
  ring(g, al.x, al.y, 120, 8, 0x0c0908, 0.9); ring(g, al.x, al.y, 120, 3, PAL.bronze, 0.8); ring(g, al.x, al.y, 92, 2, PAL.bronzeHot, 0.5);
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, p = S(al.x + Math.cos(a) * 100, al.y + Math.sin(a) * 100), q = S(al.x + Math.cos(a) * 118, al.y + Math.sin(a) * 118); g.lineStyle(2, PAL.bronzeHot, 0.5); g.lineBetween(p.x, p.y, q.x, q.y); }
  // Covorul porții: dale de fier spre arcadă.
  const gt = { x: 610, y: 265 };
  g.fillStyle(0x15100d, 0.55); quadW(g, gt.x - 200, gt.y - 100, gt.x + 30, gt.y + 100); g.fillPath();
  g.lineStyle(2, PAL.bronzeDark, 0.8); poly(g, [{ x: gt.x - 200, y: gt.y - 100 }, { x: gt.x + 30, y: gt.y - 100 }, { x: gt.x + 30, y: gt.y + 100 }, { x: gt.x - 200, y: gt.y + 100 }]); g.strokePath();
  for (let x = gt.x - 190; x < gt.x; x += 30) { const p = S(x, gt.y - 100), q = S(x, gt.y + 100); g.lineStyle(1, 0x000000, 0.5); g.lineBetween(p.x, p.y, q.x, q.y); }
  // Funingine și zgură lângă fierărie.
  for (let i = 0; i < 18; i++) { const s = S(-560 + hash(i, 5) * 220, 60 + hash(i, 6) * 150); g.fillStyle(0x0a0706, 0.28); g.fillEllipse(s.x, s.y, 50 * hash(i, 7) + 14, 20 * hash(i, 8) + 6); }
}
