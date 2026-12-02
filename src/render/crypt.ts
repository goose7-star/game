// Cripta Ecourilor (Iris): siluete pentru Ecou, Clopotar spectral, Cantorul Orb; coloană și conductor. Paleta e rece
// (albastru-violet, os, lumânări verzui) ca să nu se confunde cu turnătoria caldă. Originea = tălpile personajului.
import Phaser from 'phaser';
import { toScreen } from '../iso';
import type { Enemy, Vec } from '../sim/types';
import { PAL } from './palette';
import { sdir, type Pose } from './actors';

type G = Phaser.GameObjects.Graphics;
const TAU = Math.PI * 2;
const begin = (g: G, x: number, y: number, sx = 1, sy = 1) => { g.save(); g.translateCanvas(x, y); g.scaleCanvas(sx, sy); };
const end = (g: G) => g.restore();
const F = (flash: boolean, c: number) => (flash ? 0xffffff : c);
const tgOf = (e: Enemy) => (e.telegraph && 'progress' in e.telegraph ? e.telegraph.progress : 0);

// ------------------------------------------------------------------------------------------------- Ecou
/** Ecou: umbră ruptă, înaltă și îngustă, fără picioare (coada se destramă), craniu palid, ochi reci; atacul îi deschide gura roșie. */
export function drawEcho(g: G, e: Enemy, p: Pose, clone = false) {
  const tg = tgOf(e), k = clone ? 0.72 : 1;
  begin(g, p.x, p.y, p.sx * k * (1 + tg * 0.1), p.sy * k * (1 - tg * 0.14));
  const flash = p.flash, bob = Math.sin(p.t * 3 + e.id) * 2.5, f = sdir(e.facing);
  const body = F(flash, 0x6e78a6), hi = F(flash, 0xc4ccf0), dark = 0x0a0c18;
  // Coada destrămată (zdrențe care ondulează).
  const hem: [number, number][] = [];
  for (let i = 0; i <= 6; i++) hem.push([-14 + i * (28 / 6) - f.x * 3, -2 + (i % 2 ? 5 : -2) + Math.sin(p.t * 4 + i + e.id) * 3]);
  g.fillStyle(dark, 1); g.beginPath(); g.moveTo(-12, -40 + bob); g.lineTo(12, -40 + bob); hem.slice().reverse().forEach(([x, y]) => g.lineTo(x + (x > 0 ? 3 : -3), y + 2)); g.closePath(); g.fillPath();
  g.fillStyle(body, 0.92); g.beginPath(); g.moveTo(-10, -39 + bob); g.lineTo(10, -39 + bob); hem.slice().reverse().forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fillPath();
  g.fillStyle(hi, 0.55); g.beginPath(); g.moveTo(-10, -39 + bob); g.lineTo(-2, -39 + bob); g.lineTo(-6, -4); g.lineTo(-13, -3); g.closePath(); g.fillPath();
  // Coaste vizibile.
  g.lineStyle(1.6, dark, 0.8); for (let i = 0; i < 3; i++) g.lineBetween(-6, -34 + i * 6 + bob, 6, -33 + i * 6 + bob);
  // Brațe lungi spre direcția de privire.
  const ax = f.x * 18, ay = f.y * 9 + Math.sin(p.t * 5 + e.id) * 2 + tg * -14;
  g.lineStyle(7, dark, 1); g.lineBetween(-8, -36 + bob, -8 + ax, -22 + ay + bob); g.lineBetween(8, -36 + bob, 8 + ax, -20 + ay + bob);
  g.lineStyle(3.5, hi, 1); g.lineBetween(-8, -36 + bob, -8 + ax, -22 + ay + bob); g.lineBetween(8, -36 + bob, 8 + ax, -20 + ay + bob);
  for (const s of [-8, 8]) { g.lineStyle(2, PAL.bone, 1); for (const o of [-3, 0, 3]) g.lineBetween(s + ax, -21 + ay + bob, s + ax + f.x * 6 + o, -19 + ay + f.y * 3 + bob + Math.abs(o)); }
  // Capul: craniu.
  g.fillStyle(dark, 1); g.fillCircle(0, -48 + bob, 11); g.fillStyle(F(flash, PAL.bone), 1); g.fillCircle(0, -48 + bob, 9);
  g.fillStyle(dark, 1); g.fillRect(-5 + f.x * 2, -51 + bob, 4, 5); g.fillRect(1 + f.x * 2, -51 + bob, 4, 5);
  g.fillStyle(flash ? 0xffffff : 0xbfe4ff, 1); g.fillCircle(-3 + f.x * 2, -49 + bob, 1.5); g.fillCircle(3 + f.x * 2, -49 + bob, 1.5);
  g.fillStyle(tg > 0.02 ? PAL.danger : dark, 1); g.fillRect(-4, -42 + bob, 8, 2 + tg * 4);
  end(g);
}

