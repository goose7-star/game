// Siluete procedurale. Toate funcțiile desenează cu originea în tălpile personajului (y negativ = în sus).
import Phaser from 'phaser';
import { toScreen } from '../iso';
import { CFG } from '../sim/config';
import type { Enemy, Hero, Vec } from '../sim/types';
import { PAL } from './palette';

type G = Phaser.GameObjects.Graphics;

/** Direcția ecran (normalizată) a unei direcții din lume. */
export function sdir(d: Vec): Vec {
  const s = toScreen(d.x, d.y);
  const l = Math.hypot(s.x, s.y) || 1;
  return { x: s.x / l, y: s.y / l };
}

function begin(g: G, x: number, y: number, sx = 1, sy = 1) {
  g.save(); g.translateCanvas(x, y); g.scaleCanvas(sx, sy);
}
const end = (g: G) => g.restore();
const F = (flash: boolean, c: number) => (flash ? 0xffffff : c);

function blob(g: G, x: number, y: number, r: number, col: number, outline = 0x000000) {
  g.fillStyle(outline, 1); g.fillCircle(x, y, r + 2);
  g.fillStyle(col, 1); g.fillCircle(x, y, r);
}

export interface Pose { x: number; y: number; sx: number; sy: number; flash: boolean; t: number; accent?: number; dead?: boolean }

// ---------------------------------------------------------------------------------------------------- Zgură
export function drawGrunt(g: G, e: Enemy, p: Pose) {
  const tg = e.telegraph ? ('progress' in e.telegraph ? e.telegraph.progress : 0) : 0;
  const crouch = tg * 0.18;
  begin(g, p.x, p.y, p.sx * (1 + crouch * 0.6), p.sy * (1 - crouch));
  const wob = Math.sin(p.t * 7 + e.id) * 0.04;
  g.scaleCanvas(1 + wob, 1 - wob);
  const flash = p.flash, body = F(flash, PAL.grunt), hi = F(flash, 0x45382f);
  // Bulgări suprapuși (siluetă de zgură: neregulată, joasă și lată).
  const lumps: [number, number, number][] = [[-9, -11, 11], [9, -12, 12], [0, -22, 11], [-3, -8, 13], [-12, -22, 7], [11, -24, 6]];
  for (const [lx, ly, lr] of lumps) blob(g, lx, ly, lr, body, 0x0a0706);
  for (const [lx, ly, lr] of lumps) { g.fillStyle(hi, 1); g.fillCircle(lx - lr * 0.3, ly - lr * 0.35, lr * 0.45); }
  // Crăpături incandescente.
  const glow = 0.65 + 0.35 * Math.sin(p.t * 5 + e.id) + tg * 0.8;
  const col = flash ? 0xffffff : PAL.gruntCrack;
  g.lineStyle(2.4, col, Math.min(1, glow));
  const j = (e.id * 37) % 5;
  g.beginPath(); g.moveTo(-10, -26 + j); g.lineTo(-4, -17); g.lineTo(-8, -9); g.lineTo(-2, -3); g.strokePath();
  g.beginPath(); g.moveTo(10, -28); g.lineTo(5, -19); g.lineTo(11, -12); g.lineTo(6, -4); g.strokePath();
  g.beginPath(); g.moveTo(-2, -29); g.lineTo(2, -21); g.lineTo(-1, -14); g.strokePath();
  // Ochi.
  const f = sdir(e.facing);
  g.fillStyle(flash ? 0xffffff : 0xffc060, 1);
  g.fillCircle(-4 + f.x * 3, -20 + f.y * 1.5, 2.3); g.fillCircle(4 + f.x * 3, -20 + f.y * 1.5, 2.3);
  end(g);
}

