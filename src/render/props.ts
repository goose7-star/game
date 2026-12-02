// Obstacole și porți (Iris): stâlpi, cuptoare, altar, poarta de trecere. Se desenează în straturile actorilor, sortate pe adâncime.
// Originea = centrul bazei (coordonate ecran). `a` = opacitate (stâlpii devin semitransparenți când acoperă ceva).
import Phaser from 'phaser';
import { PAL } from './palette';

type G = Phaser.GameObjects.Graphics;
const SQ2 = Math.SQRT2;
const TAU = Math.PI * 2;

export function drawPillar(g: G, x: number, y: number, r: number, a: number) {
  const hw = r * SQ2, H = Math.max(26, Math.min(150, r * 4.2)), broken = r < 30;
  g.fillStyle(0x000000, 0.4 * a); g.fillEllipse(x, y, hw * 2.5, hw * 1.25);
  g.fillStyle(0x0a0706, a); g.fillEllipse(x, y, hw * 2.2, hw * 1.1);
  g.fillStyle(0x2a211c, a); g.fillEllipse(x, y - 1, hw * 2.0, hw * 1.0);
  const top = y - H;
  // Fusul stâlpului: flanc luminat stânga, umbră dreapta.
  g.fillStyle(0x0a0706, a); g.fillRect(x - hw - 2, top, hw * 2 + 4, H);
  g.fillStyle(0x4a3c32, a); g.fillRect(x - hw, top, hw * 2, H);
  g.fillStyle(0x6a584a, a); g.fillRect(x - hw, top, hw * 0.45, H);
  g.fillStyle(0x24190f, a * 0.8); g.fillRect(x + hw * 0.35, top, hw * 0.65, H);
  g.fillStyle(0x0a0706, a); g.fillEllipse(x, y, hw * 2, hw);
  g.fillStyle(0x4a3c32, a); g.fillRect(x - hw, y - 4, hw * 2, 4);
  if (broken) { // vârf rupt, zimțat
    g.fillStyle(0x0a0706, a); g.fillEllipse(x, top, hw * 2.1, hw * 1.05);
    g.fillStyle(0x7a6a5a, a); g.fillEllipse(x, top, hw * 1.8, hw * 0.9);
    g.fillStyle(0x2a211c, a); g.fillTriangle(x - hw * 0.5, top, x, top - 9, x + hw * 0.4, top);
  } else {
    g.fillStyle(0x0a0706, a); g.fillRect(x - hw - 5, top - 8, hw * 2 + 10, 12);
    g.fillStyle(0x7a6a5a, a); g.fillRect(x - hw - 3, top - 7, hw * 2 + 6, 5);
    g.fillStyle(PAL.bronzeDark, a); g.fillRect(x - hw, y - H * 0.3, hw * 2, 5); g.fillRect(x - hw, y - H * 0.7, hw * 2, 5);
    g.lineStyle(1.5, PAL.bronzeHot, 0.45 * a); g.lineBetween(x - hw, y - H * 0.3, x + hw, y - H * 0.3);
    // Lanț înfășurat.
    g.lineStyle(3, 0x120e0c, a); g.lineBetween(x - hw, y - H * 0.5, x + hw, y - H * 0.42);
    g.lineStyle(1.5, PAL.chainDeco, a); g.lineBetween(x - hw, y - H * 0.5, x + hw, y - H * 0.42);
  }
}

export interface JetView { state: 'idle' | 'warn' | 'fire'; k: number; dx: number; dy: number }

