// Controlul eroului: deplasare, eschivă, lovitură scurtă (Riven).
import { CFG } from './config';
import { dirTo, dist, dot, len, norm, sub } from './math';
import type { InputState } from './types';
import { damageEnemy, type World } from './world';

export function updateHero(w: World, input: InputState, dt: number) {
  const h = w.hero;
  const C = CFG.hero;
  h.dashCd = Math.max(0, h.dashCd - dt);
  h.invuln = Math.max(0, h.invuln - dt);
  h.meleeCd = Math.max(0, h.meleeCd - dt);
  h.meleeSwing = Math.max(0, h.meleeSwing - dt);
  h.hurtFlash = Math.max(0, h.hurtFlash - dt);
  if (!h.alive) { h.vel.x = 0; h.vel.y = 0; return; }

  h.aim = { x: input.aim.x, y: input.aim.y };
  const toAim = sub(h.aim, h.pos);
  if (len(toAim) > 4) h.facing = norm(toAim);

  // Eschiva: direcția de mișcare dacă există, altfel spre cursor.
  if (input.dashPressed && h.dashCd <= 0 && h.dashT <= 0) {
    const md = len(input.move) > 0.1 ? norm(input.move) : h.facing;
    h.dashDir = md;
    h.dashT = C.dashTime;
    h.dashCd = C.dashCd;
    h.invuln = Math.max(h.invuln, C.dashInvuln);
    w.emit({ type: 'dash', pos: { ...h.pos }, dir: { ...md } });
  }

  if (h.dashT > 0) {
    h.dashT -= dt;
    h.vel.x = h.dashDir.x * C.dashSpeed;
    h.vel.y = h.dashDir.y * C.dashSpeed;
  } else {
    const max = C.speed * h.speedMul;
    const tx = input.move.x * max, ty = input.move.y * max;
    const a = C.accel * dt;
    const dx = tx - h.vel.x, dy = ty - h.vel.y;
    const dl = Math.hypot(dx, dy);
    if (dl <= a) { h.vel.x = tx; h.vel.y = ty; }
    else { h.vel.x += (dx / dl) * a; h.vel.y += (dy / dl) * a; }
  }
  h.pos.x += h.vel.x * dt;
  h.pos.y += h.vel.y * dt;

  // Lovitura scurtă în direcția cursorului.
  if (input.meleePressed && h.meleeCd <= 0) {
    const withSpear = w.spear.state === 'held';
    h.meleeCd = C.melee.cd;
    h.meleeSwing = C.melee.swing;
    h.meleeDir = { ...h.facing };
    w.emit({ type: 'melee', pos: { ...h.pos }, dir: { ...h.facing }, withSpear });
    const cosHalf = Math.cos((C.melee.arcDeg / 2) * Math.PI / 180);
    const dmg = withSpear ? C.melee.damage : C.melee.damageNoSpear;
    for (const e of w.enemies) {
      if (!e.alive) continue;
      const d = dist(e.pos, h.pos);
      if (d > C.melee.range + e.radius) continue;
      const dir = dirTo(h.pos, e.pos);
      if (d > e.radius + h.radius && dot(dir, h.facing) < cosHalf) continue;
      damageEnemy(w, e, dmg, 'melee', dir, C.melee.knock);
    }
  }
}
