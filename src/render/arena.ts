// Camerele turnătoriei (Iris). Desen static după geometria camerei (w.geom): podea de dale, zid înalt doar în spate,
// parapet jos în față (nu acoperă nimic). Fiecare cameră are identitate proprie:
//  - 'bell'     : cerc cu canale de metal topit și gurile cuptoarelor în zid (Camera Clopotului)
//  - 'chains'   : sală lungă, lanțuri suspendate, cărare de fier spre poartă (Sala Lanțurilor)
//  - 'furnaces' : guri de cuptor în zid, crăpături incandescente în podea (Cuptoarele)
//  - 'altar'    : cerc cu rune gravate în podea (Altarul Runelor)
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { RoomGeom } from '../sim/geom';
import type { Vec } from '../sim/types';
import { PAL } from './palette';
import { drawHubFloor } from './hubfloor';

export type RoomKind = 'bell' | 'chains' | 'furnaces' | 'altar' | 'hub' | 'crypt';

/** Paleta camerei (caldă pentru turnătorie / piață, rece pentru Criptă). */
interface Theme { floor: number; floorAlt: number; floorLine: number; soot: number; wall: number; wallLight: number; brick: number; trim: number; trimHi: number }
const WARM: Theme = { floor: PAL.floor, floorAlt: PAL.floorAlt, floorLine: PAL.floorLine, soot: PAL.soot, wall: PAL.wall, wallLight: PAL.wallLight, brick: PAL.brick, trim: PAL.bronzeDark, trimHi: PAL.bronzeHot };
const COLD: Theme = { floor: PAL.cryptFloor, floorAlt: PAL.cryptFloorAlt, floorLine: PAL.cryptLine, soot: PAL.cryptSoot, wall: PAL.cryptWall, wallLight: PAL.cryptWallLight, brick: 0x0a0b12, trim: 0x4a4f6e, trimHi: 0x8e96c8 };
const HUBT: Theme = { ...WARM, floor: 0x40342c, floorAlt: 0x4d3f35, wall: 0x241c17, wallLight: 0x35291f };
let TH: Theme = WARM;
type G = Phaser.GameObjects.Graphics;

const WALL_H = 150;
const CURB_H = 14;
const TAU = Math.PI * 2;

const S = (x: number, y: number) => toScreen(x, y);
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (c1: number, c2: number, t: number) => {
  const r = lerp((c1 >> 16) & 255, (c2 >> 16) & 255, t), g = lerp((c1 >> 8) & 255, (c2 >> 8) & 255, t), b = lerp(c1 & 255, c2 & 255, t);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
};

/** Ce fel de cameră e geometria dată (id-ul camerei din expediție are prioritate când e cunoscut). */
export function roomKindOf(geom: RoomGeom, roomId?: string, opts: { hub?: boolean; dungeonId?: string } = {}): RoomKind {
  if (opts.hub || roomId === 'hub') return 'hub';
  if (/crypt|cript|echo|ecou/i.test(`${roomId ?? ''} ${opts.dungeonId ?? ''}`) || geom.obstacles.some(o => o.kind === 'conductor')) return 'crypt';
  if (roomId === 'chains' || roomId === 'furnaces' || roomId === 'altar' || roomId === 'bell') return roomId;
  if (geom.shape.type === 'circle') return geom.obstacles.some(o => o.kind === 'altar') ? 'altar' : 'bell';
  return geom.obstacles.some(o => o.kind === 'furnace') ? 'furnaces' : 'chains';
}

/** Starea ultimei camere desenate, folosită de stratul animat (străluciri). */
const cur: { kind: RoomKind; mouths: Vec[]; lamps: Vec[]; candles: Vec[]; windows: Vec[]; channels: Channel[]; seams: Vec[][]; altar: Vec | null; R: number } =
  { kind: 'bell', mouths: [], lamps: [], candles: [], windows: [], channels: [], seams: [], altar: null, R: CFG.arena.radius };

function wallHeight(a: number): number {
  const back = -(Math.cos(a) + Math.sin(a)) / Math.SQRT2; // 1 în spate, -1 în față
  if (back <= 0) return CURB_H;
  return CURB_H + (WALL_H - CURB_H) * Math.pow(back, 0.55);
}

interface Channel { pts: Vec[]; width: number }

function ringPts(r: number, a0 = 0, a1 = TAU, n = 72): Vec[] {
  const pts: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(S(Math.cos(a) * r, Math.sin(a) * r));
  }
  return pts;
}
function poly(g: G, pts: Vec[]) {
  g.beginPath();
  pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
  g.closePath();
}
function worldPoly(g: G, pts: Vec[]) { poly(g, pts.map(p => S(p.x, p.y))); }

function strip(g: G, ch: Channel, w: number) {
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

function swag(g: G, x0: number, y0: number, x1: number, y1: number, sag: number, col: number = PAL.chainDeco, big = 1) {
  const n = Math.max(10, Math.round(Math.hypot(x1 - x0, y1 - y0) / 9));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * sag;
    g.fillStyle(0x0a0706, 1);
    if (i % 2) g.fillEllipse(x, y, 13 * big, 8 * big); else g.fillEllipse(x, y, 8 * big, 12 * big);
    g.fillStyle(col, 1);
    if (i % 2) g.fillEllipse(x, y, 11 * big, 6 * big); else g.fillEllipse(x, y, 6 * big, 10 * big);
    g.fillStyle(0x120e0c, 1);
    if (i % 2) g.fillEllipse(x, y, 6 * big, 2 * big); else g.fillEllipse(x, y, 2 * big, 5 * big);
  }
}

