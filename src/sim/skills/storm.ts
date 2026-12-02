// Furtuna celor Trei Fulgere (Riven): trei paratrăsnete în triunghi echilateral la cursor.
//  charge (contur vizibil, `delay`) → descărcare: arcul trece rod0→rod1→rod2→rod0 (edgeT pe latură), rănind ce e lângă laturi.
//  CENTRUL: dacă sulița proprietarului e `embedded` în interiorul triunghiului în momentul descărcării
//  (lightning_tip: și până la tipMargin în afara laturilor), un arc suplimentar lovește poziția suliței.
//  storm_eye: a doua descărcare centrală după eyeDelay. storm_front: după închidere, fiecare paratrăsnet
//  lovește cel mai apropiat inamic din exterior aflat în frontRange.
import { CFG } from '../config';
import { add, copy, dist, distPointSeg, len, norm, scale, sub } from '../math';
import { confineGeom, inObstacle, insideGeom } from '../geom';
import type { Hazard, Vec } from '../types';
import { damageEnemy, type Player, type World } from '../world';
import { setSkillCd, skillCdFor, spellMul } from './common';

type Storm = Extract<Hazard, { kind: 'storm' }>;

const ANGLES = [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];

export function stormRods(c: Vec, R: number): [Vec, Vec, Vec] {
  return ANGLES.map(a => ({ x: c.x + Math.cos(a) * R, y: c.y + Math.sin(a) * R })) as [Vec, Vec, Vec];
}

const rodOk = (w: World, q: Vec, m: number) => insideGeom(w.geom, q, m) && !inObstacle(w.geom, q, m);

/**
 * Centrul triunghiului pentru o țintire: limitat la `range` de erou, apoi mutat spre interior până când
 * toate cele trei paratrăsnete sunt în cameră și în afara obstacolelor.
 */
export function stormCenterFor(w: World, from: Vec, aim: Vec): Vec {
  const S = CFG.skills.storm;
  const to = sub(aim, from);
  const l = len(to);
  let c = l > S.range ? add(from, scale(to, S.range / l)) : copy(aim);
  const m = S.rodMargin;
  for (let i = 0; i < 60; i++) {
    const rods = stormRods(c, S.triRadius);
    if (rods.every(q => rodOk(w, q, m))) return c;
    let px = 0, py = 0;
    for (const q of rods) {
      const k = copy(q);
      confineGeom(w.geom, k, m + 1);
      px += k.x - q.x; py += k.y - q.y;
    }
    // Împingerile se pot anula (de ex. clopot între paratrăsnete): alunecă spre centrul camerei.
    if (Math.hypot(px, py) < 0.5) { const d = norm(scale(c, -1)); px = d.x * 8; py = d.y * 8; }
    c = { x: c.x + px, y: c.y + py };
  }
  // Rezervă: caută pe linia spre eroul (care e mereu într-un loc valid) primul centru bun.
  for (let k = 1; k <= 20; k++) {
    const q = add(c, scale(sub(from, c), k / 20));
    if (stormRods(q, S.triRadius).every(r => rodOk(w, r, m))) return q;
  }
  return copy(from);
}