// -------------------------------------------------------------------------------------------------- Nituitor
export function drawRiveter(g: G, e: Enemy, p: Pose) {
  begin(g, p.x, p.y, p.sx, p.sy);
  const flash = p.flash;
  const tg = e.telegraph && e.telegraph.kind === 'line' ? e.telegraph.progress : 0;
  const body = F(flash, PAL.riveter), metal = F(flash, PAL.riveterMetal);
  const f = sdir(e.facing);
  const bob = Math.sin(p.t * 6 + e.id) * 1.2;
  // Picioare subțiri.
  g.fillStyle(0x0a0706, 1); g.fillRect(-9, -26, 6, 26); g.fillRect(3, -26, 6, 26);
  g.fillStyle(metal, 1); g.fillRect(-8, -26, 4, 24); g.fillRect(4, -26, 4, 24);
  g.fillStyle(0x0a0706, 1); g.fillRect(-11, -4, 10, 4); g.fillRect(1, -4, 10, 4);
  // Rezervor din spate (bronz).
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-f.x * 8 - 9, -52 + bob, 18, 26, 5);
  g.fillStyle(F(flash, PAL.bronzeDark), 1); g.fillRoundedRect(-f.x * 8 - 7, -50 + bob, 14, 22, 4);
  // Torso îngust.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-12, -56 + bob, 24, 32, 6);
  g.fillStyle(body, 1); g.fillRoundedRect(-10, -54 + bob, 20, 28, 5);
  g.fillStyle(metal, 1); g.fillRect(-10, -42 + bob, 20, 3);
  g.fillStyle(F(flash, PAL.bronze), 1);
  for (let i = 0; i < 4; i++) g.fillCircle(-7 + i * 4.6, -50 + bob, 1.4);
  // Cască cu vizieră.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-9, -72 + bob, 18, 18, 6);
  g.fillStyle(metal, 1); g.fillRoundedRect(-7.5, -70.5 + bob, 15, 15, 5);
  g.fillStyle(flash ? 0xffffff : (tg > 0 ? PAL.danger : PAL.gruntCrack), 1);
  g.fillRect(-6 + f.x * 2, -65 + bob, 12, 3);
  // Pușca de nituri: spre direcția privirii (pe ecran).
  const ax = f.x * 30, ay = f.y * 15;
  const hx = f.x * 4, hy = -42 + bob;
  g.lineStyle(9, 0x0a0706, 1); g.lineBetween(hx, hy, hx + ax, hy + ay);
  g.lineStyle(6, tg > 0.01 ? PAL.dangerDeep : metal, 1); g.lineBetween(hx, hy, hx + ax, hy + ay);
  g.lineStyle(3, flash ? 0xffffff : (tg > 0 ? PAL.dangerHot : PAL.bronze), 1); g.lineBetween(hx, hy, hx + ax, hy + ay);
  if (tg > 0.01) { // gura țevii se aprinde pe măsură ce se încarcă
    g.fillStyle(PAL.danger, 0.4 + 0.6 * tg); g.fillCircle(hx + ax, hy + ay, 4 + 6 * tg);
    g.fillStyle(0xffffff, tg); g.fillCircle(hx + ax, hy + ay, 2 + 2 * tg);
  }
  end(g);
}

// --------------------------------------------------------------------------------------------------- Manechin
/** Rolul unei entități fixe. Pe client `ai` nu e replicat, deci se deduce din câmpurile vizibile: doar-retur = manechin, viață uriașă = țintă de altar, altfel supapă. */
export function dummyRole(e: Enemy): 'dummy' | 'valve' | 'target' {
  if (e.returnOnly) return 'dummy';
  return e.maxHp > 1000 ? 'target' : 'valve';
}

export function drawDummy(g: G, e: Enemy, p: Pose) {
  const role = dummyRole(e);
  if (role === 'valve') return drawValve(g, e, p);
  if (role === 'target') return drawTarget(g, e, p);
  begin(g, p.x, p.y, p.sx, p.sy);
  const flash = p.flash;
  g.fillStyle(0x0a0706, 1); g.fillRect(-5, -58, 10, 58);
  g.fillStyle(F(flash, 0x6b5a48), 1); g.fillRect(-3, -56, 6, 56);
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-17, -54, 34, 32, 7);
  g.fillStyle(F(flash, 0x8a7458), 1); g.fillRoundedRect(-15, -52, 30, 28, 6);
  g.lineStyle(2, 0x5a4634, 1); g.lineBetween(-12, -44, 12, -32); g.lineBetween(12, -44, -12, -32);
  g.fillStyle(F(flash, 0x6b5a48), 1); g.fillCircle(0, -64, 7);
  // Bandă cyan + glif „doar la retur” (săgeată circulară).
  g.fillStyle(PAL.spearGlow, 0.9); g.fillRect(-15, -40, 30, 3);
  const k = 0.7 + 0.3 * Math.sin(p.t * 4 + e.id);
  g.lineStyle(3, PAL.spearGlow, k);
  g.beginPath(); g.arc(0, -86, 8, -0.4, Math.PI * 1.35, false); g.strokePath();
  g.fillStyle(PAL.spearGlow, k); g.fillTriangle(-9, -93, -1, -96, -3, -86);
  end(g);
}