function hangChain(g: G, x: number, yTop: number, len: number, hook = true) {
  for (let y = yTop; y < yTop + len; y += 9) {
    const odd = Math.floor((y - yTop) / 9) % 2;
    g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y, odd ? 12 : 8, odd ? 8 : 13);
    g.fillStyle(PAL.chainDeco, 1); g.fillEllipse(x, y, odd ? 10 : 6, odd ? 6 : 11);
    g.fillStyle(0x120e0c, 1); g.fillEllipse(x, y, odd ? 5 : 2, odd ? 2 : 5);
  }
  if (hook) {
    const y = yTop + len;
    g.lineStyle(4, 0x0a0706, 1); g.beginPath(); g.arc(x, y + 8, 9, -Math.PI * 0.4, Math.PI * 0.95, false); g.strokePath();
    g.lineStyle(2, PAL.bronzeDark, 1); g.beginPath(); g.arc(x, y + 8, 9, -Math.PI * 0.4, Math.PI * 0.95, false); g.strokePath();
  }
}

// ------------------------------------------------------------------------------------------------- general
export function drawStatic(g: G, geom: RoomGeom, kind: RoomKind) {
  TH = kind === 'crypt' ? COLD : kind === 'hub' ? HUBT : WARM;
  cur.kind = kind; cur.mouths = []; cur.lamps = []; cur.candles = []; cur.windows = []; cur.channels = []; cur.seams = []; cur.altar = null;
  const al = geom.obstacles.find(o => o.kind === 'altar');
  if (al) cur.altar = { x: al.pos.x, y: al.pos.y };
  if (geom.shape.type === 'circle') drawCircleRoom(g, geom, geom.shape.r, kind);
  else drawRectRoom(g, geom, geom.shape.hw, geom.shape.hh, kind);
}

