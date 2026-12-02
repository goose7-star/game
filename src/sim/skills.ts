// Magiile active (Riven). Q și E țin oricare două magii (p.skills.q / p.skills.e); fiecare are propria reîncărcare pe Hero.
//  • Fulger: lovește inamicul cel mai apropiat de cursor. chain_bolt: salt la alt inamic. overcharge: a 3-a lovitură pe aceeași țintă ×3.
//  • Sigiliu de jar: zonă de foc la sol. explosive_seal: detonează la expirare. living_hearth: prima tragere în cerc +2 s.
//  • Nova de gheață (skills/nova.ts) și Furtuna celor Trei Fulgere (skills/storm.ts).
//  • Sinergii cu sulița: ignite (Cârlig prin sigiliu), ember_return, charged_return, binding_pull, lightning_tip.
//  Toate efectele se verifică DOAR prin w.hasEffect (atelier + altar + permanente + echipament, fiecare o dată).
import { CFG } from './config';
import { confineGeom } from './geom';
import { copy, dist, distPointSeg, len, norm, sub, scale, add } from './math';
import type { Enemy, Hazard, InputState, SkillId, Vec } from './types';
import { damageEnemy, type Player, type World } from './world';
import { gearOf, setSkillCd, skillCdFor, skillCooldown, slowEnemy, spellMul } from './skills/common';
import { castNova, updateNova } from './skills/nova';
import { castStorm, updateStorm } from './skills/storm';

export { enemySpeedMul, skillCooldown, heroCcDuration, gearOf } from './skills/common';
export { stormCenterFor, inTriangle, triEdgeDist, spearConducts } from './skills/storm';

type Seal = Extract<Hazard, { kind: 'seal' }>;

/**
 * Amortizarea deplasării inamicilor încetiniți, aplicată aici cât timp AI-ul (enemies.ts / boss.ts) nu folosește
 * enemySpeedMul. Când Nyx aplică enemySpeedMul în moveToward, setați SLOW_FALLBACK = false (altfel s-ar aplica de două ori).
 */
export const SLOW_FALLBACK = false;

/** Apelat pentru jucătorul curent (w.cur), după erou și suliță. */
export function updateSkills(w: World, input: InputState, dt: number) {
  const p = w.cur;
  const h = p.hero;
  h.boltCd = Math.max(0, (h.boltCd ?? 0) - dt);
  h.sealCd = Math.max(0, (h.sealCd ?? 0) - dt);
  h.novaCd = Math.max(0, (h.novaCd ?? 0) - dt);
  h.stormCd = Math.max(0, (h.stormCd ?? 0) - dt);
  // Poziția inamicilor înaintea AI-ului (pentru amortizarea încetinirii).
  if (SLOW_FALLBACK) for (const e of w.enemies) if ((e.slowT ?? 0) > 0) { e.ai.slowPx = e.pos.x; e.ai.slowPy = e.pos.y; }
  if (!h.alive || p.choosingRune || p.choosingMod) return;
  if (input.skill1Pressed) castSkill(w, p, p.skills.q);
  if (input.skill2Pressed && p.skills.e !== p.skills.q) castSkill(w, p, p.skills.e);
}

/** Lansează magia dată dacă e gata. Întoarce true dacă a pornit (Fulgerul fără țintă nu consumă reîncărcarea). */
export function castSkill(w: World, p: Player, skill: SkillId): boolean {
  if (!p.hero.alive || skillCooldown(p.hero, skill).cd > 0) return false;
  switch (skill) {
    case 'bolt': return castBolt(w, p);
    case 'seal': placeSeal(w, p); return true;
    case 'nova': castNova(w, p); return true;
    case 'storm': castStorm(w, p); return true;
  }
}