// ------------------------------------------------------------------------------------- Clopotar spectral
/** Clopotar: silueta înaltă cu glugă, felinar-clopot legănat și SCUT frontal (arc de os spre direcția de privire). */
export function drawBellringer(g: G, e: Enemy, p: Pose) {
  const tg = e.telegraph && e.telegraph.kind === 'line' ? e.telegraph.progress : 0;
  begin(g, p.x, p.y, p.sx, p.sy);
  const flash = p.flash, f = sdir(e.facing), bob = Math.sin(p.t * 2.4 + e.id) * 1.4, dark = 0x080a14;
  const robe = F(flash, 0x2b3560), robeHi = F(flash, 0x4a5a98);
  g.fillStyle(dark, 1); g.beginPath(); g.moveTo(-13, -62 + bob); g.lineTo(13, -62 + bob); g.lineTo(22, 0); g.lineTo(-22, 0); g.closePath(); g.fillPath();
  g.fillStyle(robe, 1); g.beginPath(); g.moveTo(-11, -60 + bob); g.lineTo(11, -60 + bob); g.lineTo(19, -2); g.lineTo(-19, -2); g.closePath(); g.fillPath();
  g.fillStyle(robeHi, 1); g.beginPath(); g.moveTo(-11, -60 + bob); g.lineTo(-3, -60 + bob); g.lineTo(-8, -2); g.lineTo(-19, -2); g.closePath(); g.fillPath();
  g.fillStyle(F(flash, PAL.bone), 1); g.fillRect(-14, -30, 28, 3); g.fillRect(-18, -4, 36, 3); // benzi de os
  // Gluga și ochii verzui.
  g.fillStyle(dark, 1); g.beginPath(); g.moveTo(-13, -60 + bob); g.lineTo(0, -92 + bob); g.lineTo(13, -60 + bob); g.lineTo(0, -54 + bob); g.closePath(); g.fillPath();
  g.fillStyle(F(flash, 0x1c2244), 1); g.beginPath(); g.moveTo(-10, -61 + bob); g.lineTo(0, -88 + bob); g.lineTo(10, -61 + bob); g.lineTo(0, -56 + bob); g.closePath(); g.fillPath();
  g.fillStyle(0x03040a, 1); g.fillEllipse(f.x * 2, -66 + bob, 12, 14);
  g.fillStyle(flash ? 0xffffff : PAL.candle, 1); g.fillCircle(-2.5 + f.x * 2, -67 + bob, 1.8); g.fillCircle(2.5 + f.x * 2, -67 + bob, 1.8);
  // Toiag cu clopot care se leagănă (dă de veste atacului).
  const sw = Math.sin(p.t * 5 + e.id) * (0.15 + tg * 0.6), bx = -f.x * 22, by = -92 + bob;
  g.lineStyle(5, dark, 1); g.lineBetween(bx, 0, bx, by); g.lineStyle(2.5, 0x6a5a48, 1); g.lineBetween(bx, 0, bx, by);
  g.save(); g.translateCanvas(bx, by); g.rotateCanvas(sw);
  g.lineStyle(2, 0x6a7090, 1); g.lineBetween(0, 0, 0, 10);
  g.fillStyle(dark, 1); g.fillTriangle(-9, 26, 9, 26, 0, 8); g.fillStyle(flash ? 0xffffff : tg > 0 ? 0xffe9a0 : 0xc8b890, 1); g.fillTriangle(-7, 25, 7, 25, 0, 10); g.fillRect(-8, 24, 16, 3);
  g.restore();
  // Scutul frontal: placă curbă de os și fier, spre privire, cu clopot gravat.
  const sx = f.x * 26, sy = -32 + f.y * 12;
  g.fillStyle(dark, 1); g.fillRoundedRect(sx - 15, sy - 28, 30, 56, 12);
  g.fillStyle(F(flash, 0x5a6490), 1); g.fillRoundedRect(sx - 12.5, sy - 25.5, 25, 51, 10);
  g.fillStyle(F(flash, PAL.bone), 1); g.fillRoundedRect(sx - 12.5, sy - 25.5, 9, 51, 8);
  g.lineStyle(2.5, PAL.candle, 0.85); g.strokeRoundedRect(sx - 12.5, sy - 25.5, 25, 51, 10);
  g.fillStyle(dark, 1); g.fillTriangle(sx - 6, sy + 8, sx + 6, sy + 8, sx, sy - 10); g.fillStyle(PAL.candle, 0.9); g.fillTriangle(sx - 4, sy + 6, sx + 4, sy + 6, sx, sy - 7);
  end(g);
}