// ------------------------------------------------------------------------------------------------- cercuri
function drawCircleRoom(g: G, geom: RoomGeom, R: number, kind: RoomKind) {
  cur.R = R;
  const isBell = kind === 'bell';
  g.fillStyle(TH.soot, 1); poly(g, ringPts(R + 60)); g.fillPath();

  // Fața exterioară a parapetului din față.
  for (let i = 0; i < 72; i++) {
    const a0 = (i / 72) * TAU, a1 = ((i + 1) / 72) * TAU, am = (a0 + a1) / 2;
    if (Math.cos(am) + Math.sin(am) < 0) continue;
    const p0 = S(Math.cos(a0) * (R + 12), Math.sin(a0) * (R + 12)), p1 = S(Math.cos(a1) * (R + 12), Math.sin(a1) * (R + 12));
    g.fillStyle(i % 2 ? 0x1a1411 : 0x211a16, 1);
    g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.lineTo(p1.x, p1.y + 26); g.lineTo(p0.x, p0.y + 26); g.closePath(); g.fillPath();
  }

  // Podea.
  g.fillStyle(TH.floor, 1); poly(g, ringPts(R)); g.fillPath();
  const T = 60, N = Math.ceil(R / T);
  for (let ix = -N; ix < N; ix++) {
    for (let iy = -N; iy < N; iy++) {
      const x0 = ix * T, y0 = iy * T;
      const corners = [[x0, y0], [x0 + T, y0], [x0 + T, y0 + T], [x0, y0 + T]];
      if (corners.some(([x, y]) => Math.hypot(x, y) > R - 4)) continue;
      const h = hash(ix, iy);
      g.fillStyle(h < 0.35 ? TH.floorAlt : TH.floor, 1);
      const q = corners.map(([x, y], k) => S(x + (k === 0 || k === 3 ? 1.5 : -1.5), y + (k < 2 ? 1.5 : -1.5)));
      g.beginPath(); g.moveTo(q[0].x, q[0].y); g.lineTo(q[1].x, q[1].y); g.lineTo(q[2].x, q[2].y); g.lineTo(q[3].x, q[3].y); g.closePath(); g.fillPath();
      if (h > 0.82) { const p = S(x0 + T * 0.5, y0 + T * 0.5); g.fillStyle(0x000000, 0.22); g.fillEllipse(p.x, p.y, 70 * h, 32 * h); }
    }
  }
  g.lineStyle(1.5, TH.floorLine, 0.8);
  for (let x = -N * T; x <= N * T; x += T) {
    const h = Math.sqrt(Math.max(0, R * R - x * x));
    const a = S(x, -h), b = S(x, h); g.lineBetween(a.x, a.y, b.x, b.y);
    const c = S(-h, x), d = S(h, x); g.lineBetween(c.x, c.y, d.x, d.y);
  }

  if (isBell) {
    cur.channels = [20, 112, 203, 292].map((deg, k) => {
      const pts: Vec[] = [];
      for (let r = 92; r <= R - 6; r += 28) {
        const a = (deg * Math.PI) / 180 + Math.sin(r * 0.018 + k * 2) * 0.05;
        pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      }
      return { pts, width: 17 };
    });
    for (const ch of cur.channels) {
      g.fillStyle(0x0c0908, 1); strip(g, ch, ch.width + 7); g.fillPath();
      g.fillStyle(0x6e2f10, 1); strip(g, ch, ch.width); g.fillPath();
      g.fillStyle(PAL.lava, 0.85); strip(g, ch, ch.width * 0.7); g.fillPath();
      g.fillStyle(PAL.lavaCore, 0.55); strip(g, ch, ch.width * 0.32); g.fillPath();
    }
    const BR = CFG.arena.bellRadius;
    for (let k = 0; k < 6; k++) { g.fillStyle(PAL.lava, 0.05 + k * 0.012); poly(g, ringPts(BR + 150 - k * 22, 0, TAU, 48)); g.fillPath(); }
    g.lineStyle(10, 0x0c0908, 1); poly(g, ringPts(BR + 34)); g.strokePath();
    g.lineStyle(5, 0x6e2f10, 1); poly(g, ringPts(BR + 34)); g.strokePath();
    g.lineStyle(2, PAL.lavaCore, 0.5); poly(g, ringPts(BR + 34)); g.strokePath();
  } else if (kind === 'altar') {
    // Altarul Runelor: inele gravate, glife și raze spre altar.
    const c = cur.altar ?? { x: 0, y: 0 };
    const ringW = (r: number, cx: number, cy: number, w: number, col: number, a: number) => {
      g.lineStyle(w, col, a);
      g.beginPath();
      for (let i = 0; i <= 64; i++) { const an = (i / 64) * TAU, p = S(cx + Math.cos(an) * r, cy + Math.sin(an) * r); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
      g.strokePath();
    };
    ringW(R - 36, 0, 0, 7, 0x0c0908, 1); ringW(R - 36, 0, 0, 3, PAL.bronzeDark, 1); ringW(R - 46, 0, 0, 1.5, PAL.bronze, 0.7);
    for (let i = 0; i < 28; i++) { // glife pe inelul exterior
      const an = (i / 28) * TAU, r0 = R - 62, r1 = R - 50 - (hash(i, 3) > 0.5 ? 8 : 0);
      const a = S(Math.cos(an) * r0, Math.sin(an) * r0), b = S(Math.cos(an) * r1, Math.sin(an) * r1);
      g.lineStyle(3, 0x0c0908, 1); g.lineBetween(a.x, a.y, b.x, b.y);
      g.lineStyle(1.5, PAL.bronzeHot, 0.55); g.lineBetween(a.x, a.y, b.x, b.y);
    }
    ringW(104, c.x, c.y, 9, 0x0c0908, 1); ringW(104, c.x, c.y, 4, 0x6e2f10, 1); ringW(104, c.x, c.y, 1.6, PAL.lavaCore, 0.6);
    ringW(70, c.x, c.y, 2, PAL.bronze, 0.55);
    for (let i = 0; i < 8; i++) { // raze de la altar spre marginea camerei
      const an = (i / 8) * TAU + 0.2, a = S(c.x + Math.cos(an) * 110, c.y + Math.sin(an) * 110), b = S(c.x + Math.cos(an) * 190, c.y + Math.sin(an) * 190);
      g.lineStyle(5, 0x0c0908, 0.9); g.lineBetween(a.x, a.y, b.x, b.y);
      g.lineStyle(1.5, PAL.bronzeHot, 0.4); g.lineBetween(a.x, a.y, b.x, b.y);
    }
    // Cărare spre poartă (spre spate).
    g.fillStyle(0x1b1512, 0.5); worldPoly(g, [{ x: -34, y: c.y }, { x: 34, y: c.y }, { x: 34, y: -R }, { x: -34, y: -R }]); g.fillPath();
  }

  // Zidul din spate.
  const SEG = 48;
  for (let i = 0; i < SEG; i++) {
    const a0 = Math.PI * 0.75 + (i / SEG) * Math.PI, a1 = Math.PI * 0.75 + ((i + 1) / SEG) * Math.PI;
    const h0 = wallHeight(a0), h1 = wallHeight(a1), r = R + 12;
    const b0 = S(Math.cos(a0) * r, Math.sin(a0) * r), b1 = S(Math.cos(a1) * r, Math.sin(a1) * r);
    const shade = 0.5 + 0.5 * Math.sin(((i + 0.5) / SEG) * Math.PI);
    g.fillStyle(mix(TH.wall, TH.wallLight, shade), 1);
    g.beginPath(); g.moveTo(b0.x, b0.y); g.lineTo(b1.x, b1.y); g.lineTo(b1.x, b1.y - h1); g.lineTo(b0.x, b0.y - h0); g.closePath(); g.fillPath();
    g.lineStyle(1, TH.brick, 0.85);
    const courses = 7;
    for (let k = 1; k < courses; k++) {
      const f = k / courses;
      g.lineBetween(b0.x, b0.y - h0 * f, b1.x, b1.y - h1 * f);
      if ((i + k) % 2 === 0) { const f2 = (k + 1) / courses; g.lineBetween(b0.x, b0.y - h0 * f, b0.x, b0.y - h0 * f2); }
    }
    g.lineStyle(4, TH.soot, 1); g.lineBetween(b0.x, b0.y - h0, b1.x, b1.y - h1);
    g.lineStyle(1.5, TH.trim, 0.7); g.lineBetween(b0.x, b0.y - h0 - 3, b1.x, b1.y - h1 - 3);
  }
  for (let i = 0; i <= SEG; i += 8) {
    const a = Math.PI * 0.75 + (i / SEG) * Math.PI;
    const h = wallHeight(a) + 14, r = R + 14;
    const p = S(Math.cos(a) * r, Math.sin(a) * r);
    buttress(g, p.x, p.y, h);
  }
  if (isBell) {
    [3.5, 3.95, 4.4, 4.85, 5.3, 5.78].forEach(a => {
      const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), h = wallHeight(a);
      furnaceMouth(g, p.x, p.y, h * 0.55);
      cur.mouths.push({ x: p.x, y: p.y - h * 0.32 });
    });
  } else if (kind === 'crypt') {
    [3.5, 3.95, 4.4, 4.85, 5.3, 5.78].forEach(a => {
      const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), h = wallHeight(a);
      niche(g, p.x, p.y, h * 0.62); cur.candles.push({ x: p.x, y: p.y - h * 0.2 });
    });
  } else {
    // Nișe cu torțe de bronz.
    [3.6, 4.15, 5.3, 5.85].forEach(a => {
      const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), h = wallHeight(a);
      sconce(g, p.x, p.y - h * 0.5); cur.lamps.push({ x: p.x, y: p.y - h * 0.5 - 12 });
    });
  }
  for (let i = 0; i < SEG; i += 8) {
    const a0 = Math.PI * 0.75 + (i / SEG) * Math.PI + 0.02, a1 = Math.PI * 0.75 + ((i + 8) / SEG) * Math.PI - 0.02, r = R + 12;
    const p0 = S(Math.cos(a0) * r, Math.sin(a0) * r), p1 = S(Math.cos(a1) * r, Math.sin(a1) * r);
    swag(g, p0.x, p0.y - wallHeight(a0) + 10, p1.x, p1.y - wallHeight(a1) + 10, 40);
  }
  [3.25, 4.1, 5.0, 5.9].forEach((a, k) => {
    const r = R + 12, p = S(Math.cos(a) * r, Math.sin(a) * r), top = p.y - wallHeight(a) + 6;
    hangChain(g, p.x + 22, top, 50 + k * 14, false);
  });

  g.lineStyle(7, 0x15100d, 1); poly(g, ringPts(R + 6, 0.02, Math.PI * 0.74 - 0.02, 40)); g.strokePath();
  g.lineStyle(7, 0x15100d, 1); poly(g, ringPts(R + 6, Math.PI * 1.76, TAU - 0.02, 40)); g.strokePath();
  g.lineStyle(2, 0x3a2e26, 0.9); poly(g, ringPts(R + 3, 0.02, Math.PI * 0.74 - 0.02, 40)); g.strokePath();
  g.lineStyle(6, 0x0e0a08, 0.9); poly(g, ringPts(R - 2)); g.strokePath();
}