/** Pericolele/efectele magiilor: sigilii, nove, furtuni, arderea, încetinirile. */
export function updateSkillEffects(w: World, dt: number) {
  const S = CFG.skills.seal;
  const done = new Set<Hazard>();
  for (const hz of w.hazards) {
    if (hz.kind === 'nova' || hz.kind === 'storm') {
      const owner = w.player(hz.owner);
      w.cur = owner ?? w.players[0];
      const alive = hz.kind === 'nova' ? updateNova(w, hz, dt) : updateStorm(w, hz, dt);
      if (!alive) done.add(hz);
      continue;
    }
    if (hz.kind !== 'seal') continue;
    hz.life -= dt;
    hz.tickCd -= dt;
    const owner = w.player(hz.owner);
    if (owner) w.cur = owner;
    if (hz.tickCd <= 0) {
      hz.tickCd += S.tickCd;
      for (const e of w.enemies) {
        if (e.alive && inSeal(hz, e)) damageEnemy(w, e, S.tickDamage * hz.dmgMul, 'ember');
      }
    }
    // Cel eliberat amețit în foc rămâne amețit (buget limitat).
    for (const e of w.enemies) {
      if (!e.alive || e.stun <= 0 || e.hooked || !inSeal(hz, e)) continue;
      const used = e.ai.sealHold ?? 0;
      if (used < S.stunHoldMax && e.stun < 0.15) {
        e.ai.sealHold = used + 0.15 - e.stun;
        e.stun = 0.15;
      }
    }
    if (hz.life <= 0) {
      if (hz.explosive) explode(w, hz);
      else w.emit({ type: 'sealExpire', pos: copy(hz.pos) });
    }
  }
  if (done.size) w.hazards = w.hazards.filter(hz => !done.has(hz));
  // Arderea (ignite, suliță aprinsă).
  for (const e of w.enemies) {
    if (!e.alive || (e.ai.burnT ?? 0) <= 0) continue;
    e.ai.burnT -= dt;
    e.ai.burnCd = (e.ai.burnCd ?? 0) - dt;
    if (e.ai.burnCd <= 0) {
      e.ai.burnCd = S.burnTickCd;
      w.cur = w.players[e.ai.burnSlot] ?? w.players[0];
      damageEnemy(w, e, S.burnTick * (e.ai.burnMul ?? 1), 'ember');
    }
  }
  // Încetinirile și înghețul (timpi + amortizarea deplasării făcute de AI în acest cadru).
  for (const e of w.enemies) {
    if ((e.ai.frozenT ?? 0) > 0) e.ai.frozenT = Math.max(0, e.ai.frozenT - dt);
    if ((e.slowT ?? 0) <= 0) continue;
    if (SLOW_FALLBACK && !e.hooked && e.ai.slowPx !== undefined) {
      const k = Math.min(1, Math.max(0, e.slow ?? 0));
      e.pos.x -= (e.pos.x - e.ai.slowPx) * k;
      e.pos.y -= (e.pos.y - e.ai.slowPy) * k;
      delete e.ai.slowPx; delete e.ai.slowPy;
    }
    e.slowT = Math.max(0, (e.slowT ?? 0) - dt);
    if (e.slowT <= 0) e.slow = 0;
  }
  w.cur = w.players[0];
  // (sigiliile expirate sunt scoase de updateHazards, care rulează înaintea acestei funcții în pasul următor)
}

function inSeal(hz: Seal, e: Enemy) {
  return dist(e.pos, hz.pos) < hz.radius + e.radius * 0.6;
}

function explode(w: World, hz: Seal) {
  const S = CFG.skills.seal;
  w.emit({ type: 'sealExplode', pos: copy(hz.pos), radius: S.explodeRadius });
  for (const e of w.enemies) {
    if (!e.alive) continue;
    const d = dist(e.pos, hz.pos);
    if (d > S.explodeRadius + e.radius) continue;
    const dir = d > 1e-3 ? norm(sub(e.pos, hz.pos)) : { x: 1, y: 0 };
    damageEnemy(w, e, S.explodeDamage * hz.dmgMul, 'seal', dir, S.explodeKnock);
  }
}

function burn(w: World, e: Enemy, time: number, mul: number) {
  e.ai.burnT = Math.max(e.ai.burnT ?? 0, time);
  e.ai.burnCd = e.ai.burnCd > 0 ? e.ai.burnCd : CFG.skills.seal.burnTickCd;
  e.ai.burnSlot = Math.max(0, w.players.indexOf(w.cur));
  e.ai.burnMul = mul;
}

