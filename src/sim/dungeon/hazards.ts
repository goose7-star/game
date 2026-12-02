// Pericole noi ale etapei 2 (Nyx): ecouri (Cantorul), sector incins (Turnătorul Veteran), plăci (provocarea de poziționare).
// Toate sunt semnalizate: o fază de avertizare măsurabilă înainte de orice daună.
import { copy, dist, distPointSeg } from '../math';
import type { Hazard, Vec } from '../types';
import { damageHero, type World } from '../world';

export const ECHO = { delay: 1.6, strike: 0.45, gap: 0.9 } as const;
export const HOT = { warn: 0.9, life: 7, damage: 7, tick: 0.5, arc: 1.4 } as const;

type Echo = Extract<Hazard, { kind: 'echo' }>;
type Hot = Extract<Hazard, { kind: 'hot_sector' }>;
type Plate = Extract<Hazard, { kind: 'plate' }>;

/** Lasă un ecou pe podea: repetă după `delay` s traseul dat (linie [de la, la] cu `width`, sau cerc [centru] cu `radius`). */
export function addEcho(
  w: World,
  o: { shape: 'line' | 'circle'; path: Vec[]; width?: number; radius?: number; damage: number; repeats?: number; delay?: number; extra?: boolean; avoid?: Vec[] },
): Echo {
  const hz: Echo = {
    kind: 'echo', shape: o.shape, path: o.path.map(copy), width: o.width ?? 60, radius: o.radius ?? 60,
    delay: o.delay ?? ECHO.delay, gap: ECHO.gap, strike: ECHO.strike, t: 0, state: 'mark', n: 0, repeats: o.repeats ?? 1,
    damage: o.damage, hit: [],
  };
  if (o.extra) hz.extra = true;
  if (o.avoid) hz.avoid = o.avoid.map(copy);
  w.hazards.push(hz);
  w.emit({ type: 'echoMark', pos: copy(o.path[0]), shape: o.shape });
  return hz;
}

/** Eroul e în amprenta ecoului? */
export function inEcho(hz: Echo, p: Vec, hr: number): boolean {
  if (hz.shape === 'circle') return dist(p, hz.path[0]) < hz.radius + hr * 0.6;
  return distPointSeg(p, hz.path[0], hz.path[1]) < hz.width / 2 + hr * 0.5;
}

export function updateEchoes(w: World, dt: number) {
  const saved = w.cur;
  let any = false;
  for (const hz of w.hazards) {
    if (hz.kind !== 'echo') continue;
    any = true;
    hz.t += dt;
    if (hz.state === 'mark' && hz.t >= (hz.n === 0 ? hz.delay : hz.gap)) {
      hz.state = 'strike'; hz.t = 0; hz.hit = [];
      w.emit({ type: 'echoStrike', pos: copy(hz.path[0]), shape: hz.shape });
    }
    if (hz.state === 'strike') {
      for (const pl of w.players) {
        const h = pl.hero;
        if (!h.alive || hz.hit.includes(pl.id) || !inEcho(hz, h.pos, h.radius)) continue;
        w.cur = pl;
        if (damageHero(w, hz.damage, 'echo', hz.shape === 'circle' ? hz.path[0] : hz.path[0])) hz.hit.push(pl.id);
      }
      if (hz.t >= hz.strike) {
        hz.n++;
        if (hz.n < hz.repeats) { hz.state = 'mark'; hz.t = 0; }
      }
    }
  }
  w.cur = saved;
  if (any) w.hazards = w.hazards.filter(hz => !(hz.kind === 'echo' && hz.n >= hz.repeats));
}

/** Unghiul punctului față de centru, în [0, 2π). */
const angOf = (c: Vec, p: Vec) => { const a = Math.atan2(p.y - c.y, p.x - c.x); return a < 0 ? a + Math.PI * 2 : a; };

export function inHotSector(hz: Hot, p: Vec, hr = 0): boolean {
  const d = dist(p, hz.center);
  if (d < hz.rIn - hr || d > hz.rOut + hr) return false;
  const span = hz.a1 - hz.a0;
  let da = (angOf(hz.center, p) - hz.a0) % (Math.PI * 2);
  if (da < 0) da += Math.PI * 2;
  return da <= span;
}