function buttress(g: G, x: number, y: number, h: number) {
  const cold = TH.floor === PAL.cryptFloor;
  g.fillStyle(cold ? 0x07080e : 0x0e0a08, 1); g.fillRect(x - 9, y - h, 18, h);
  g.fillStyle(cold ? 0x3a4060 : 0x2c231d, 1); g.fillRect(x - 9, y - h, 4, h);
  g.fillStyle(cold ? 0x07080e : 0x0e0a08, 1); g.fillRect(x - 13, y - h - 6, 26, 8);
  g.fillStyle(TH.trim, 1); g.fillRect(x - 10, y - h * 0.4, 20, 4); g.fillRect(x - 10, y - h * 0.75, 20, 4);
}

/** Nișă boltită în zidul Criptei, cu oase și un sfeșnic (lumânarea verzuie e desenată în stratul animat). */
function niche(g: G, x: number, y: number, ht: number) {
  const w = 24;
  g.fillStyle(0x04050a, 1);
  g.beginPath(); g.moveTo(x - w, y - 4); g.lineTo(x - w, y - ht * 0.7); g.arc(x, y - ht * 0.7, w, Math.PI, 0, false); g.lineTo(x + w, y - 4); g.closePath(); g.fillPath();
  g.fillStyle(0x10131f, 1);
  g.beginPath(); g.moveTo(x - w + 5, y - 4); g.lineTo(x - w + 5, y - ht * 0.7); g.arc(x, y - ht * 0.7, w - 5, Math.PI, 0, false); g.lineTo(x + w - 5, y - 4); g.closePath(); g.fillPath();
  g.lineStyle(3, 0x4a4f6e, 1); g.beginPath(); g.arc(x, y - ht * 0.7, w + 2, Math.PI, 0, false); g.strokePath();
  // Cranii și oase în nișă.
  g.fillStyle(PAL.boneDark, 1); g.fillCircle(x - 8, y - 12, 6); g.fillCircle(x + 7, y - 10, 5);
  g.fillStyle(PAL.bone, 1); g.fillCircle(x - 8, y - 13, 5); g.fillCircle(x + 7, y - 11, 4);
  g.fillStyle(0x05060a, 1); g.fillRect(x - 11, y - 14, 3, 3); g.fillRect(x - 6, y - 14, 3, 3); g.fillRect(x + 4, y - 12, 2.5, 2.5); g.fillRect(x + 8, y - 12, 2.5, 2.5);
  g.lineStyle(3, PAL.bone, 1); g.lineBetween(x - 16, y - 4, x + 14, y - 6);
}