/** Sinergie cu Cârligul: inamicul tras de suliță trece printr-un sigiliu → „se aprinde” (o dată la igniteCd). */
export function igniteIfInSeal(w: World, e: Enemy) {
  const S = CFG.skills.seal;
  if (!e.alive) return;
  onDraggedThroughSeals(w, e);
  if (!e.alive) return;
  if (w.time - (e.ai.igniteT ?? -1e9) < S.igniteCd) return;
  const seal = w.hazards.find((hz): hz is Seal => hz.kind === 'seal' && hz.life > 0 && inSeal(hz, e));
  if (!seal) return;
  e.ai.igniteT = w.time;
  const m = spellMul(w.cur);
  e.ai.burnT = S.burnTime;
  e.ai.burnCd = S.burnTickCd;
  e.ai.burnSlot = Math.max(0, w.players.indexOf(w.cur));
  e.ai.burnMul = m;
  w.emit({ type: 'ignite', pos: copy(e.pos), enemyId: e.id });
  damageEnemy(w, e, S.igniteDamage * m, 'ember');
}

/**
 * Un inamic tras de sulița jucătorului curent (Cârlig) e în cercul unui sigiliu activ:
 *  • living_hearth (al proprietarului sigiliului): sigiliul +2 s, o dată pe sigiliu;
 *  • binding_pull (al celui care trage), doar inamic ușor: puls de încetinire în cerc, o dată pe sigiliu.
 */
function onDraggedThroughSeals(w: World, e: Enemy) {
  const S = CFG.skills.seal;
  for (const hz of w.hazards) {
    if (hz.kind !== 'seal' || hz.life <= 0 || !inSeal(hz, e)) continue;
    if (hz.hearth && !hz.hearthUsed) {
      hz.hearthUsed = true;
      hz.life += S.hearthExtend; hz.maxLife += S.hearthExtend;
      w.emit({ type: 'hearthExtend', pos: copy(hz.pos), add: S.hearthExtend });
      w.countBuild('hearthExtend', 1, w.player(hz.owner) ?? w.cur);
    }
    if (!hz.bound && e.light && w.hasEffect(w.cur, 'binding_pull')) {
      hz.bound = true;
      w.emit({ type: 'bindingPulse', pos: copy(hz.pos), radius: hz.radius });
      w.countBuild('bindingPulse');
      for (const f of w.enemies) {
        if (f.alive && dist(f.pos, hz.pos) <= hz.radius + f.radius) slowEnemy(f, S.bindSlow, S.bindSlowT);
      }
    }
  }
}

/** Jar pe lanț: o picătură de dâră în sigiliu îl prelungește puțin (maxim total emberExtendMax). */
export function extendSealsAt(w: World, pos: Vec) {
  const S = CFG.skills.seal;
  for (const hz of w.hazards) {
    if (hz.kind !== 'seal' || hz.life <= 0 || hz.ext >= S.emberExtendMax) continue;
    if (dist(pos, hz.pos) > hz.radius) continue;
    const add = Math.min(S.emberExtend, S.emberExtendMax - hz.ext);
    hz.ext += add; hz.life += add; hz.maxLife += add;
  }
}

// ───────── Efectele echipamentului legate de retur (apelate din spear.ts pentru jucătorul curent) ─────────

/** ember_return: segmentul a→b al returului traversează un Sigiliu activ → sulița se aprinde pe restul returului. */
export function emberReturnStep(w: World, a: Vec, b: Vec) {
  const s = w.spear;
  if (s.ignited || !w.hasEffect(w.cur, 'ember_return')) return;
  const seal = w.hazards.find(hz => hz.kind === 'seal' && hz.life > 0 && distPointSeg(hz.pos, a, b) <= hz.radius);
  if (!seal) return;
  s.ignited = true;
  w.emit({ type: 'spearIgnite', pos: copy(s.pos) });
  w.countBuild('spearIgnite');
}

/** O țintă lovită de retur (după daunele returului). */
export function onReturnHitGear(w: World, e: Enemy) {
  const s = w.spear, p = w.cur;
  w.countBuild('returnHits');
  if (s.ignited && e.alive) {
    const G = CFG.skills.gear;
    const m = spellMul(p);
    damageEnemy(w, e, G.emberReturnDamage * m, 'ember');
    if (e.alive) burn(w, e, G.emberReturnBurn, m);
  }
  if (!p.hero.boltPrimed && s.hitIds.length >= 2 && w.hasEffect(p, 'charged_return')) {
    p.hero.boltPrimed = true;
    w.emit({ type: 'boltPrimed', pos: copy(p.hero.pos), consumed: false });
  }
}