// --------------------------------------------------------------------------------------------- Cantor
/** Cantorul Orb: uriaș în robă de dirijor, ochii legați cu pânză cusută, gura deschisă în cântec, brațele ridicate cu o baghetă de os. */
export function drawCantor(g: G, e: Enemy, p: Pose) {
  const tg = tgOf(e);
  begin(g, p.x, p.y, p.sx, p.sy);
  const flash = p.flash, f = sdir(e.facing), dark = 0x080a14, sway = Math.sin(p.t * 2.2) * 2;
  const stunned = e.state === 'stunned' || e.stun > 0;
  const lean = stunned ? 0.14 : 0; g.rotateCanvas(lean * (f.x >= 0 ? 1 : -1));
  const robe = F(flash, 0x2d2a5a), robeHi = F(flash, 0x5a58a0), pearl = F(flash, 0xe4e8ff);
  // Poala robei (plutește, fără picioare).
  g.fillStyle(dark, 1); g.beginPath(); g.moveTo(-34, -96 + sway); g.lineTo(34, -96 + sway); g.lineTo(54, 2); g.lineTo(-54, 2); g.closePath(); g.fillPath();
  g.fillStyle(robe, 1); g.beginPath(); g.moveTo(-31, -94 + sway); g.lineTo(31, -94 + sway); g.lineTo(50, -1); g.lineTo(-50, -1); g.closePath(); g.fillPath();
  g.fillStyle(robeHi, 1); g.beginPath(); g.moveTo(-31, -94 + sway); g.lineTo(-8, -94 + sway); g.lineTo(-18, -1); g.lineTo(-50, -1); g.closePath(); g.fillPath();
  for (let i = 0; i < 7; i++) { g.lineStyle(2, dark, 0.5); g.lineBetween(-40 + i * 13, -60, -46 + i * 15, -2); }
  g.fillStyle(pearl, 1); g.fillRect(-52, -8, 104, 4); g.fillRect(-36, -58, 72, 3);
  // Guler înalt, alb (de dirijor) și umeri.
  g.fillStyle(dark, 1); g.beginPath(); g.moveTo(-26, -106 + sway); g.lineTo(26, -106 + sway); g.lineTo(34, -90 + sway); g.lineTo(-34, -90 + sway); g.closePath(); g.fillPath();
  g.fillStyle(pearl, 1); g.beginPath(); g.moveTo(-24, -105 + sway); g.lineTo(24, -105 + sway); g.lineTo(31, -91 + sway); g.lineTo(-31, -91 + sway); g.closePath(); g.fillPath();
  // Capul: chelie palidă, pânză cusută peste ochi, gură deschisă.
  g.fillStyle(dark, 1); g.fillEllipse(0, -128 + sway, 34, 40); g.fillStyle(F(flash, 0xcfc8d8), 1); g.fillEllipse(0, -128 + sway, 30, 36);
  g.fillStyle(F(flash, pearl), 1); g.fillRect(-15, -136 + sway, 30, 9); g.lineStyle(1.5, dark, 1); for (let i = -12; i <= 12; i += 6) g.lineBetween(i, -137 + sway, i + 3, -127 + sway);
  const open = 0.5 + 0.5 * Math.sin(p.t * 6) * (stunned ? 0.2 : 1) + tg * 0.6;
  g.fillStyle(0x03040a, 1); g.fillEllipse(f.x * 2, -114 + sway, 11, 6 + 9 * open);
  g.fillStyle(tg > 0.02 ? PAL.danger : 0x4a0a20, 0.9); g.fillEllipse(f.x * 2, -112 + sway, 6, 3 + 6 * open);
  // Brațe ridicate; bagheta de os.
  const arm = (s: number, ph: number) => {
    const ex = s * (46 + Math.sin(p.t * 3 + ph) * 4), ey = -128 - 10 * Math.sin(p.t * 3 + ph) - tg * 20;
    g.lineStyle(13, dark, 1); g.lineBetween(s * 26, -100 + sway, ex, ey); g.lineStyle(8, robe, 1); g.lineBetween(s * 26, -100 + sway, ex, ey);
    g.fillStyle(dark, 1); g.fillCircle(ex, ey, 8); g.fillStyle(0xcfc8d8, 1); g.fillCircle(ex, ey, 6);
    return { x: ex, y: ey };
  };
  const l = arm(-1, 0), r = arm(1, 2);
  g.lineStyle(5, dark, 1); g.lineBetween(r.x, r.y, r.x + 16, r.y - 40); g.lineStyle(2.5, PAL.bone, 1); g.lineBetween(r.x, r.y, r.x + 16, r.y - 40);
  g.fillStyle(PAL.echo, 0.9); g.fillCircle(r.x + 16, r.y - 40, 3.5);
  void l;
  end(g);
}