function furnaceMouth(g: G, x: number, y: number, ht: number) {
  const w = 26;
  g.fillStyle(0x050302, 1);
  g.beginPath(); g.moveTo(x - w, y - 4); g.lineTo(x - w, y - ht * 0.7); g.arc(x, y - ht * 0.7, w, Math.PI, 0, false); g.lineTo(x + w, y - 4); g.closePath(); g.fillPath();
  g.fillStyle(0x7a2e0c, 1);
  g.beginPath(); g.moveTo(x - w + 6, y - 4); g.lineTo(x - w + 6, y - ht * 0.7); g.arc(x, y - ht * 0.7, w - 6, Math.PI, 0, false); g.lineTo(x + w - 6, y - 4); g.closePath(); g.fillPath();
  g.lineStyle(3, 0x24190f, 1); g.strokeRect(x - w - 3, y - 3, w * 2 + 6, 5);
}

function sconce(g: G, x: number, y: number) {
  g.fillStyle(0x0a0706, 1); g.fillRect(x - 3, y - 2, 6, 22);
  g.fillStyle(PAL.bronzeDark, 1); g.fillRect(x - 2, y, 4, 20);
  g.fillStyle(0x0a0706, 1); g.fillTriangle(x - 10, y - 8, x + 10, y - 8, x, y + 6);
  g.fillStyle(PAL.bronze, 1); g.fillTriangle(x - 8, y - 8, x + 8, y - 8, x, y + 3);
}

// ------------------------------------------------------------------------------------------------- dreptunghiuri
function wallRun(g: G, a: Vec, b: Vec, H: number, seed: number) {
  const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.round(L / 70));
  for (let i = 0; i < n; i++) {
    const p0 = S(lerp(a.x, b.x, i / n), lerp(a.y, b.y, i / n)), p1 = S(lerp(a.x, b.x, (i + 1) / n), lerp(a.y, b.y, (i + 1) / n));
    const sh = 0.25 + 0.5 * hash(i, seed);
    g.fillStyle(mix(TH.wall, TH.wallLight, sh), 1);
    g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.lineTo(p1.x, p1.y - H); g.lineTo(p0.x, p0.y - H); g.closePath(); g.fillPath();
    g.lineStyle(1, TH.brick, 0.85);
    const courses = 7;
    for (let k = 1; k < courses; k++) {
      const f = k / courses;
      g.lineBetween(p0.x, p0.y - H * f, p1.x, p1.y - H * f);
      if ((i + k) % 2 === 0) g.lineBetween(lerp(p0.x, p1.x, 0.5), lerp(p0.y, p1.y, 0.5) - H * f, lerp(p0.x, p1.x, 0.5), lerp(p0.y, p1.y, 0.5) - H * (k + 1) / courses);
    }
    g.lineStyle(4, TH.soot, 1); g.lineBetween(p0.x, p0.y - H, p1.x, p1.y - H);
    g.lineStyle(1.5, TH.trim, 0.7); g.lineBetween(p0.x, p0.y - H - 3, p1.x, p1.y - H - 3);
    // Pată de funingine la baza zidului.
    g.fillStyle(0x000000, 0.18); g.fillRect(Math.min(p0.x, p1.x), Math.min(p0.y, p1.y) - 16, Math.abs(p1.x - p0.x), 16 + Math.abs(p1.y - p0.y));
  }
}

