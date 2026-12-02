// Controlul eroului: deplasare, eschivă, lovitură scurtă cu combo de 3 pași (Riven).
import { CFG } from './config';
import { dirTo, dist, dot, len, norm, sub } from './math';
import type { InputState } from './types';
import { damageEnemy, type World } from './world';
import { gearOf } from './skills';

export function updateHero(w: World, input: InputState, dt: number) {
  const h = w.hero;
  const C = CFG.hero;
  const M = C.melee;
  h.dashCd = Math.max(0, h.dashCd - dt);
  h.invuln = Math.max(0, h.invuln - dt);
  h.meleeCd = Math.max(0, h.meleeCd - dt);
  h.meleeSwing = Math.max(0, h.meleeSwing - dt);
  h.hurtFlash = Math.max(0, h.hurtFlash - dt);
  h.comboT = Math.max(0, (h.comboT ?? 0) - dt);
  h.meleeBuf = Math.max(0, (h.meleeBuf ?? 0) - dt);
  h.dashBuf = Math.max(0, (h.dashBuf ?? 0) - dt);
  if (!h.alive) {
    h.vel.x = 0; h.vel.y = 0;
    h.dashT = 0; h.meleeBuf = 0; h.dashBuf = 0;
    return;
  }

  h.aim = { x: input.aim.x, y: input.aim.y };
  const toAim = sub(h.aim, h.pos);
  if (len(toAim) > 4) h.facing = norm(toAim);

  // Buffer de input: apăsarea rămâne „vie” câteva sutimi, ca să nu se piardă la finalul cooldown-ului.
  if (input.dashPressed) h.dashBuf = C.buffer.dash;
  if (input.meleePressed) h.meleeBuf = C.buffer.melee;

  // Eschiva: direcția de mișcare dacă există, altfel spre cursor. Anulează balansul loviturii.
  if ((h.dashBuf ?? 0) > 0 && h.dashCd <= 0 && h.dashT <= 0) {
    const md = len(input.move) > 0.1 ? norm(input.move) : { ...h.facing };
    h.dashDir = md;
    h.dashT = C.dashTime;
    h.dashCd = C.dashCd * gearOf(w.cur).dashCdMul;
    h.dashBuf = 0;
    h.meleeSwing = 0;
    h.invuln = Math.max(h.invuln, C.dashInvuln);
    w.emit({ type: 'dash', pos: { ...h.pos }, dir: { ...md } });
  }

  if (h.dashT > 0) {
    h.dashT -= dt;
    h.vel.x = h.dashDir.x * C.dashSpeed;
    h.vel.y = h.dashDir.y * C.dashSpeed;
    if (h.dashT <= 0) {
      // Ieșire fluidă: păstrăm viteza de mers pe direcția eschivei, nu frânăm brusc din 900.
      const keep = C.speed * gearOf(w.cur).moveSpeedMul * C.dashExit * h.speedMul;
      h.vel.x = h.dashDir.x * keep; h.vel.y = h.dashDir.y * keep;
    }
  } else {
    const swingMul = h.meleeSwing > 0 ? M.swingSlow : 1;
    const max = C.speed * gearOf(w.cur).moveSpeedMul * h.speedMul * swingMul;
    const tx = input.move.x * max, ty = input.move.y * max;
    const moving = len(input.move) > 0.1;
    const a = (moving ? C.accel : C.decel) * dt;
    const dx = tx - h.vel.x, dy = ty - h.vel.y;
    const dl = Math.hypot(dx, dy);
    if (dl <= a) { h.vel.x = tx; h.vel.y = ty; }
    else { h.vel.x += (dx / dl) * a; h.vel.y += (dy / dl) * a; }
  }
  h.pos.x += h.vel.x * dt;
  h.pos.y += h.vel.y * dt;

  // Lovitura scurtă în direcția cursorului (nu în timpul eschivei: rămâne în buffer).
  if ((h.meleeBuf ?? 0) > 0 && h.meleeCd <= 0 && h.dashT <= 0) {
    h.meleeBuf = 0;
    melee(w);
  }
}

function melee(w: World) {
  const h = w.hero;
  const M = CFG.hero.melee;
  const step = (h.comboT ?? 0) > 0 ? ((h.combo ?? 0) + 1) % 3 : 0;
  const finisher = step === 2;
  const withSpear = w.spear.state === 'held';
  h.combo = step;
  h.meleeCd = M.cd[step];
  h.comboT = finisher ? 0 : M.cd[step] + M.comboWindow;
  h.meleeSwing = M.swing;
  h.meleeDir = { ...h.facing };
  // Mic pas înainte: lovitura „apasă” în inamic.
  h.vel.x += h.facing.x * M.lunge[step];
  h.vel.y += h.facing.y * M.lunge[step];
  w.emit({ type: 'melee', pos: { ...h.pos }, dir: { ...h.facing }, withSpear, combo: step, finisher });

  const range = finisher ? M.finisherRange : M.range;
  const arc = finisher ? M.finisherArcDeg : M.arcDeg;
  const cosHalf = Math.cos((arc / 2) * Math.PI / 180);
  const dmg = (withSpear ? M.damage : M.damageNoSpear)[step] * gearOf(w.cur).meleeDamageMul;
  let landed = false;
  for (const e of w.enemies) {
    if (!e.alive) continue;
    const d = dist(e.pos, h.pos);
    if (d > range + e.radius) continue;
    const dir = dirTo(h.pos, e.pos);
    if (d > e.radius + h.radius && dot(dir, h.facing) < cosHalf) continue;
    const before = e.hp;
    damageEnemy(w, e, dmg, 'melee', dir, M.knock[step]);
    if (e.hp < before) landed = true;
  }
  if (finisher && landed) w.hitstop = Math.max(w.hitstop, CFG.hitstop.finisher);
}