/** Supapă de cuptor (obiectiv în Cuptoare): țeavă de bronz cu roată și manometru incandescent. */
function drawValve(g: G, e: Enemy, p: Pose) {
  begin(g, p.x, p.y, p.sx, p.sy);
  const fl = p.flash, hot = 0.6 + 0.4 * Math.sin(p.t * 6 + e.id);
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-16, -22, 32, 22, 4);
  g.fillStyle(F(fl, 0x4a3c32), 1); g.fillRoundedRect(-14, -20, 28, 18, 3);
  g.fillStyle(0x0a0706, 1); g.fillRect(-8, -56, 16, 36);
  g.fillStyle(F(fl, PAL.bronzeDark), 1); g.fillRect(-6, -54, 12, 34);
  g.fillStyle(F(fl, PAL.bronze), 1); g.fillRect(-6, -54, 4, 34);
  // Roata cu spițe.
  g.lineStyle(7, 0x0a0706, 1); g.strokeEllipse(0, -62, 40, 22);
  g.lineStyle(3.5, F(fl, PAL.bronzeHot), 1); g.strokeEllipse(0, -62, 40, 22);
  g.lineStyle(3, F(fl, PAL.bronze), 1); g.lineBetween(-18, -62, 18, -62); g.lineBetween(0, -70, 0, -54);
  // Manometru.
  g.fillStyle(0x0a0706, 1); g.fillCircle(14, -40, 10);
  g.fillStyle(F(fl, 0xffd27a), hot); g.fillCircle(14, -40, 7);
  g.lineStyle(2, 0x3a1c08, 1); g.lineBetween(14, -40, 18, -44);
  end(g);
}

/** Țintă de antrenament (Altar): disc cu inele aurii pe un stâlp. */
function drawTarget(g: G, e: Enemy, p: Pose) {
  begin(g, p.x, p.y, p.sx, p.sy);
  const fl = p.flash;
  g.fillStyle(0x0a0706, 1); g.fillRect(-5, -50, 10, 50);
  g.fillStyle(F(fl, 0x6b5a48), 1); g.fillRect(-3, -48, 6, 48);
  g.fillStyle(0x0a0706, 1); g.fillEllipse(0, -62, 52, 52);
  g.fillStyle(F(fl, 0x3a2e26), 1); g.fillEllipse(0, -62, 48, 48);
  g.fillStyle(F(fl, PAL.bronze), 1); g.fillEllipse(0, -62, 36, 36);
  g.fillStyle(F(fl, 0x24190f), 1); g.fillEllipse(0, -62, 26, 26);
  g.fillStyle(F(fl, PAL.relic), 1); g.fillEllipse(0, -62, 16, 16);
  g.fillStyle(F(fl, 0x24190f), 1); g.fillEllipse(0, -62, 8, 8);
  g.fillStyle(F(fl, 0xffffff), 1); g.fillCircle(0, -62, 2.4);
  end(g);
}