// ------------------------------------------------------------------------------------------ obstacole
/** Coloană de criptă: piatră rece, craniu sculptat, lumânare verzuie la bază. */
export function drawCryptPillar(g: G, x: number, y: number, r: number, a: number, time: number) {
  const hw = r * Math.SQRT2, H = Math.max(40, Math.min(160, r * 4.4));
  g.fillStyle(0x000000, 0.45 * a); g.fillEllipse(x, y, hw * 2.6, hw * 1.3);
  g.fillStyle(0x06070d, a); g.fillEllipse(x, y, hw * 2.3, hw * 1.15); g.fillStyle(0x2c3048, a); g.fillEllipse(x, y - 1, hw * 2.1, hw * 1.05);
  const top = y - H;
  g.fillStyle(0x06070d, a); g.fillRect(x - hw - 2, top, hw * 2 + 4, H);
  g.fillStyle(0x3c4262, a); g.fillRect(x - hw, top, hw * 2, H);
  g.fillStyle(0x5a6288, a); g.fillRect(x - hw, top, hw * 0.45, H);
  g.fillStyle(0x151828, a * 0.8); g.fillRect(x + hw * 0.35, top, hw * 0.65, H);
  g.lineStyle(1, 0x080a12, 0.9 * a); for (let k = 1; k < 8; k++) g.lineBetween(x - hw, y - (H * k) / 8, x + hw, y - (H * k) / 8);
  g.fillStyle(0x06070d, a); g.fillRect(x - hw - 6, top - 9, hw * 2 + 12, 14); g.fillStyle(0x6a7298, a); g.fillRect(x - hw - 4, top - 8, hw * 2 + 8, 6);
  g.fillStyle(0x06070d, a); g.fillRect(x - hw - 5, y - 10, hw * 2 + 10, 12); g.fillStyle(0x4a5278, a); g.fillRect(x - hw - 3, y - 9, hw * 2 + 6, 6);
  // Craniu sculptat.
  const sy = top + H * 0.35; g.fillStyle(0x0a0b14, a); g.fillCircle(x, sy, 8); g.fillStyle(PAL.bone, a); g.fillCircle(x, sy, 6.5);
  g.fillStyle(0x0a0b14, a); g.fillCircle(x - 2.5, sy - 1, 1.8); g.fillCircle(x + 2.5, sy - 1, 1.8);
  // Lumânarea de la bază.
  const f = 0.7 + 0.3 * Math.sin(time * 9 + x), cx = x + hw + 8, cy = y - 2;
  g.fillStyle(0xcfc8b0, a); g.fillRect(cx - 2, cy - 10, 4, 10); g.fillStyle(PAL.candle, a); g.fillTriangle(cx - 3, cy - 10, cx + 3, cy - 10, cx, cy - 10 - 9 * f);
}

