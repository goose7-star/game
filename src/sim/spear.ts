// Sulița cu lanț: aruncare, înfigere, rechemare pe traseul real spre poziția CURENTĂ a eroului (Riven).
import { CFG } from './config';
import { add, clamp, copy, dist, dirTo, len, norm, scale, segCircleEnter, sub, distPointSeg } from './math';
import type { InputState } from './types';
import { segHit } from './geom';
import { onReturnHit, onReturnStep, onCatch, returnBonus } from './mods';
import { emberReturnStep, gearOf, onReturnHitGear } from './skills';
import { damageEnemy, type World } from './world';

export function updateSpear(w: World, input: InputState, dt: number) {
  const s = w.spear;
  const h = w.hero;
  const C = CFG.spear;
  s.stateT += dt;
  s.prev = copy(s.pos);

  if (input.spearPressed && h.alive) {
    if (s.state === 'held') throwSpear(w);
    else if (s.state === 'flying' || s.state === 'embedded') startReturn(w);
  }

  switch (s.state) {
    case 'held':
      s.pos = copy(h.pos);
      s.prev = copy(h.pos);
      break;

    case 'flying': {
      const step = Math.min(C.throwSpeed * dt, s.remaining);
      let next = add(s.pos, scale(s.dir, step));
      s.remaining -= step;
      let embedSurface: 'floor' | 'wall' | 'bell' | null = s.remaining <= 0 ? 'floor' : null;
      // Obstacolele (clopotul) și pereții camerei opresc sulița; se înfige puțin înăuntru, ca să rămână recuperabilă.
      const hit = segHit(w.geom, s.pos, next, 14);
      if (hit) {
        next = add(s.pos, scale(sub(next, s.pos), hit.t));
        embedSurface = hit.surface === 'bell' ? 'bell' : 'wall';
      }
      hitAlong(w, s.pos, next, 'throw');
      s.pos = next;
      if (embedSurface) {
        s.state = 'embedded';
        s.surface = embedSurface;
        s.stateT = 0;
        w.emit({ type: 'spearEmbed', pos: copy(s.pos), surface: embedSurface });
      }
      break;
    }

    case 'embedded':
      // Recuperare pe jos: treci peste ea.
      if (h.alive && dist(h.pos, s.pos) < C.pickupRadius + h.radius) catchSpear(w);
      break;

    case 'returning': {
      // Traseul real: în fiecare cadru sulița se îndreaptă spre poziția actuală a eroului.
      // Lanțul o trage prin orice: clopotul și pereții nu o opresc la întoarcere.
      const to = sub(h.pos, s.pos);
      const d = len(to);
      const step = C.returnSpeed * dt;
      if (d <= step + C.catchRadius) {
        const end = copy(h.pos);
        emberReturnStep(w, s.pos, end);
        hitAlong(w, s.pos, end, 'return');
        onReturnStep(w, s.pos, end);
        s.returnDist += d;
        s.pos = end;
        catchSpear(w);
        break;
      }
      s.dir = scale(to, 1 / d);
      const next = add(s.pos, scale(s.dir, step));
      emberReturnStep(w, s.pos, next);
      hitAlong(w, s.pos, next, 'return');
      onReturnStep(w, s.pos, next);
      s.returnDist += step;
      s.pos = next;
      break;
    }
  }
}

function throwSpear(w: World) {
  const s = w.spear, h = w.hero;
  const toAim = sub(h.aim, h.pos);
  const dir = len(toAim) > 4 ? norm(toAim) : h.facing;
  s.state = 'flying';
  s.dir = dir;
  s.pos = add(h.pos, scale(dir, h.radius));
  s.remaining = Math.max(0, clamp(len(toAim), CFG.spear.minRange, CFG.spear.maxRange) - h.radius);
  s.prev = copy(s.pos);
  s.hitIds = [];
  s.stateT = 0;
  s.ignited = false;
  w.emit({ type: 'spearThrow', pos: copy(h.pos), dir: copy(dir) });
}

function startReturn(w: World) {
  const s = w.spear;
  s.state = 'returning';
  s.hitIds = [];
  s.stateT = 0;
  s.trailAcc = 0;
  s.returnDist = 0;
  s.hookUsed = false;
  s.ignited = false;
  s.dir = dirTo(s.pos, w.hero.pos);
  w.emit({ type: 'spearRecall', pos: copy(s.pos) });
}

function catchSpear(w: World) {
  const s = w.spear;
  onCatch(w);
  s.state = 'held';
  s.stateT = 0;
  s.hitIds = [];
  s.ignited = false;
  s.pos = copy(w.hero.pos);
  w.emit({ type: 'spearCatch', pos: copy(w.hero.pos) });
}

/** Lovește fiecare inamic atins de segmentul a→b, o singură dată pe fază. */
function hitAlong(w: World, a: { x: number; y: number }, b: { x: number; y: number }, phase: 'throw' | 'return') {
  const s = w.spear;
  const C = CFG.spear;
  const r = phase === 'return' ? C.returnRadius : C.radius;
  const g = gearOf(w.cur);
  const gm = g.spearDamageMul;
  for (const e of w.enemies) {
    if (!e.alive || e.hooked || s.hitIds.includes(e.id)) continue;
    if (distPointSeg(e.pos, a, b) > e.radius + r) continue;
    s.hitIds.push(e.id);
    const dir = norm(sub(b, a));
    if (phase === 'throw') {
      damageEnemy(w, e, C.throwDamage * gm, 'throw', dir, C.knock * 0.5);
    } else {
      const bonus = returnBonus(w, e);
      damageEnemy(w, e, (C.returnDamage + bonus) * gm * g.returnDamageMul, 'return', dir, C.knock);
      if (bonus > 0) w.emit({ type: 'hookTear', pos: copy(e.pos), enemyId: e.id, amount: bonus });
      onReturnHitGear(w, e);
      if (e.alive) onReturnHit(w, e);
    }
  }
}