// -------------------------------------------------------------------------------------------------- Turnătorul
export function drawBoss(g: G, e: Enemy, p: Pose) {
  begin(g, p.x, p.y, p.sx, p.sy);
  const flash = p.flash;
  const st = e.state;
  const tg = e.telegraph && 'progress' in e.telegraph ? e.telegraph.progress : 0;
  const stunned = st === 'stunned' || e.stun > 0;
  const planted = st === 'slamRecover';
  const raised = st === 'slamWindup';
  const toBell = st === 'bellWindup';
  const f = sdir(e.facing);
  const lean = stunned ? 0.18 : planted ? 0.1 : 0;
  const dy = stunned ? 10 : planted ? 4 : 0;
  g.translateCanvas(0, dy);
  g.rotateCanvas(lean * (f.x >= 0 ? 1 : -1));
  const metal = F(flash, PAL.bossMetal), body = F(flash, PAL.boss);
  const sway = Math.sin(p.t * 3) * 1.5;

  // Picioare groase.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-30, -42, 26, 44, 6); g.fillRoundedRect(4, -42, 26, 44, 6);
  g.fillStyle(body, 1); g.fillRoundedRect(-28, -40, 22, 40, 5); g.fillRoundedRect(6, -40, 22, 40, 5);
  g.fillStyle(metal, 1); g.fillRect(-28, -22, 22, 4); g.fillRect(6, -22, 22, 4);
  // Torso lat.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-42, -112 + sway, 84, 76, 14);
  g.fillStyle(body, 1); g.fillRoundedRect(-39, -109 + sway, 78, 70, 12);
  // Cuptorul din piept: ia intensitate la ciocan ridicat; devine auriu când e vulnerabil.
  const heat = e.vulnerable ? 1 : 0.55 + 0.35 * Math.sin(p.t * 4) + tg * 0.5;
  const core = e.vulnerable ? PAL.counter : PAL.gruntCrack;
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-17, -98 + sway, 34, 34, 6);
  g.fillStyle(flash ? 0xffffff : core, Math.min(1, 0.45 + heat * 0.5)); g.fillRoundedRect(-14, -95 + sway, 28, 28, 5);
  g.lineStyle(2, 0x0a0706, 1); for (let i = 1; i < 4; i++) g.lineBetween(-14, -95 + sway + i * 7, 14, -95 + sway + i * 7);
  // Umeri cu plăci de bronz și nituri.
  g.fillStyle(0x0a0706, 1); g.fillCircle(-44, -104 + sway, 19); g.fillCircle(44, -104 + sway, 19);
  g.fillStyle(F(flash, PAL.bronzeDark), 1); g.fillCircle(-44, -104 + sway, 16); g.fillCircle(44, -104 + sway, 16);
  g.fillStyle(F(flash, PAL.bronze), 1); g.fillCircle(-44, -108 + sway, 6); g.fillCircle(44, -108 + sway, 6);
  // Cap: cagulă de forjor.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-16, -140 + sway, 32, 34, 9);
  g.fillStyle(metal, 1); g.fillRoundedRect(-14, -138 + sway, 28, 30, 8);
  g.fillStyle(flash ? 0xffffff : (stunned ? 0x444444 : e.vulnerable ? PAL.counter : PAL.gruntCrack), 1);
  g.fillRect(-11 + f.x * 2, -126 + sway, 22, 4);
  g.fillStyle(0x0a0706, 1); g.fillTriangle(-16, -136 + sway, -26, -152 + sway, -8, -140 + sway); g.fillTriangle(16, -136 + sway, 26, -152 + sway, 8, -140 + sway);

  // Ciocanul.
  let hand: Vec = { x: 40, y: -66 }, head: Vec;
  const fl = toScreen(e.facing.x * 78, e.facing.y * 78);
  if (raised) {
    const k = Math.max(tg, Math.min(1, e.stateT / 0.8));
    hand = { x: 34, y: -88 - 20 * k };
    head = { x: 22 + f.x * 12, y: -150 - 78 * k };
  } else if (planted) {
    hand = { x: fl.x * 0.45, y: -64 + fl.y * 0.45 };
    head = { x: fl.x, y: fl.y - 8 };
  } else if (toBell) {
    hand = { x: 30, y: -96 };
    head = { x: 20, y: -200 + Math.sin(p.t * 9) * 4 };
  } else if (stunned) {
    hand = { x: 44, y: -52 };
    head = { x: 70 * (f.x >= 0 ? 1 : -1), y: -4 };
  } else {
    hand = { x: 40, y: -66 };
    head = { x: 64 + f.x * 6, y: -30 + f.y * 6 };
  }
  // Brațul și mânerul.
  g.lineStyle(14, 0x0a0706, 1); g.lineBetween(36, -96 + sway, hand.x, hand.y);
  g.lineStyle(9, body, 1); g.lineBetween(36, -96 + sway, hand.x, hand.y);
  const ang = Math.atan2(head.y - hand.y, head.x - hand.x);
  const hx0 = hand.x - Math.cos(ang) * 22, hy0 = hand.y - Math.sin(ang) * 22;
  g.lineStyle(10, 0x0a0706, 1); g.lineBetween(hx0, hy0, head.x, head.y);
  g.lineStyle(6, F(flash, 0x8a6a44), 1); g.lineBetween(hx0, hy0, head.x, head.y);
  g.save(); g.translateCanvas(head.x, head.y); g.rotateCanvas(ang + Math.PI / 2);
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-30, -17, 60, 34, 5);
  g.fillStyle(metal, 1); g.fillRoundedRect(-27, -14, 54, 28, 4);
  g.fillStyle(F(flash, PAL.bronzeDark), 1); g.fillRect(-27, -3, 54, 6);
  const hotHead = raised ? tg : planted ? 0.4 : 0;
  if (hotHead > 0) { g.fillStyle(PAL.danger, 0.35 + 0.5 * hotHead); g.fillRoundedRect(-27, -14, 54, 28, 4); }
  g.restore();
  end(g);
}