/** Sectorul incins al Turnătorului Veteran, centrat pe `angle`, cu cale de evitare prin sectorul rece alăturat. */
export function addHotSector(w: World, center: Vec, rIn: number, rOut: number, angle: number): Hot {
  w.hazards = w.hazards.filter(h => h.kind !== 'hot_sector');
  const a0 = angle - HOT.arc / 2, a1 = angle + HOT.arc / 2;
  const mid = (rIn + rOut) / 2;
  const P = (a: number, r: number): Vec => ({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r });
  const hz: Hot = {
    kind: 'hot_sector', center: copy(center), rIn, rOut, a0, a1, state: 'warn', t: 0, warn: HOT.warn, life: HOT.life,
    damage: HOT.damage, tickCd: HOT.tick,
    avoid: [P(a1 + 0.25, rIn + 40), P(a1 + 0.55, mid), P(a1 + 0.95, mid)],
  };
  w.hazards.push(hz);
  return hz;
}

export function updateHotSectors(w: World, dt: number) {
  const saved = w.cur;
  for (const hz of w.hazards) {
    if (hz.kind !== 'hot_sector') continue;
    hz.t += dt;
    if (hz.state === 'warn' && hz.t >= hz.warn) { hz.state = 'hot'; hz.t = 0; hz.tickCd = 0; }
    if (hz.state === 'hot') {
      hz.tickCd -= dt;
      if (hz.tickCd <= 0) {
        hz.tickCd += HOT.tick;
        for (const pl of w.players) {
          if (pl.hero.alive && inHotSector(hz, pl.hero.pos, pl.hero.radius * 0.5)) { w.cur = pl; damageHero(w, hz.damage, 'hot', hz.center); }
        }
      }
    }
  }
  w.cur = saved;
  w.hazards = w.hazards.filter(hz => !(hz.kind === 'hot_sector' && hz.state === 'hot' && hz.t >= hz.life));
}

/** Plăcile (fixturi): starea fiecăreia după pasul curent al tiparului. `t` = secunde de la începutul provocării. */
export function plateStep(plates: NonNullable<import('./types').RoomDef['plates']>, t: number): { k: number; lit: number[]; phase: number } {
  const dur = plates.warn + plates.lit + plates.rest;
  if (t < 0) return { k: -1, lit: [], phase: 0 };
  const k = Math.floor(t / dur);
  const set = new Set<number>(plates.patterns[k % plates.patterns.length]);
  // Mai târziu, două tipare se suprapun (rămân mereu plăci libere).
  if (k >= 5) {
    const both = new Set<number>([...set, ...plates.patterns[(k * 3 + 1) % plates.patterns.length]]);
    if (both.size <= plates.pos.length - 3) for (const i of both) set.add(i);
  }
  return { k, lit: [...set], phase: t - k * dur };
}

export function updatePlates(w: World, plates: NonNullable<import('./types').RoomDef['plates']>, t: number, hitStep: Record<string, number>) {
  const { k, lit, phase } = plateStep(plates, t);
  const saved = w.cur;
  let i = 0;
  for (const hz of w.hazards) {
    if (hz.kind !== 'plate') continue;
    const on = lit.includes(i);
    let st: Plate['state'] = 'idle', tt = 0;
    if (on && phase < plates.warn) { st = 'warn'; tt = phase; }
    else if (on && phase < plates.warn + plates.lit) { st = 'lit'; tt = phase - plates.warn; }
    hz.state = st; hz.t = tt;
    if (st === 'lit') {
      for (const pl of w.players) {
        const h = pl.hero;
        if (!h.alive || hitStep[pl.id + ':' + i] === k || dist(h.pos, hz.pos) >= hz.radius + h.radius * 0.4) continue;
        w.cur = pl;
        if (damageHero(w, hz.damage, 'plate', hz.pos)) hitStep[pl.id + ':' + i] = k;
      }
    }
    i++;
  }
  w.cur = saved;
}