// ───────── Fulger ─────────

function castBolt(w: World, p: Player): boolean {
  const B = CFG.skills.bolt;
  const h = p.hero;
  const aim = h.aim;
  let target: Enemy | null = null, bd = Infinity;
  for (const e of w.enemies) {
    if (!e.alive || e.returnOnly) continue;
    if (dist(e.pos, h.pos) > B.range + e.radius) continue;
    const d = dist(e.pos, aim);
    if (d < bd) { bd = d; target = e; }
  }
  if (!target) return false;
  setSkillCd(h, 'bolt', skillCdFor(p, 'bolt', B.cd));
  let jumps = w.hasEffect(p, 'chain_bolt') ? (p.altarBonus > 1 ? B.jumpsAltar : B.jumps) : 0;
  if (h.boltPrimed) {
    h.boltPrimed = false;
    jumps += 1;
    w.emit({ type: 'boltPrimed', pos: copy(h.pos), consumed: true });
    w.countBuild('primedBolt', 1, p);
  }
  let from: Vec = copy(h.pos);
  let cur: Enemy = target;
  let dmg = B.damage * spellMul(p);
  // Suprasarcină: încărcăturile sunt pe țintă (e.ai.charge, afișabile), per jucător.
  let first = dmg;
  if (w.hasEffect(p, 'overcharge')) {
    const O = B.overcharge;
    const slot = p.slot;
    if (target.ai.chargeSlot !== slot || w.time - (target.ai.chargeT ?? -1e9) > O.window) target.ai.charge = 0;
    target.ai.chargeSlot = slot;
    target.ai.chargeT = w.time;
    const c = (target.ai.charge ?? 0) + 1;
    if (c >= O.stacks) {
      target.ai.charge = 0;
      first = dmg * O.burstMul;
      w.emit({ type: 'overcharge', pos: copy(target.pos), enemyId: target.id, charge: c, burst: true });
      w.countBuild('overchargeBurst', 1, p);
    } else {
      target.ai.charge = c;
      w.emit({ type: 'overcharge', pos: copy(target.pos), enemyId: target.id, charge: c, burst: false });
    }
  }
  const hit = new Set<number>();
  for (let i = 0; i <= jumps; i++) {
    hit.add(cur.id);
    w.emit({ type: 'bolt', from: copy(from), to: copy(cur.pos), chain: i > 0 });
    const dir = norm(sub(cur.pos, from));
    const at = copy(cur.pos);
    damageEnemy(w, cur, i === 0 ? first : dmg, 'bolt', dir, B.knock);
    if (i === jumps) break;
    let next: Enemy | null = null, nd = Infinity;
    for (const e of w.enemies) {
      if (!e.alive || e.returnOnly || hit.has(e.id)) continue;
      const d = dist(e.pos, at);
      if (d <= B.chainRange + e.radius && d < nd) { nd = d; next = e; }
    }
    if (!next) break;
    from = at; cur = next; dmg *= B.chainMul;
  }
  return true;
}

// ───────── Sigiliu de jar ─────────

function placeSeal(w: World, p: Player) {
  const S = CFG.skills.seal;
  const h = p.hero;
  const to = sub(h.aim, h.pos);
  const l = len(to);
  const pos = l > S.range ? add(h.pos, scale(to, S.range / l)) : copy(h.aim);
  confineGeom(w.geom, pos, 0);
  setSkillCd(h, 'seal', skillCdFor(p, 'seal', S.cd));
  const dur = S.duration * gearOf(p).sealDurationMul;
  const explosive = w.hasEffect(p, 'explosive_seal');
  w.hazards.push({
    kind: 'seal', pos, radius: S.radius, life: dur, maxLife: dur, owner: p.id,
    explosive, dmgMul: spellMul(p), tickCd: 0.1, ext: 0, hearth: w.hasEffect(p, 'living_hearth'),
  });
  w.emit({ type: 'sealPlace', pos: copy(pos), radius: S.radius, duration: dur, explosive });
}