// ------------------------------------------------------------------------------------------------------ Erou
export function drawHero(g: G, h: Hero, p: Pose, time: number, spearHeld: boolean) {
  begin(g, p.x, p.y, p.sx, p.sy);
  const AC = p.accent ?? PAL.heroAccent;
  if (p.dead) { g.translateCanvas(0, -6); g.rotateCanvas(-Math.PI / 2 * (sdir(h.facing).x >= 0 ? 1 : -1)); }
  const flash = h.hurtFlash > 0;
  const blink = h.invuln > 0 && h.dashT <= 0 && !flash && Math.floor(time * 18) % 2 === 0;
  const moving = Math.hypot(h.vel.x, h.vel.y) > 30;
  const step = moving ? Math.sin(time * 16) : 0;
  const f = sdir(h.facing);
  const cloak = flash ? 0xff7070 : blink ? 0x35505c : 0x1c2a33;
  const armor = p.dead ? 0x5a6468 : flash ? 0xffffff : blink ? 0x7d909a : PAL.hero;
  // Pelerina: în spatele direcției de privire.
  g.fillStyle(0x000000, 1);
  g.beginPath(); g.moveTo(-9, -40); g.lineTo(9, -40); g.lineTo(11 - f.x * 12 + step * 2, -2); g.lineTo(-11 - f.x * 12 - step * 2, -2); g.closePath(); g.fillPath();
  g.fillStyle(cloak, 1);
  g.beginPath(); g.moveTo(-8, -39); g.lineTo(8, -39); g.lineTo(9 - f.x * 11 + step * 2, -4); g.lineTo(-9 - f.x * 11 - step * 2, -4); g.closePath(); g.fillPath();
  // Picioare.
  g.fillStyle(0x0a0706, 1); g.fillRect(-7, -14, 6, 14 + step * 2); g.fillRect(1, -14, 6, 14 - step * 2);
  g.fillStyle(0x3a4a54, 1); g.fillRect(-6, -14, 4, 12 + step * 2); g.fillRect(2, -14, 4, 12 - step * 2);
  // Torso.
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-10, -42, 20, 30, 7);
  g.fillStyle(armor, 1); g.fillRoundedRect(-8, -40, 16, 26, 6);
  g.fillStyle(AC, 1); g.fillRect(-8, -30, 16, 3);
  // Cap cu cască și vizieră cyan (orientată după privire).
  g.fillStyle(0x0a0706, 1); g.fillCircle(0, -50, 10);
  g.fillStyle(armor, 1); g.fillCircle(0, -50, 8);
  g.fillStyle(AC, 1); g.fillRect(-5 + f.x * 3, -52 + f.y * 2, 10, 3);
  // Eșarfă cyan.
  g.lineStyle(3, AC, 1); g.lineBetween(-6, -42, -6 - f.x * 10, -34 + Math.sin(time * 9) * 2);
  void spearHeld;
  end(g);
}