/** Cuptor: bloc de cărămidă cu gură incandescentă spre direcția jetului; gura se aprinde în warn și se albește în fire. */
export function drawFurnace(g: G, gl: G, x: number, y: number, r: number, time: number, jet: JetView | null) {
  const hw = r * SQ2, H = 112;
  g.fillStyle(0x000000, 0.42); g.fillEllipse(x, y, hw * 2.6, hw * 1.3);
  g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y, hw * 2.25, hw * 1.12);
  g.fillStyle(0x2a211c, 1); g.fillEllipse(x, y - 1, hw * 2.05, hw * 1.02);
  g.fillStyle(0x0a0706, 1); g.fillRect(x - hw - 2, y - H, hw * 2 + 4, H);
  g.fillStyle(0x3a2e26, 1); g.fillRect(x - hw, y - H, hw * 2, H);
  g.fillStyle(0x4c3d33, 1); g.fillRect(x - hw, y - H, hw * 0.4, H);
  g.fillStyle(0x1c1511, 0.85); g.fillRect(x + hw * 0.4, y - H, hw * 0.6, H);
  g.lineStyle(1, 0x0f0b09, 0.9);
  for (let k = 1; k < 8; k++) g.lineBetween(x - hw, y - (H * k) / 8, x + hw, y - (H * k) / 8);
  // Benzi de bronz.
  g.fillStyle(PAL.bronzeDark, 1); g.fillRect(x - hw - 1, y - H * 0.18, hw * 2 + 2, 6); g.fillRect(x - hw - 1, y - H * 0.88, hw * 2 + 2, 6);
  // Capac cu coș.
  g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y - H, hw * 2.2, hw * 1.1);
  g.fillStyle(0x15100d, 1); g.fillEllipse(x, y - H, hw * 1.8, hw * 0.9);
  g.fillStyle(0x0a0706, 1); g.fillRect(x - 10, y - H - 34, 20, 34);
  g.fillStyle(0x3a2e26, 1); g.fillRect(x - 8, y - H - 34, 5, 34);
  // Gura: poziționată pe fața spre jet.
  const dl = Math.hypot(jet?.dx ?? 0, jet?.dy ?? 1) || 1;
  const mx = x + ((jet?.dx ?? 0) / dl) * hw * 0.62, my = y - H * 0.42 + ((jet?.dy ?? 1) / dl) * 8;
  const st = jet?.state ?? 'idle', k = jet?.k ?? 0;
  const heat = st === 'fire' ? 1 : st === 'warn' ? 0.45 + 0.55 * k : 0.2 + 0.08 * Math.sin(time * 6 + x);
  g.fillStyle(0x050302, 1); g.fillEllipse(mx, my, 40, 46);
  g.fillStyle(st === 'warn' ? PAL.danger : st === 'fire' ? 0xffb04a : 0x7a2e0c, 1); g.fillEllipse(mx, my + 2, 32 * (0.6 + 0.4 * heat), 38 * (0.6 + 0.4 * heat));
  if (st === 'fire') { g.fillStyle(0xffffff, 1); g.fillEllipse(mx, my + 2, 14, 20); }
  gl.fillStyle(st === 'warn' ? PAL.danger : 0xff7a1a, 0.22 + 0.28 * heat); gl.fillEllipse(mx, my, 110 * (0.6 + 0.4 * heat), 90 * (0.6 + 0.4 * heat));
}

/** Altarul Runelor: soclu de piatră cu bronz și o rună plutitoare; `lit` 0..1 = cât de aprins e (după ce cineva a ales). */
export function drawAltar(g: G, gl: G, x: number, y: number, r: number, time: number, lit: number) {
  const hw = r * SQ2;
  g.fillStyle(0x000000, 0.42); g.fillEllipse(x, y, hw * 2.6, hw * 1.3);
  g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y, hw * 2.3, hw * 1.15);
  g.fillStyle(0x4a3c32, 1); g.fillEllipse(x, y - 2, hw * 2.1, hw * 1.05);
  // Trepte + soclu.
  const slab = (w: number, h0: number, h1: number, c: number, c2: number) => {
    g.fillStyle(0x0a0706, 1); g.fillRect(x - w - 2, y - h1, w * 2 + 4, h1 - h0);
    g.fillStyle(c, 1); g.fillRect(x - w, y - h1, w * 2, h1 - h0);
    g.fillStyle(c2, 1); g.fillRect(x - w, y - h1, w * 0.4, h1 - h0);
    g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y - h1, w * 2 + 4, w + 2); g.fillStyle(c2, 1); g.fillEllipse(x, y - h1, w * 2, w);
  };
  slab(hw * 0.95, 0, 16, 0x3a2e26, 0x5a4a3e);
  slab(hw * 0.7, 16, 44, 0x2c231d, 0x4c3d33);
  g.fillStyle(PAL.bronzeDark, 1); g.fillRect(x - hw * 0.7, y - 34, hw * 1.4, 4);
  g.lineStyle(2, PAL.bronzeHot, 0.6); g.beginPath(); g.arc(x, y - 44, hw * 0.45, 0, TAU); g.strokePath();
  // Rună plutitoare.
  const f = 0.7 + 0.3 * Math.sin(time * 2.6), by = y - 82 + Math.sin(time * 2) * 5, glow = 0.5 + 0.5 * lit;
  gl.fillStyle(PAL.bronzeHot, 0.28 * f * glow); gl.fillEllipse(x, by + 20, 130, 70);
  gl.fillStyle(PAL.relic, 0.16 * f * glow); gl.fillRect(x - 12, by - 200, 24, 200);
  g.fillStyle(0x000000, 1); g.fillTriangle(x, by - 26, x - 15, by, x, by + 26); g.fillTriangle(x, by - 26, x + 15, by, x, by + 26);
  g.fillStyle(PAL.relic, 1); g.fillTriangle(x, by - 22, x - 11, by, x, by + 22);
  g.fillStyle(0xfff3c8, 1); g.fillTriangle(x, by - 22, x + 11, by, x, by + 22);
  g.lineStyle(2, 0x3a1c08, 1); g.lineBetween(x - 4, by - 8, x + 4, by - 2); g.lineBetween(x + 4, by - 2, x - 4, by + 8);
  for (let i = 0; i < 4; i++) { // aur de rune care orbitează
    const an = time * 1.4 + (i * TAU) / 4;
    g.fillStyle(PAL.relic, 0.9); g.fillCircle(x + Math.cos(an) * 30, by + Math.sin(an) * 10, 2.4);
  }
}

