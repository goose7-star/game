// Nova de gheață (Riven): inel care pornește din erou, rănește și încetinește fiecare inamic o dată.
//  • frozen_core: inamicii aflați în ~90 de erou la lansare sunt înghețați (amețiți) 1,5 s — bossul doar încetinit.
//  • polar_wave: raza ×2.
import { CFG } from '../config';
import { copy, dist, norm, sub } from '../math';
import type { Hazard } from '../types';
import { damageEnemy, type Player, type World } from '../world';
import { setSkillCd, skillCdFor, slowEnemy, spellMul } from './common';

type Nova = Extract<Hazard, { kind: 'nova' }>;

export function castNova(w: World, p: Player) {
  const N = CFG.skills.nova;
  const h = p.hero;
  setSkillCd(h, 'nova', skillCdFor(p, 'nova', N.cd));
  const frozen = w.hasEffect(p, 'frozen_core');
  const maxR = N.radius * (w.hasEffect(p, 'polar_wave') ? N.polarMul : 1);
  w.hazards.push({ kind: 'nova', center: copy(h.pos), r: 0, maxR, speed: N.speed, owner: p.id, dmgMul: spellMul(p), frozen, hitIds: [] });
  w.emit({ type: 'nova', pos: copy(h.pos), radius: maxR, frozen });
  if (frozen) {
    let n = 0;
    for (const e of w.enemies) {
      if (!e.alive || e.returnOnly || e.hooked || e.kind === 'boss' || e.kind === 'dummy') continue;
      if (dist(e.pos, h.pos) > N.frozenRadius + e.radius) continue;
      e.stun = Math.max(e.stun, N.freezeT);
      e.state = 'stunned'; e.stateT = 0;
      e.telegraph = null;
      e.ai.frozenT = N.freezeT;
      n++;
      w.emit({ type: 'freeze', pos: copy(e.pos), enemyId: e.id, duration: N.freezeT });
    }
    if (n) w.countBuild('frozen', n, p);
  }
}

/** Avansează inelele (apelat cu w.cur = proprietarul). Întoarce false când inelul a terminat. */
export function updateNova(w: World, hz: Nova, dt: number): boolean {
  const N = CFG.skills.nova;
  const r0 = hz.r;
  hz.r = Math.min(hz.maxR, hz.r + hz.speed * dt);
  for (const e of w.enemies) {
    if (!e.alive || hz.hitIds.includes(e.id)) continue;
    const d = dist(e.pos, hz.center);
    // Banda dintre raza veche și cea nouă (cu raza inamicului) — inamicii din interior la lansare sunt prinși în primul cadru.
    if (d - e.radius > hz.r || d + e.radius < r0 - 2) continue;
    hz.hitIds.push(e.id);
    const dir = d > 1e-3 ? norm(sub(e.pos, hz.center)) : { x: 1, y: 0 };
    damageEnemy(w, e, N.damage * hz.dmgMul, 'nova', dir, 60);
    if (e.alive) slowEnemy(e, N.slow, N.slowT);
  }
  return hz.r < hz.maxR;
}