// ------------------------------------------------------------------------------------------------- Clopotul
export function drawBell(g: G, time: number, swing: number, lit: number, radius: number = CFG.arena.bellRadius) {
  const R = radius;
  const sw = Math.sin(time * 9) * 5 * swing;
  const H = R * 2.15;
  // Umbra și soclul de turnare.
  g.fillStyle(0x000000, 0.45); g.fillEllipse(0, 0, R * 2.6, R * 1.3);
  g.fillStyle(0x15100d, 1); g.fillEllipse(0, 2, R * 2.3, R * 1.15);
  g.fillStyle(0x2a2018, 1); g.fillEllipse(0, -2, R * 2.1, R * 1.05);
  // Lanțurile de suspendare (în sus, în întuneric).
  for (let y = -H; y > -H - 340; y -= 15) {
    const x = sw * 0.5 * (1 - (y + H) / -340 * 0.3);
    g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y, 16, 22);
    g.fillStyle(PAL.chainDeco, 1); g.fillEllipse(x, y, 12, 18);
    g.fillStyle(0x0a0706, 1); g.fillEllipse(x, y, 5, 10);
  }
  g.fillStyle(0x0a0706, 1); g.fillRoundedRect(-26 + sw, -H - 12, 52, 26, 6);
  g.fillStyle(PAL.bronzeDark, 1); g.fillRoundedRect(-23 + sw, -H - 9, 46, 20, 5);
  // Corpul: profil de clopot (umeri rotunjiți, margine evazată).
  const body = (c: number, ins: number) => {
    g.fillStyle(c, 1);
    g.beginPath();
    g.moveTo(-R * 0.34 + ins + sw, -H + 6);
    g.lineTo(R * 0.34 - ins + sw, -H + 6);
    g.lineTo(R * 0.62 - ins + sw * 0.6, -R * 1.3);
    g.lineTo(R * 1.02 - ins + sw * 0.2, -R * 0.16);
    g.lineTo(R * 1.04 - ins, 0);
    g.lineTo(-R * 1.04 + ins, 0);
    g.lineTo(-R * 1.02 + ins + sw * 0.2, -R * 0.16);
    g.lineTo(-R * 0.62 + ins + sw * 0.6, -R * 1.3);
    g.closePath(); g.fillPath();
  };
  body(0x0a0706, -3);
  body(0x6a4320, 0);
  // Lumină pe flancul stâng, umbră pe dreapta.
  g.fillStyle(PAL.bronze, 1);
  g.beginPath(); g.moveTo(-R * 0.3 + sw, -H + 10); g.lineTo(-R * 0.14 + sw, -H + 10); g.lineTo(-R * 0.34 + sw * 0.5, -R * 0.2); g.lineTo(-R * 0.86, -R * 0.1); g.lineTo(-R * 0.56 + sw * 0.6, -R * 1.3); g.closePath(); g.fillPath();
  g.fillStyle(0x3a2412, 0.7);
  g.beginPath(); g.moveTo(R * 0.22 + sw, -H + 10); g.lineTo(R * 0.32 + sw, -H + 10); g.lineTo(R * 0.6 + sw * 0.6, -R * 1.3); g.lineTo(R * 1.0, -R * 0.16); g.lineTo(R * 0.86, -R * 0.1); g.lineTo(R * 0.46, -R * 1.3); g.closePath(); g.fillPath();
  // Benzi de bronz și inscripții.
  g.lineStyle(5, 0x3a2412, 1); g.lineBetween(-R * 0.78, -R * 0.55, R * 0.78, -R * 0.55);
  g.lineStyle(2, PAL.bronzeHot, 0.5); g.lineBetween(-R * 0.78, -R * 0.55 - 3, R * 0.78, -R * 0.55 - 3);
  g.lineStyle(5, 0x3a2412, 1); g.lineBetween(-R * 0.6, -R * 1.2, R * 0.6, -R * 1.2);
  g.lineStyle(3, 0x3a2412, 1); for (let i = -2; i <= 2; i++) g.lineBetween(i * R * 0.24, -R * 0.82, i * R * 0.24, -R * 1.04);
  // Gura clopotului (interior întunecat).
  g.fillStyle(0x0a0706, 1); g.fillEllipse(0, -2, R * 2.0, 22);
  g.fillStyle(0x24150a, 1); g.fillEllipse(0, 0, R * 1.9, 12);
  // CRĂPĂTURA: zig-zag incandescent, reperul vizual principal.
  const pulse = 0.8 + 0.2 * Math.sin(time * 3) + swing * 0.4;
  const crack = [[-4, -R * 1.95], [-14, -R * 1.55], [6, -R * 1.25], [-10, -R * 0.9], [8, -R * 0.55], [-3, -R * 0.2], [4, -2]];
  g.lineStyle(9, PAL.bronzeHot, 0.22 * pulse);
  g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x + sw * (1 + y / H), y) : g.moveTo(x + sw, y))); g.strokePath();
  g.lineStyle(4, 0x1a0800, 1);
  g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x + sw * (1 + y / H), y) : g.moveTo(x + sw, y))); g.strokePath();
  g.lineStyle(2.2, 0xffd27a, Math.min(1, pulse));
  g.beginPath(); crack.forEach(([x, y], i) => (i ? g.lineTo(x + sw * (1 + y / H), y) : g.moveTo(x + sw, y))); g.strokePath();
  void lit;
}