/** Punctul e în interiorul triunghiului? */
export function inTriangle(p: Vec, t: [Vec, Vec, Vec]): boolean {
  const s = (a: Vec, b: Vec) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  const d1 = s(t[0], t[1]), d2 = s(t[1], t[2]), d3 = s(t[2], t[0]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** Distanța de la punct la conturul triunghiului. */
export function triEdgeDist(p: Vec, t: [Vec, Vec, Vec]): number {
  return Math.min(distPointSeg(p, t[0], t[1]), distPointSeg(p, t[1], t[2]), distPointSeg(p, t[2], t[0]));
}

/** Sulița proprietarului e conductor valid pentru centrul acestei furtuni (acum)? */
export function spearConducts(w: World, hz: Storm): boolean {
  const o = w.player(hz.spearOwner);
  if (!o || o.spear.state !== 'embedded') return false;
  const sp = o.spear.pos;
  if (inTriangle(sp, hz.rods)) return true;
  return hz.tip && triEdgeDist(sp, hz.rods) <= CFG.skills.storm.tipMargin;
}

export function castStorm(w: World, p: Player) {
  const S = CFG.skills.storm;
  const h = p.hero;
  setSkillCd(h, 'storm', skillCdFor(p, 'storm', S.cd));
  const center = stormCenterFor(w, h.pos, h.aim);
  const rods = stormRods(center, S.triRadius);
  const hz: Storm = {
    kind: 'storm', center, rods, t: 0, delay: S.delay, stage: 'charge', edge: 0,
    spearOwner: p.id, owner: p.id, spearReady: false, dmgMul: spellMul(p),
    eye: w.hasEffect(p, 'storm_eye'), front: w.hasEffect(p, 'storm_front'), tip: w.hasEffect(p, 'lightning_tip'), hitIds: [],
  };
  hz.spearReady = spearConducts(w, hz);
  w.hazards.push(hz);
  w.emit({ type: 'stormPlace', pos: copy(center), rods: rods.map(copy), delay: S.delay });
}

function strikeCenter(w: World, hz: Storm, pos: Vec, mul: number, second: boolean) {
  const S = CFG.skills.storm;
  w.emit({ type: 'stormCenter', pos: copy(pos), second });
  for (const e of w.enemies) {
    if (!e.alive) continue;
    const d = dist(e.pos, pos);
    if (d > S.centerRadius + e.radius * 0.5) continue;
    damageEnemy(w, e, S.centerDamage * mul * hz.dmgMul, 'storm', d > 1e-3 ? norm(sub(e.pos, pos)) : undefined, 80);
  }
}

/** Avansează furtuna (apelat cu w.cur = proprietarul). Întoarce false când s-a terminat. */
export function updateStorm(w: World, hz: Storm, dt: number): boolean {
  const S = CFG.skills.storm;
  hz.t += dt;
  if (hz.stage === 'charge') {
    hz.spearReady = spearConducts(w, hz);
    if (hz.t < hz.delay) return true;
    // Momentul descărcării: centrul se decide ACUM.
    hz.stage = 'arc';
    if (hz.spearReady) {
      const o = w.player(hz.spearOwner)!;
      hz.centerActive = true;
      hz.centerPos = copy(o.spear.pos);
      w.countBuild('stormCenter', 1, w.player(hz.owner) ?? w.cur);
      strikeCenter(w, hz, hz.centerPos, 1, false);
    } else hz.centerActive = false;
    hz.spearReady = false;
  }
  // Laturile: latura k pornește la delay + k·edgeT.
  while (hz.edge < 3 && hz.t >= hz.delay + hz.edge * S.edgeT) {
    const a = hz.rods[hz.edge], b = hz.rods[(hz.edge + 1) % 3];
    w.emit({ type: 'stormArc', from: copy(a), to: copy(b) });
    for (const e of w.enemies) {
      if (!e.alive || hz.hitIds.includes(e.id)) continue;
      if (distPointSeg(e.pos, a, b) > S.arcWidth + e.radius * 0.5) continue;
      hz.hitIds.push(e.id);
      damageEnemy(w, e, S.damage * hz.dmgMul, 'storm', norm(sub(e.pos, hz.center)), 60);
    }
    hz.edge++;
  }
  if (hz.centerActive && hz.eye && !hz.eyeDone && hz.t >= hz.delay + S.eyeDelay) {
    hz.eyeDone = true;
    strikeCenter(w, hz, hz.centerPos!, 0.6, true);
  }
  const closedT = hz.delay + 3 * S.edgeT;
  if (hz.edge >= 3 && hz.front && !hz.frontDone && hz.t >= closedT) {
    hz.frontDone = true;
    for (const r of hz.rods) {
      let best = null as null | typeof w.enemies[number], bd = Infinity;
      for (const e of w.enemies) {
        if (!e.alive || e.returnOnly || inTriangle(e.pos, hz.rods)) continue;
        const d = dist(e.pos, r);
        if (d <= S.frontRange + e.radius && d < bd) { bd = d; best = e; }
      }
      if (!best) continue;
      w.emit({ type: 'stormFront', from: copy(r), to: copy(best.pos), enemyId: best.id });
      damageEnemy(w, best, S.frontDamage * hz.dmgMul, 'storm', norm(sub(best.pos, r)), 60);
    }
  }
  const eyePending = hz.centerActive && hz.eye && !hz.eyeDone;
  const frontPending = hz.front && !hz.frontDone;
  if (hz.edge >= 3 && !eyePending && !frontPending && hz.t >= closedT) { hz.stage = 'done'; return false; }
  return true;
}
