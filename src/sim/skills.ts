// Magiile active (Riven): Q — Fulger, E — Sigiliu de jar, plus runele lor și sinergia cu Cârligul despicat.
//  • Fulger: lovește inamicul cel mai apropiat de cursor (în rază de erou). Rună „Fulger în lanț”: sare la alți inamici.
//  • Sigiliu de jar: zonă de foc la sol, a jucătorului care l-a pus dar rănește orice inamic.
//    Rună „Jar exploziv”: la expirare explodează.
//  • Sinergie duo: un inamic tras de Cârlig printr-un sigiliu se aprinde (ignite); cel eliberat amețit în sigiliu
//    rămâne amețit (până la stunHoldMax); dâra „Jar pe lanț” care trece prin sigiliu îl prelungește.
import { CFG } from './config';
import { confineGeom } from './geom';
import { copy, dist, len, norm, sub, scale, add } from './math';
import type { Enemy, Hazard, InputState, Vec } from './types';
import { damageEnemy, type Player, type World } from './world';

type Seal = Extract<Hazard, { kind: 'seal' }>;

/** Apelat pentru jucătorul curent (w.cur), după erou și suliță. */
export function updateSkills(w: World, input: InputState, dt: number) {
  const p = w.cur;
  const h = p.hero;
  h.boltCd = Math.max(0, (h.boltCd ?? 0) - dt);
  h.sealCd = Math.max(0, (h.sealCd ?? 0) - dt);
  if (!h.alive || p.choosingRune || p.choosingMod) return;
  if (input.skill1Pressed && h.boltCd <= 0) castBolt(w, p);
  if (input.skill2Pressed && h.sealCd <= 0) placeSeal(w, p);
}

/** Pericolele/efectele magiilor: sigilii (daune, expirare, explozie) și arderea inamicilor aprinși. */
export function updateSkillEffects(w: World, dt: number) {
  const S = CFG.skills.seal;
  for (const hz of w.hazards) {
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
  // Arderea (de la ignite).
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
  w.cur = w.players[0];
  // (hazardele expirate sunt scoase de updateHazards, care rulează înaintea acestei funcții în pasul următor)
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

/** Sinergie cu Cârligul: inamicul tras de suliță trece printr-un sigiliu → „se aprinde” (o dată la igniteCd). */
export function igniteIfInSeal(w: World, e: Enemy) {
  const S = CFG.skills.seal;
  if (!e.alive) return;
  if (w.time - (e.ai.igniteT ?? -1e9) < S.igniteCd) return;
  const seal = w.hazards.find((hz): hz is Seal => hz.kind === 'seal' && hz.life > 0 && inSeal(hz, e));
  if (!seal) return;
  e.ai.igniteT = w.time;
  e.ai.burnT = S.burnTime;
  e.ai.burnCd = S.burnTickCd;
  e.ai.burnSlot = Math.max(0, w.players.indexOf(w.cur));
  e.ai.burnMul = w.cur.altarBonus;
  w.emit({ type: 'ignite', pos: copy(e.pos), enemyId: e.id });
  damageEnemy(w, e, S.igniteDamage * w.cur.altarBonus, 'ember');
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

function castBolt(w: World, p: Player) {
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
  if (!target) return;
  const cd = B.cd * p.loadout.gear.boltCdMul;
  h.boltCd = cd; h.boltCdMax = cd;
  const jumps = p.runes.includes('chain_bolt') ? (p.altarBonus > 1 ? B.jumpsAltar : B.jumps) : 0;
  let from: Vec = copy(h.pos);
  let cur: Enemy = target;
  let dmg = B.damage * p.altarBonus;
  const hit = new Set<number>();
  for (let i = 0; i <= jumps; i++) {
    hit.add(cur.id);
    w.emit({ type: 'bolt', from: copy(from), to: copy(cur.pos), chain: i > 0 });
    const dir = norm(sub(cur.pos, from));
    const at = copy(cur.pos);
    damageEnemy(w, cur, dmg, 'bolt', dir, B.knock);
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
}

function placeSeal(w: World, p: Player) {
  const S = CFG.skills.seal;
  const h = p.hero;
  const to = sub(h.aim, h.pos);
  const l = len(to);
  const pos = l > S.range ? add(h.pos, scale(to, S.range / l)) : copy(h.aim);
  confineGeom(w.geom, pos, 0);
  const cd = S.cd;
  h.sealCd = cd; h.sealCdMax = cd;
  const dur = S.duration * p.loadout.gear.sealDurationMul;
  w.hazards.push({
    kind: 'seal', pos, radius: S.radius, life: dur, maxLife: dur, owner: p.id,
    explosive: p.runes.includes('explosive_seal'), dmgMul: p.altarBonus, tickCd: 0.1, ext: 0,
  });
  w.emit({ type: 'sealPlace', pos: copy(pos), radius: S.radius, duration: dur, explosive: p.runes.includes('explosive_seal') });
}
