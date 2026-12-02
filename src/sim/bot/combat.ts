// Luptă automată (Riven): alege ce acțiune apasă botul în cadrul curent. Produce doar câmpuri de InputState.
//  • lovitura scurtă când ținta e în rază; • sulița „dincolo de țintă” și rechemarea când returul trece prin inamici
//    (geometria reală: segmentul spear.pos → hero.pos); • Fulger pe ținte; Sigiliu sub grupuri / sub inamicul agățat / sub boss deschis;
//  • Nova când e înconjurat (novaReserve: ≥3 inamici aproape); • Furtuna pe grup / elită, apoi sulița în centrul triunghiului,
//    fără rechemare până la descărcare; • ember_return: rechemare prin sigiliul propriu. Orice combinație Q/E.
import { CFG } from '../config';
import { add, dist, dirTo, distPointSeg, len, scale, sub } from '../math';
import { insideGeom } from '../geom';
import type { Enemy, Hazard, SkillId, Vec } from '../types';
import { inTriangle, skillCooldown, spearConducts, stormCenterFor } from '../skills';
import { stormRods } from '../skills/storm';
import type { Player, World } from '../world';
import type { BotMem } from './mem';
import { attackable, isThreat, returnLineHits } from './perception';

export interface Actions { aim: Vec | null; melee: boolean; spear: boolean; /** Magia de pe Q / E. */ q: boolean; e: boolean }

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

export const hasSkill = (p: Player, sk: SkillId) => p.skills.q === sk || p.skills.e === sk;
export const skillReady = (p: Player, sk: SkillId) => hasSkill(p, sk) && skillCooldown(p.hero, sk).cd <= 0;
/** Apasă tasta pe care stă magia. */
export function pressSkill(p: Player, out: Actions, sk: SkillId) {
  if (p.skills.q === sk) out.q = true; else if (p.skills.e === sk) out.e = true;
}

type Storm = Extract<Hazard, { kind: 'storm' }>;
/** Furtuna proprie care încă se încarcă (sulița trebuie să stea în ea). */
export function pendingStorm(w: World, p: Player): Storm | null {
  for (const hz of w.hazards) if (hz.kind === 'storm' && hz.owner === p.id && hz.stage === 'charge') return hz;
  return null;
}

/** Unde aterizează sulița aruncată spre `aim` (aceeași regulă ca în spear.ts, fără pereți). */
function spearLanding(p: Player, aim: Vec): Vec {
  const h = p.hero;
  const d = dist(aim, h.pos);
  if (d < 4) return aim;
  const L = Math.min(Math.max(d, CFG.spear.minRange), CFG.spear.maxRange);
  return add(h.pos, scale(dirTo(h.pos, aim), L));
}

