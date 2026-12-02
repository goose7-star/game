// Modificatorii rechemării și pericolele lăsate de ei (Riven).
//  • Cârlig despicat: primul inamic ușor lovit pe retur e agățat și tras spre erou, apoi eliberat amețit;
//    o țintă grea (boss) nu poate fi trasă — cârligul o „sfâșie” (daune bonus pe retur, eveniment hookTear).
//  • Jar pe lanț: traseul de întoarcere lasă o dâră scurtă de foc care rănește inamicii.
import { CFG } from './config';
import { add, copy, dist, len, norm, scale, sub } from './math';
import type { Enemy, Vec } from './types';
import { damageEnemy, damageHero, type World } from './world';
import { extendSealsAt, igniteIfInSeal } from './skills';

/** Daune suplimentare ale returului pentru ținta dată (Cârlig despicat pe ținte grele). */
export function returnBonus(w: World, e: Enemy): number {
  if (w.mod !== 'split_hook' || e.light || e.kind === 'dummy') return 0;
  return CFG.mods.hook.heavyTearDamage;
}

export function onReturnHit(w: World, e: Enemy) {
  const s = w.spear;
  if (w.mod === 'split_hook' && s.hookedId === null && !s.hookUsed && e.light) {
    s.hookedId = e.id;
    s.hookUsed = true;
    e.hooked = true;
    e.telegraph = null;
    e.state = 'hooked';
    w.hero.speedMul = CFG.mods.hook.dragSlow;
    w.emit({ type: 'hook', pos: copy(e.pos), enemyId: e.id });
  }
}

export function onReturnStep(w: World, from: Vec, to: Vec) {
  const s = w.spear;
  if (s.hookedId !== null) {
    const e = w.enemyById(s.hookedId);
    if (e && e.alive) {
      // Inamicul e târât în urma vârfului suliței.
      const back = scale(s.dir, -(e.radius * 0.6));
      e.pos = add(to, back);
      e.vel = { x: 0, y: 0 };
      e.knock = { x: 0, y: 0 };
      e.telegraph = null;
      igniteIfInSeal(w, e);
    } else {
      // Inamicul agățat a murit în timpul tragerii (jar, altă sursă): eliberăm eroul imediat.
      if (e) e.hooked = false;
      s.hookedId = null;
    }
  }
  if (s.hookedId === null) w.hero.speedMul = 1;
  if (w.mod === 'ember_chain') {
    const C = CFG.mods.ember;
    s.trailAcc += dist(from, to);
    while (s.trailAcc >= C.spacing) {
      s.trailAcc -= C.spacing;
      const t = 1 - s.trailAcc / Math.max(1e-3, dist(from, to));
      const p = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      w.hazards.push({ kind: 'ember', pos: p, radius: C.radius, life: C.life, maxLife: C.life, owner: w.cur.id });
      w.emit({ type: 'emberDrop', pos: copy(p) });
      extendSealsAt(w, p);
    }
  }
}

export function onCatch(w: World) {
  const s = w.spear, h = w.hero;
  h.speedMul = 1;
  if (s.hookedId !== null) {
    const e = w.enemyById(s.hookedId);
    s.hookedId = null;
    if (e && e.alive) {
      e.hooked = false;
      const away = len(sub(e.pos, h.pos)) > 1 ? norm(sub(e.pos, h.pos)) : h.facing;
      e.pos = add(h.pos, scale(away, CFG.mods.hook.releaseDist));
      e.stun = Math.max(e.stun, CFG.mods.hook.stun);
      e.state = 'stunned';
      e.stateT = 0;
      e.knock = { x: 0, y: 0 };
      e.vel = { x: 0, y: 0 };
      w.emit({ type: 'hookRelease', pos: copy(e.pos), enemyId: e.id });
    }
  }
}

export function updateHazards(w: World, dt: number) {
  const C = CFG.mods.ember;
  for (const e of w.enemies) e.emberCd = Math.max(0, e.emberCd - dt);
  for (const hz of w.hazards) {
    if (hz.kind === 'ember') {
      hz.life -= dt;
      for (const e of w.enemies) {
        if (!e.alive || e.emberCd > 0) continue;
        if (dist(e.pos, hz.pos) < hz.radius + e.radius * 0.6) {
          e.emberCd = C.tickCd;
          const owner = hz.owner ? w.player(hz.owner) : undefined;
          if (owner) w.cur = owner;
          damageEnemy(w, e, C.tickDamage, 'ember');
          w.cur = w.players[0];
        }
      }
    } else if (hz.kind === 'wave') {
      hz.r += hz.speed * dt;
      // Unda lovește fiecare erou cel mult o dată; eschiva prin ea (invulnerabilitate) o evită.
      const hit = (hz.hitPids ??= []);
      for (const pl of w.players) {
        const h = pl.hero;
        if (hit.includes(pl.id) || !h.alive) continue;
        const d = dist(h.pos, hz.center);
        if (Math.abs(d - hz.r) < hz.thickness / 2 + h.radius * 0.5) {
          w.cur = pl;
          if (damageHero(w, hz.damage, 'wave', hz.center)) { hit.push(pl.id); hz.hitHero = true; }
        }
      }
      w.cur = w.players[0];
    }
  }
  w.hazards = w.hazards.filter(hz => {
    if (hz.kind === 'wave') return hz.r < hz.maxR;
    if (hz.kind === 'ember' || hz.kind === 'seal') return hz.life > 0;
    return true; // nova / storm sunt scoase de updateSkillEffects (skills.ts) // hazardele altor sisteme (jeturi, cioburi) își gestionează singure durata
  });
}