export interface GateView { open: boolean; k: number; hold: number; inGate: number; needed: number; radius: number }

/** Poarta: arc de piatră cu grilă de fier. Închisă = grilă coborâtă, lanț; deschisă = grila ridicată, lumină aurie. */
export function drawGate(g: G, gl: G, x: number, y: number, v: GateView, time: number) {
  const W = 64, H = 128, open = v.k; // k: 0 = închisă, 1 = deschisă (animat)
  g.fillStyle(0x000000, 0.4); g.fillEllipse(x, y, W * 2.2, 26);
  // Interiorul (lumină la deschidere).
  g.fillStyle(0x050302, 1); g.fillRect(x - W + 10, y - H + 6, (W - 10) * 2, H - 6);
  if (open > 0.02) {
    const f = 0.8 + 0.2 * Math.sin(time * 5);
    g.fillStyle(mixc(0x1a0f06, 0x7a5a2a, open), 1); g.fillRect(x - W + 10, y - H + 6, (W - 10) * 2, H - 6);
    g.fillStyle(0xffe2a0, 0.35 * open * f); g.fillRect(x - W + 22, y - H + 18, (W - 22) * 2, H - 18);
    gl.fillStyle(PAL.relic, 0.22 * open * f); gl.fillEllipse(x, y - H * 0.4, 190, 140);
    for (let i = 0; i < 4; i++) { gl.fillStyle(PAL.relic, 0.05 * open); gl.fillRect(x - 70 + i * 6, y - 4, 140 - i * 12, 240 - i * 40); }
  }
  // Grila: bare verticale; se ridică (se scurtează) când e deschisă.
  const barTop = y - H + 8, barBot = y - 2 - (H - 30) * open;
  if (barBot > barTop) {
    for (let bx = x - W + 16; bx <= x + W - 16; bx += 11) {
      g.fillStyle(0x0a0706, 1); g.fillRect(bx - 2.5, barTop, 5, barBot - barTop);
      g.fillStyle(0x6b5a48, 1); g.fillRect(bx - 1, barTop, 2, barBot - barTop);
    }
    g.fillStyle(0x0a0706, 1); g.fillRect(x - W + 12, barBot - 5, (W - 12) * 2, 7);
    g.fillStyle(PAL.bronzeDark, 1); g.fillRect(x - W + 12, barBot - 4, (W - 12) * 2, 4);
  }
  if (open < 0.5) { // lanț și lacăt
    g.lineStyle(5, 0x0a0706, 1); g.lineBetween(x - W + 10, y - H * 0.45, x + W - 10, y - H * 0.38);
    g.lineStyle(2.5, PAL.chainDeco, 1); g.lineBetween(x - W + 10, y - H * 0.45, x + W - 10, y - H * 0.38);
    g.fillStyle(0x0a0706, 1); g.fillRoundedRect(x - 9, y - H * 0.42 - 9, 18, 18, 4);
    g.fillStyle(PAL.bronze, 1); g.fillRoundedRect(x - 7, y - H * 0.42 - 7, 14, 14, 3);
  }
  // Stâlpi, buiandrug.
  for (const s of [-1, 1]) {
    const px = x + s * W;
    g.fillStyle(0x0a0706, 1); g.fillRect(px - 14, y - H - 6, 28, H + 6);
    g.fillStyle(0x4a3c32, 1); g.fillRect(px - 12, y - H - 6, 24, H + 6);
    g.fillStyle(s < 0 ? 0x6a584a : 0x24190f, 1); g.fillRect(px - 12, y - H - 6, 8, H + 6);
    g.fillStyle(PAL.bronzeDark, 1); g.fillRect(px - 13, y - H * 0.3, 26, 5); g.fillRect(px - 13, y - H * 0.7, 26, 5);
  }
  g.fillStyle(0x0a0706, 1); g.fillRect(x - W - 18, y - H - 22, (W + 18) * 2, 24);
  g.fillStyle(0x5a4a3e, 1); g.fillRect(x - W - 16, y - H - 20, (W + 16) * 2, 20);
  g.fillStyle(open > 0.5 ? PAL.relic : PAL.bronzeDark, 1); g.fillTriangle(x - 12, y - H - 4, x + 12, y - H - 4, x, y - H - 20);
  // Pioni: câți eroi sunt în zonă / câți trebuie.
  for (let i = 0; i < v.needed; i++) {
    const px = x + (i - (v.needed - 1) / 2) * 20, py = y - H - 36;
    g.fillStyle(0x000000, 1); g.fillCircle(px, py, 8);
    g.fillStyle(i < v.inGate ? PAL.relic : 0x2a211c, 1); g.fillCircle(px, py, 6);
  }
}

const mixc = (c1: number, c2: number, t: number) => {
  const l = (a: number, b: number) => Math.round(a + (b - a) * t);
  return (l((c1 >> 16) & 255, (c2 >> 16) & 255) << 16) | (l((c1 >> 8) & 255, (c2 >> 8) & 255) << 8) | l(c1 & 255, c2 & 255);
};