/** Conductor (obstacol 'conductor'): soclu de piatră, tijă de fier cu bobine de bronz, vârf care scânteiază violet. `charged` 0..1. */
export function drawConductor(g: G, gl: G, x: number, y: number, r: number, time: number, charged: number) {
  const hw = r * Math.SQRT2 * 0.8, H = 150;
  g.fillStyle(0x000000, 0.45); g.fillEllipse(x, y, hw * 3, hw * 1.5);
  g.fillStyle(0x06070d, 1); g.fillEllipse(x, y, hw * 2.6, hw * 1.3); g.fillStyle(0x30354e, 1); g.fillEllipse(x, y - 1, hw * 2.4, hw * 1.2);
  g.fillStyle(0x06070d, 1); g.fillRect(x - hw - 2, y - 30, hw * 2 + 4, 30); g.fillStyle(0x464d70, 1); g.fillRect(x - hw, y - 30, hw * 2, 30); g.fillStyle(0x68709a, 1); g.fillRect(x - hw, y - 30, hw * 0.5, 30);
  g.fillStyle(0x06070d, 1); g.fillEllipse(x, y - 30, hw * 2 + 4, hw + 2); g.fillStyle(0x5a6288, 1); g.fillEllipse(x, y - 30, hw * 2, hw);
  g.lineStyle(7, 0x06070d, 1); g.lineBetween(x, y - 30, x, y - H); g.lineStyle(3.5, 0x9aa2c8, 1); g.lineBetween(x, y - 30, x, y - H); g.lineStyle(1.5, 0xffffff, 0.8); g.lineBetween(x - 1, y - 30, x - 1, y - H);
  for (let i = 0; i < 4; i++) { const cy = y - 50 - i * 18; g.lineStyle(5, 0x06070d, 1); g.strokeEllipse(x, cy, 26 - i * 3, 11 - i); g.lineStyle(2.5, PAL.bronze, 1); g.strokeEllipse(x, cy, 26 - i * 3, 11 - i); }
  const f = 0.55 + 0.45 * Math.sin(time * 5 + x) , k = 0.25 + 0.75 * charged;
  g.fillStyle(0x06070d, 1); g.fillTriangle(x - 5, y - H + 6, x + 5, y - H + 6, x, y - H - 18); g.fillStyle(PAL.stormHot, 1); g.fillTriangle(x - 3, y - H + 4, x + 3, y - H + 4, x, y - H - 14);
  gl.fillStyle(PAL.storm, (0.18 + 0.2 * f) * k); gl.fillCircle(x, y - H, 22 + 10 * charged);
  gl.fillStyle(0xffffff, 0.35 * k * f); gl.fillCircle(x, y - H - 6, 5);
  if (charged > 0.05) for (let i = 0; i < 3; i++) { const a = time * 9 + i * 2.1, l = 10 + 14 * charged; gl.lineStyle(2, PAL.stormHot, 0.8 * charged); gl.lineBetween(x, y - H - 6, x + Math.cos(a) * l, y - H - 6 + Math.sin(a * 1.3) * l * 0.7); }
  gl.fillStyle(PAL.storm, 0.1 * k); gl.fillEllipse(x, y, hw * 5, hw * 2.4);
  void toScreen; void TAU;
}

export type { Vec };