function drawRectRoom(g: G, geom: RoomGeom, hw: number, hh: number, kind: RoomKind) {
  const ex = 60;
  g.fillStyle(TH.soot, 1); worldPoly(g, [{ x: -hw - ex, y: -hh - ex }, { x: hw + ex, y: -hh - ex }, { x: hw + ex, y: hh + ex }, { x: -hw - ex, y: hh + ex }]); g.fillPath();

  // Fața exterioară a parapetului din față (laturile x = hw și y = hh).
  const face = (a: Vec, b: Vec, seed: number) => {
    const n = Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 60);
    for (let i = 0; i < n; i++) {
      const p0 = S(lerp(a.x, b.x, i / n), lerp(a.y, b.y, i / n)), p1 = S(lerp(a.x, b.x, (i + 1) / n), lerp(a.y, b.y, (i + 1) / n));
      g.fillStyle((i + seed) % 2 ? 0x1a1411 : 0x211a16, 1);
      g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.lineTo(p1.x, p1.y + 26); g.lineTo(p0.x, p0.y + 26); g.closePath(); g.fillPath();
    }
  };
  face({ x: hw + 12, y: -hh }, { x: hw + 12, y: hh + 12 }, 0);
  face({ x: -hw, y: hh + 12 }, { x: hw + 12, y: hh + 12 }, 1);

  // Podea.
  g.fillStyle(TH.floor, 1); worldPoly(g, [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }]); g.fillPath();
  const T = 60, c = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  const nx = Math.ceil(hw / T), ny = Math.ceil(hh / T);
  for (let ix = -nx; ix < nx; ix++) {
    for (let iy = -ny; iy < ny; iy++) {
      const x0 = ix * T, y0 = iy * T, h = hash(ix, iy);
      const xa = c(x0 + 1.5, hw), xb = c(x0 + T - 1.5, hw), ya = c(y0 + 1.5, hh), yb = c(y0 + T - 1.5, hh);
      if (xb - xa < 4 || yb - ya < 4) continue;
      let col = h < 0.35 ? TH.floorAlt : TH.floor;
      if (kind === 'chains' && Math.abs(y0 + T / 2) < 100) col = mix(col, 0x1b1512, 0.35);
      if (kind === 'furnaces') col = mix(col, 0x120e0c, Math.max(0, 0.5 - (y0 + hh) / (hh * 2.4)));
      g.fillStyle(col, 1); worldPoly(g, [{ x: xa, y: ya }, { x: xb, y: ya }, { x: xb, y: yb }, { x: xa, y: yb }]); g.fillPath();
      if (h > 0.82) { const p = S(x0 + T * 0.5, y0 + T * 0.5); g.fillStyle(0x000000, 0.22); g.fillEllipse(p.x, p.y, 70 * h, 32 * h); }
    }
  }
  g.lineStyle(1.5, TH.floorLine, 0.8);
  for (let x = -nx * T; x <= nx * T; x += T) if (Math.abs(x) <= hw) { const a = S(x, -hh), b = S(x, hh); g.lineBetween(a.x, a.y, b.x, b.y); }
  for (let y = -ny * T; y <= ny * T; y += T) if (Math.abs(y) <= hh) { const a = S(-hw, y), b = S(hw, y); g.lineBetween(a.x, a.y, b.x, b.y); }

  if (kind === 'hub') drawHubFloor(g);
  if (kind === 'crypt') {
    // Dale crăpate, oase risipite, o dungă de rune reci spre adâncime.
    g.fillStyle(0x07080e, 0.5); worldPoly(g, [{ x: -hw + 30, y: -22 }, { x: hw - 30, y: -22 }, { x: hw - 30, y: 22 }, { x: -hw + 30, y: 22 }]); g.fillPath();
    for (let x = -hw + 60; x < hw - 40; x += 52) { const p = S(x, 0), q = S(x + 18, 0); g.lineStyle(2, 0x8e96c8, 0.35); g.lineBetween(p.x, p.y - 2, q.x, q.y + 2); g.lineStyle(1.5, 0x8e96c8, 0.2); g.strokeEllipse(p.x + 9, p.y, 18, 9); }
    for (let k = 0; k < 14; k++) {
      const pts: Vec[] = []; let x = -hw + 60 + hash(k, 11) * (hw * 2 - 120), y = -hh + 40 + hash(k, 12) * (hh * 2 - 80);
      for (let i = 0; i < 4; i++) { pts.push({ x, y }); x += (hash(k, i + 20) - 0.5) * 80; y += (hash(k, i + 30) - 0.5) * 60; }
      const sp = pts.map(p => S(p.x, p.y));
      g.lineStyle(2.5, 0x07080e, 0.7); g.beginPath(); sp.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.strokePath();
    }
    for (let k = 0; k < 16; k++) { // oase
      const s = S(-hw + 50 + hash(k, 41) * (hw * 2 - 100), -hh + 50 + hash(k, 42) * (hh * 2 - 100)), a = hash(k, 43) * 3;
      g.lineStyle(4, 0x05060a, 0.6); g.lineBetween(s.x - 9 * Math.cos(a), s.y - 4 * Math.sin(a), s.x + 9 * Math.cos(a), s.y + 4 * Math.sin(a));
      g.lineStyle(2.4, PAL.bone, 0.75); g.lineBetween(s.x - 9 * Math.cos(a), s.y - 4 * Math.sin(a), s.x + 9 * Math.cos(a), s.y + 4 * Math.sin(a));
      if (k % 4 === 0) { g.fillStyle(0x05060a, 0.7); g.fillCircle(s.x + 3, s.y + 2, 6); g.fillStyle(PAL.bone, 0.85); g.fillCircle(s.x + 3, s.y + 1, 4.5); }
    }
  }
  if (kind === 'chains') {
    // Cărare de fier: plăci cu nituri de la intrare spre poartă, și lanțuri târâte pe podea.
    g.fillStyle(0x0c0908, 0.8); worldPoly(g, [{ x: -hw + 30, y: -26 }, { x: hw - 30, y: -26 }, { x: hw - 30, y: 26 }, { x: -hw + 30, y: 26 }]); g.fillPath();
    g.lineStyle(2, PAL.bronzeDark, 0.9); const a = S(-hw + 30, -26), b = S(hw - 30, -26), d = S(-hw + 30, 26), e = S(hw - 30, 26);
    g.lineBetween(a.x, a.y, b.x, b.y); g.lineBetween(d.x, d.y, e.x, e.y);
    for (let x = -hw + 50; x < hw - 40; x += 46) {
      const p = S(x, 0); g.fillStyle(PAL.bronzeDark, 0.8); g.fillEllipse(p.x, p.y, 7, 4);
      g.lineStyle(1, 0x000000, 0.6); const u = S(x, -26), v = S(x, 26); g.lineBetween(u.x, u.y, v.x, v.y);
    }
    for (const [x0, y0, x1, y1] of [[-500, 150, -280, 210], [200, -230, 420, -170], [-100, 200, 80, 240]]) {
      const p0 = S(x0, y0), p1 = S(x1, y1);
      swag(g, p0.x, p0.y, p1.x, p1.y, 6, 0x3a2f26, 0.9);
    }
  } else if (kind === 'furnaces') {
    // Crăpături incandescente în podea (mate; nu sunt periculoase).
    for (let k = 0; k < 9; k++) {
      const pts: Vec[] = [];
      let x = -hw + 80 + hash(k, 1) * (hw * 2 - 160), y = -hh + 60 + hash(k, 2) * hh * 1.5;
      for (let i = 0; i < 6; i++) { pts.push({ x, y }); x += (hash(k, i + 5) - 0.5) * 110; y += (hash(k, i + 9) - 0.3) * 70; x = c(x, hw - 40); y = c(y, hh - 40); }
      cur.seams.push(pts);
      const sp = pts.map(p => S(p.x, p.y));
      g.lineStyle(7, 0x0c0908, 0.55); g.beginPath(); sp.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.strokePath();
      g.lineStyle(3, 0x6e2f10, 0.6); g.beginPath(); sp.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.strokePath();
      g.lineStyle(1.5, PAL.lava, 0.45); g.beginPath(); sp.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.strokePath();
    }
  }

  // Zidurile din spate: x = -hw și y = -hh (două laturi înalte).
  const H = kind === 'furnaces' ? 190 : 165, o = 12;
  const A0 = { x: -hw - o, y: -hh - o }, A1 = { x: -hw - o, y: hh }, B1 = { x: hw, y: -hh - o };
  wallRun(g, A0, A1, H, 3); wallRun(g, A0, B1, H, 7);
  const bt = (p: Vec) => { const s = S(p.x, p.y); buttress(g, s.x, s.y, H + 14); };
  for (let y = -hh - o; y <= hh + 1; y += 190) bt({ x: -hw - o, y });
  for (let x = -hw - o + 190; x <= hw + 1; x += 190) bt({ x, y: -hh - o });
  bt({ x: -hw - o, y: hh }); bt({ x: hw, y: -hh - o });

  if (kind === 'furnaces') {
    for (const ob of geom.obstacles) if (ob.kind === 'furnace' && ob.pos.y < -hh + 160) {
      const p = S(ob.pos.x, -hh - o);
      furnaceMouth(g, p.x, p.y, 120); cur.mouths.push({ x: p.x, y: p.y - 40 });
      g.fillStyle(0x0a0706, 1); g.fillRect(p.x - 12, p.y - H - 40, 24, 46); // coș
    }
  } else if (kind === 'crypt') {
    // Nișe boltite în zidurile din spate, cu oase și lumânări verzui; arcade de piatră rece între contraforți.
    for (let y = -hh + 95; y < hh - 60; y += 190) { const p = S(-hw - o, y); niche(g, p.x, p.y, H * 0.62); cur.candles.push({ x: p.x, y: p.y - 26 }); }
    for (let x = -hw + 190 - o + 95; x < hw - 60; x += 190) { const p = S(x, -hh - o); niche(g, p.x, p.y, H * 0.62); cur.candles.push({ x: p.x, y: p.y - 26 }); }
    for (let x = -hw + 190 - o; x < hw - 100; x += 190) {
      const p0 = S(x, -hh - o), p1 = S(x + 190, -hh - o);
      g.lineStyle(5, 0x07080e, 1); g.beginPath(); g.moveTo(p0.x, p0.y - H + 6); g.lineTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - H + 40); g.lineTo(p1.x, p1.y - H + 6); g.strokePath();
      g.lineStyle(1.5, 0x4a4f6e, 0.9); g.beginPath(); g.moveTo(p0.x, p0.y - H + 3); g.lineTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - H + 37); g.lineTo(p1.x, p1.y - H + 3); g.strokePath();
    }
  } else if (kind === 'hub') {
    // Piața: lanțuri între contraforți (ca în turnătorie), lămpi de bronz pe zid.
    for (let x = -hw + 190 - o; x < hw - 100; x += 190) {
      const p0 = S(x, -hh - o), p1 = S(x + 190, -hh - o);
      if (x + 190 <= hw + 1) swag(g, p0.x, p0.y - H + 12, p1.x, p1.y - H + 12, 46, PAL.chainDeco, 1.25);
    }
    for (let y = -hh + 190 - o; y < hh - 100; y += 190) {
      const p0 = S(-hw - o, y), p1 = S(-hw - o, y + 190);
      swag(g, p0.x, p0.y - H + 12, p1.x, p1.y - H + 12, 46, PAL.chainDeco, 1.25);
    }
    for (const q of [{ x: -hw * 0.6, y: -hh - o }, { x: hw * 0.1, y: -hh - o }, { x: hw * 0.7, y: -hh - o }, { x: -hw - o, y: -hh * 0.55 }, { x: -hw - o, y: hh * 0.3 }]) {
      const s = S(q.x, q.y); sconce(g, s.x, s.y - H * 0.45); cur.lamps.push({ x: s.x, y: s.y - H * 0.45 - 12 });
    }
  } else {
    // Lanțuri suspendate între contraforți, cârlige și două lămpi.
    for (let x = -hw + 190 - o; x < hw - 100; x += 190) {
      const p0 = S(x, -hh - o), p1 = S(x + 190, -hh - o);
      if (x + 190 <= hw + 1) swag(g, p0.x, p0.y - H + 12, p1.x, p1.y - H + 12, 46, PAL.chainDeco, 1.25);
      hangChain(g, (p0.x + p1.x) / 2, p0.y - H + 20 + 30, 40 + hash(x, 1) * 60, true);
    }
    for (let y = -hh + 190 - o; y < hh - 100; y += 190) {
      const p0 = S(-hw - o, y), p1 = S(-hw - o, y + 190);
      swag(g, p0.x, p0.y - H + 12, p1.x, p1.y - H + 12, 46, PAL.chainDeco, 1.25);
      hangChain(g, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2 - H + 40, 50 + hash(y, 2) * 70, true);
    }
    for (const q of [{ x: -hw * 0.45, y: -hh - o }, { x: hw * 0.35, y: -hh - o }, { x: -hw - o, y: -hh * 0.2 }]) {
      const s = S(q.x, q.y); sconce(g, s.x, s.y - H * 0.45); cur.lamps.push({ x: s.x, y: s.y - H * 0.45 - 12 });
    }
  }

  // Parapet jos în față + margine întunecată.
  const edge = (a: Vec, b: Vec, w: number, col: number, al: number) => { const p = S(a.x, a.y), q = S(b.x, b.y); g.lineStyle(w, col, al); g.lineBetween(p.x, p.y, q.x, q.y); };
  edge({ x: hw + 6, y: -hh }, { x: hw + 6, y: hh + 6 }, 7, 0x15100d, 1); edge({ x: -hw, y: hh + 6 }, { x: hw + 6, y: hh + 6 }, 7, 0x15100d, 1);
  edge({ x: hw + 3, y: -hh }, { x: hw + 3, y: hh + 3 }, 2, 0x3a2e26, 0.9); edge({ x: -hw, y: hh + 3 }, { x: hw + 3, y: hh + 3 }, 2, 0x3a2e26, 0.9);
  g.lineStyle(6, 0x0e0a08, 0.9); worldPoly(g, [{ x: -hw + 2, y: -hh + 2 }, { x: hw - 2, y: -hh + 2 }, { x: hw - 2, y: hh - 2 }, { x: -hw + 2, y: hh - 2 }]); g.strokePath();
}

