// Luptă automată (Riven): alege ce acțiune apasă botul în cadrul curent. Produce doar câmpuri de InputState.
//  • lovitura scurtă când ținta e în rază; • sulița „dincolo de țintă” și rechemarea când returul trece prin inamici
//    (geometria reală: segmentul spear.pos → hero.pos); • Fulger pe ținte; Sigiliu sub grupuri / sub inamicul agățat / sub boss deschis.
import { CFG } from '../config';
import { add, dist, dirTo, len, scale, sub } from '../math';
import type { Enemy, Vec } from '../types';
import type { Player, World } from '../world';
import type { BotMem } from './mem';
import { attackable, isThreat, returnLineHits } from './perception';

export interface Actions { aim: Vec | null; melee: boolean; spear: boolean; bolt: boolean; seal: boolean }

/** Raza loviturii scurte față de centrul inamicului (puțin sub limita reală). */
export const meleeReach = (e: Enemy) => CFG.hero.melee.range + e.radius - 6;
/** Liniștea dată suliței după o acțiune manuală a omului (s). */
export const HUMAN_QUIET = 1.0;

export interface CombatOpts {
  /** Interzice lovitura scurtă (de ex. în timpul fugii dintr-o zonă: balansul încetinește). */
  noMelee?: boolean;
  /** Forțează rechemarea suliței (de ex. spre poartă). */
  wantSpearBack?: boolean;
}

export function combatActions(w: World, p: Player, mem: BotMem, target: Enemy | null, o: CombatOpts = {}): Actions {
  const h = p.hero, s = p.spear;
  const out: Actions = { aim: null, melee: false, spear: false, bolt: false, seal: false };
  const quiet = w.time - mem.humanSpearT < HUMAN_QUIET;
  const prefs = p.botPrefs;

  // Rechemarea nu are nevoie de țintire: se poate combina cu orice altă acțiune.
  if (!quiet && (s.state === 'flying' || s.state === 'embedded')) {
    const hits = returnLineHits(w, p);
    const anyEnemy = w.enemies.some(attackable);
    if (hits >= 1 && (s.state === 'embedded' || s.stateT > 0.12)) out.spear = true;
    else if (s.state === 'embedded' && (s.stateT > 1.6 || !anyEnemy || o.wantSpearBack || dist(s.pos, h.pos) > 520)) out.spear = true;
  }

  // 1) Lovitura scurtă: ținta sau orice inamic lovibil din rază.
  if (!o.noMelee && h.meleeCd <= 0 && h.dashT <= 0) {
    let m: Enemy | null = null;
    if (target && !target.returnOnly && attackable(target) && dist(target.pos, h.pos) <= meleeReach(target)) m = target;
    else {
      let bd = Infinity;
      for (const e of w.enemies) {
        if (!attackable(e) || e.returnOnly) continue;
        const d = dist(e.pos, h.pos);
        if (d <= meleeReach(e) && d < bd) { bd = d; m = e; }
      }
    }
    if (m) { out.melee = true; out.aim = m.pos; return out; }
  }
  if (!target) return out;
  const d = dist(target.pos, h.pos);
  const useBolt = prefs.spell !== 'seal';
  const useSeal = prefs.spell !== 'bolt';

  // 2) Fulger.
  if (useBolt && (h.boltCd ?? 0) <= 0 && !target.returnOnly && d <= CFG.skills.bolt.range + target.radius - 6) {
    out.bolt = true; out.aim = target.pos; return out;
  }

  // 3) Sigiliu: nu pune altul cât al tău arde (durata mai lungă din echipament → sigilii mai rare).
  if (useSeal && (h.sealCd ?? 0) <= 0) {
    const spot = sealSpot(w, p, target);
    if (spot) { out.seal = true; out.aim = spot; return out; }
  }

  // 4) Aruncarea: dincolo de țintă, ca returul să o prindă; nu din corp la corp (lovitura cu sulița în mână e mai bună).
  if (!quiet && s.state === 'held' && !target.ai.target) {
    const okRange = target.returnOnly ? d >= 90 && d <= 440 : d > meleeReach(target) + 25 && d <= 440;
    if (okRange) {
      const dir = dirTo(h.pos, target.pos);
      const over = Math.max(40, Math.min(target.returnOnly ? 150 : 110, CFG.spear.maxRange - 10 - d));
      out.spear = true; out.aim = add(target.pos, scale(dir, over));
      return out;
    }
  }
  out.aim = target.pos;
  return out;
}

function ownSealActive(w: World, p: Player) {
  return w.hazards.some(hz => hz.kind === 'seal' && hz.owner === p.id && hz.life > 0.6);
}

/** Unde merită pus un sigiliu acum (sau null). */
function sealSpot(w: World, p: Player, target: Enemy): Vec | null {
  const h = p.hero, R = CFG.skills.seal.range;
  // Combo: inamicul agățat e tras prin sigiliu (se aprinde) și eliberat amețit în el.
  if (p.spear.hookedId !== null) {
    const e = w.enemyById(p.spear.hookedId);
    if (e && e.alive) {
      const dir = len(sub(e.pos, h.pos)) > 1 ? dirTo(h.pos, e.pos) : h.facing;
      return add(h.pos, scale(dir, CFG.mods.hook.releaseDist));
    }
  }
  if (ownSealActive(w, p)) return null;
  // Grup: inamicul cu cei mai mulți vecini în raza sigiliului.
  let best: Vec | null = null, bn = 1;
  for (const e of w.enemies) {
    if (!isThreat(e) || e.kind === 'boss' || dist(e.pos, h.pos) > R + 30) continue;
    let n = 0, sx = 0, sy = 0;
    for (const f of w.enemies) {
      if (!isThreat(f) || f.kind === 'boss' || dist(f.pos, e.pos) > CFG.skills.seal.radius + 10) continue;
      n++; sx += f.pos.x; sy += f.pos.y;
    }
    if (n > bn) { bn = n; best = { x: sx / n, y: sy / n }; }
  }
  if (best) return best;
  const d = dist(target.pos, h.pos);
  if (d > R + target.radius) return null;
  // Bossul deschis / amețit, o supapă (nu se mișcă), un inamic amețit.
  if (target.kind === 'boss' && target.vulnerable) return target.pos;
  if (target.kind === 'dummy' && !target.returnOnly && !target.ai.target) return target.pos;
  if (target.stun > 0.4) return target.pos;
  if (p.botPrefs.spell === 'seal' && isThreat(target) && target.kind !== 'boss') return target.pos;
  return null;
}