export function combatActions(w: World, p: Player, mem: BotMem, target: Enemy | null, o: CombatOpts = {}): Actions {
  const h = p.hero, s = p.spear;
  const out: Actions = { aim: null, melee: false, spear: false, q: false, e: false };
  const quiet = w.time - mem.humanSpearT < HUMAN_QUIET;
  const prefs = p.botPrefs;
  const storm = pendingStorm(w, p);
  // Sulița ține centrul Furtunii: NU o rechema până la descărcare.
  const holdForStorm = !!storm && (s.state === 'flying' || (s.state === 'embedded' && spearConducts(w, storm)));

  // Rechemarea nu are nevoie de țintire: se poate combina cu orice altă acțiune.
  if (!quiet && !holdForStorm && (s.state === 'flying' || s.state === 'embedded')) {
    const hits = returnLineHits(w, p);
    const anyEnemy = w.enemies.some(attackable);
    if (hits >= 1 && (s.state === 'embedded' || s.stateT > 0.12)) out.spear = true;
    else if (s.state === 'embedded' && (s.stateT > 1.6 || !anyEnemy || o.wantSpearBack || dist(s.pos, h.pos) > 520)) out.spear = true;
    // Suliță aprinsă: returul prin sigiliul propriu merită chiar și fără țintă pe linie, dacă sunt inamici aproape de traseu.
    else if (s.state === 'embedded' && s.stateT > 0.3 && w.hasEffect(p, 'ember_return') && returnThroughOwnSeal(w, p) && anyEnemy) out.spear = true;
  }

  // 0) Furtuna plasată, sulița în mână: aruncă-o în centrul triunghiului (doar dacă aterizează înăuntru).
  if (storm && !quiet && s.state === 'held' && storm.delay - storm.t > 0.32) {
    const land = spearLanding(p, storm.center);
    if (inTriangle(land, storm.rods) && insideGeom(w.geom, land, 16)) { out.spear = true; out.aim = storm.center; return out; }
  }

  // Nova: nu cere țintire (pornește din erou) — se combină cu lovitura scurtă.
  if (skillReady(p, 'nova')) {
    const R = CFG.skills.nova.radius * 0.8;
    const close = w.enemies.filter(e => isThreat(e) && dist(e.pos, h.pos) <= R + e.radius).length;
    const any = w.enemies.filter(e => attackable(e) && !e.returnOnly && dist(e.pos, h.pos) <= R + e.radius).length;
    const reserve = prefs.novaReserve !== false;
    if (reserve ? close >= 3 || (close >= 2 && h.hp < h.maxHp * 0.4) : any >= 1) pressSkill(p, out, 'nova');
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
  const both = hasSkill(p, 'bolt') && hasSkill(p, 'seal');
  const useBolt = !(both && prefs.spell === 'seal');
  const useSeal = !(both && prefs.spell === 'bolt');

  // 2) Furtuna: centrul grupului / elita, apoi sulița în centru (în același cadru, dacă e în mână).
  if (skillReady(p, 'storm') && !storm) {
    const c = stormSpot(w, p, target);
    if (c) {
      pressSkill(p, out, 'storm');
      out.aim = c;
      if (!quiet && s.state === 'held' && inTriangle(spearLanding(p, c), stormRods(c, CFG.skills.storm.triRadius))) out.spear = true;
      return out;
    }
  }

  // 3) Fulger.
  if (useBolt && skillReady(p, 'bolt') && !target.returnOnly && d <= CFG.skills.bolt.range + target.radius - 6) {
    pressSkill(p, out, 'bolt'); out.aim = target.pos; return out;
  }

  // 4) Sigiliu: nu pune altul cât al tău arde (durata mai lungă din echipament → sigilii mai rare).
  if (useSeal && skillReady(p, 'seal')) {
    const spot = sealSpot(w, p, target);
    if (spot) { pressSkill(p, out, 'seal'); out.aim = spot; return out; }
  }

  // 5) Aruncarea: dincolo de țintă, ca returul să o prindă; nu din corp la corp (lovitura cu sulița în mână e mai bună).
  if (!quiet && s.state === 'held' && !target.ai.target && !storm) {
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

/** Linia de retur actuală (suliță → erou) trece prin sigiliul propriu activ? */
function returnThroughOwnSeal(w: World, p: Player): boolean {
  return w.hazards.some(hz => hz.kind === 'seal' && hz.owner === p.id && hz.life > 0.2 && distPointSeg(hz.pos, p.spear.pos, p.hero.pos) <= hz.radius - 6);
}

/** Centrul Furtunii după preferință ('groups' = centrul grupului; 'elites' = boss / elită), sau null. */
function stormSpot(w: World, p: Player, target: Enemy): Vec | null {
  const S = CFG.skills.storm;
  const h = p.hero;
  const mode = p.botPrefs.storm ?? 'groups';
  const lead = (e: Enemy) => add(e.pos, scale(e.vel, 0.5));
  let c: Vec | null = null;
  const elite = (e: Enemy) => e.kind === 'boss' || !!e.ai.elite;
  if (mode === 'elites') {
    const el = elite(target) && isThreat(target) ? target : w.enemies.find(e => isThreat(e) && elite(e) && dist(e.pos, h.pos) <= S.range + 80);
    if (el) c = lead(el);
  } else {
    let best = 1, bc: Vec | null = null;
    for (const e of w.enemies) {
      if (!isThreat(e) || dist(e.pos, h.pos) > S.range + 80) continue;
      let n = 0, sx = 0, sy = 0;
      for (const f of w.enemies) {
        if (!isThreat(f) || dist(f.pos, e.pos) > S.triRadius + 20) continue;
        const q = lead(f); n++; sx += q.x; sy += q.y;
      }
      if (n > best) { best = n; bc = { x: sx / n, y: sy / n }; }
    }
    c = bc;
    if (!c && isThreat(target) && (elite(target) || target.stun > 0.6)) c = lead(target);
    // Obiective care nu se mișcă (supape) — Furtuna le lovește cu centrul suliței.
    if (!c && target.kind === 'dummy' && !target.returnOnly && !target.ai.target) c = target.pos;
  }
  if (!c) return null;
  // Destul de departe ca sulița să poată ateriza în centru (raza minimă de aruncare).
  const dd = dist(c, h.pos);
  const minD = CFG.spear.minRange + 10;
  if (dd < minD) c = add(h.pos, scale(dd > 1 ? dirTo(h.pos, c) : h.facing, minD));
  return stormCenterFor(w, h.pos, c);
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
  // Suliță aprinsă: sigiliul pe linia de retur, cât mai aproape de țintă (returul trece prin el, apoi prin țintă).
  const s = p.spear;
  if (s.state === 'embedded' && w.hasEffect(p, 'ember_return') && dist(s.pos, h.pos) > 160) {
    const ab = sub(h.pos, s.pos), L2 = ab.x * ab.x + ab.y * ab.y;
    const tt = Math.max(0.15, Math.min(0.6, ((target.pos.x - s.pos.x) * ab.x + (target.pos.y - s.pos.y) * ab.y) / L2 - 0.15));
    const q = { x: s.pos.x + ab.x * tt, y: s.pos.y + ab.y * tt };
    if (dist(q, h.pos) <= R && dist(q, h.pos) > CFG.skills.seal.radius + 20) return q;
  }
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