/** Strălucire animată (strat aditiv): guri de cuptor, lămpi, scântei pe canale, rune. */
export function drawAnim(g: G, time: number) {
  cur.mouths.forEach((p, i) => {
    const f = 0.75 + 0.25 * Math.sin(time * 5 + i * 1.7) + 0.1 * Math.sin(time * 13 + i);
    g.fillStyle(0xff7a1a, 0.10 * f); g.fillEllipse(p.x, p.y + 10, 150, 90);
    g.fillStyle(0xffa23a, 0.14 * f); g.fillEllipse(p.x, p.y + 6, 62, 70);
    g.fillStyle(0xffd27a, 0.18 * f); g.fillEllipse(p.x, p.y + 12, 26, 34);
  });
  cur.candles.forEach((p, i) => {
    const f = 0.7 + 0.3 * Math.sin(time * 6.5 + i * 2.1) + 0.12 * Math.sin(time * 17 + i * 3);
    g.fillStyle(PAL.candle, 0.08 * f); g.fillEllipse(p.x, p.y + 4, 130, 90);
    g.fillStyle(PAL.candle, 0.3 * f); g.fillCircle(p.x, p.y, 6);
    g.fillStyle(0xffffff, 0.35 * f); g.fillCircle(p.x, p.y, 2.5);
  });
  cur.lamps.forEach((p, i) => {
    const f = 0.8 + 0.2 * Math.sin(time * 7 + i * 2.3) + 0.08 * Math.sin(time * 19 + i);
    g.fillStyle(0xff9a2a, 0.12 * f); g.fillEllipse(p.x, p.y + 6, 120, 80);
    g.fillStyle(0xffc060, 0.35 * f); g.fillCircle(p.x, p.y + 6, 7);
  });
  for (const ch of cur.channels) {
    const n = ch.pts.length;
    for (let k = 0; k < 3; k++) {
      const t = ((((time * 0.09 + k / 3 + ch.pts[0].x * 0.001) % 1) + 1) % 1);
      const f = t * (n - 1), i = Math.floor(f), fr = f - i;
      const a = ch.pts[i], b = ch.pts[Math.min(i + 1, n - 1)];
      const s = S(a.x + (b.x - a.x) * fr, a.y + (b.y - a.y) * fr);
      g.fillStyle(0xffd27a, 0.35); g.fillEllipse(s.x, s.y, 22, 10);
    }
  }
  cur.seams.forEach((pts, k) => {
    const f = 0.5 + 0.5 * Math.sin(time * 1.6 + k * 1.3);
    const p = S(pts[Math.floor(time * 0.7 + k) % pts.length].x, pts[Math.floor(time * 0.7 + k) % pts.length].y);
    g.fillStyle(0xff8a2a, 0.08 + 0.06 * f); g.fillEllipse(p.x, p.y, 120, 56);
  });
  if (cur.kind === 'bell') {
    const pulse = 0.85 + 0.15 * Math.sin(time * 2.2);
    g.fillStyle(0xff7a1a, 0.06 * pulse); g.fillEllipse(0, 0, 360, 180);
  }
  if (cur.kind === 'altar' && cur.altar) {
    const c = cur.altar, p = 0.6 + 0.4 * Math.sin(time * 2.4);
    for (const r of [104, 70]) {
      g.lineStyle(5, PAL.bronzeHot, 0.2 * p);
      g.beginPath();
      for (let i = 0; i <= 48; i++) { const an = (i / 48) * TAU, s = S(c.x + Math.cos(an) * r, c.y + Math.sin(an) * r); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); }
      g.strokePath();
    }
    for (let i = 0; i < 28; i++) {
      const an = (i / 28) * TAU, r = cur.R - 56, s = S(Math.cos(an) * r, Math.sin(an) * r);
      const f = 0.5 + 0.5 * Math.sin(time * 2 + i * 0.9);
      g.fillStyle(PAL.bronzeHot, 0.2 * f); g.fillCircle(s.x, s.y, 5);
    }
  }
}
