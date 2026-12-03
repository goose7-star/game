// Percepția botului (Riven): ținte, zone periculoase semnalizate, unde, puncte sigure. Doar citește starea World.
import { CFG } from '../config';
import { BOSS } from '../boss';
import { EN } from '../enemies';
import { CANTOR } from '../boss_cantor';
import { CR } from '../dungeon/variants';
import { inObstacle, insideGeom } from '../geom';
import { dist, distPointSeg, dot, len } from '../math';
import type { Enemy, Vec } from '../types';
import type { Player, World } from '../world';

/** Zonă periculoasă: cerc sau dreptunghi orientat (origine, direcție, lungime, semilățime). tti = timp până la impact (s). */
export type Zone =
  | { shape: 'circle'; c: Vec; r: number; tti: number; label: string }
  | { shape: 'rect'; o: Vec; dir: Vec; length: number; half: number; back: number; tti: number; label: string }
  /** Sector de inel (sectorul incins): raze [rIn, rOut], unghiuri [a0, a1] (a1 > a0). */
  | { shape: 'sector'; c: Vec; rIn: number; rOut: number; a0: number; a1: number; tti: number; label: string };

const HR = CFG.hero.radius;
/** Inelul clopotului nu rănește: fuga din el nu consumă eschiva (trebuie păstrată pentru undă). */
export const RING = 'Se ferește de clopot';
const M = 6; // marjă de siguranță
/** Ecoul devine zonă periculoasă în ultimele ~0,85 s ale întârzierii. */
export const ECHO_WARN = 0.85;

export function enemyName(e: Enemy): string {
  if (e.kind === 'grunt') return 'Zgură';
  if (e.kind === 'riveter') return 'Nituitor';
  if (e.kind === 'boss') return 'Turnătorul';
  if (e.ai.target) return 'Ținta';
  return e.ai.valve ? 'Supapă' : 'Manechin';
}

/** Inamic care poate fi atacat (ținta de antrenament a altarului e exclusă). */
export const attackable = (e: Enemy) => e.alive && !e.ai.target && !e.ai.locked;
export const isThreat = (e: Enemy) => e.alive && (e.kind === 'grunt' || e.kind === 'riveter' || e.kind === 'boss');

/** Alege o țintă după preferință dintr-o listă. */
export function pickByPref(list: Enemy[], from: Vec, pref: 'nearest' | 'weakest' | 'ranged', keepId: number | null): Enemy | null {
  if (!list.length) return null;
  let best: Enemy | null = null, bs = Infinity;
  for (const e of list) {
    const d = dist(e.pos, from);
    let s = d;
    if (pref === 'weakest') s = e.hp * 4 + d * 0.05;
    else if (pref === 'ranged') s = d + (e.kind === 'riveter' ? -2000 : 0);
    if (e.id === keepId) s -= pref === 'weakest' ? 20 : 60; // histerezis: nu sări între ținte
    if (s < bs) { bs = s; best = e; }
  }
  return best;
}

export function inZone(z: Zone, p: Vec, m = 0): boolean {
  if (z.shape === 'circle') return dist(p, z.c) < z.r + m;
  if (z.shape === 'sector') {
    const d = dist(p, z.c);
    if (d < z.rIn - m || d > z.rOut + m) return false;
    let da = (Math.atan2(p.y - z.c.y, p.x - z.c.x) - z.a0) % (Math.PI * 2);
    if (da < 0) da += Math.PI * 2;
    const ext = d > 1 ? m / d : 0;
    return da <= z.a1 - z.a0 + ext || da >= Math.PI * 2 - ext;
  }
  const rx = p.x - z.o.x, ry = p.y - z.o.y;
  const fwd = rx * z.dir.x + ry * z.dir.y;
  const lat = Math.abs(rx * -z.dir.y + ry * z.dir.x);
  return fwd > -z.back - m && fwd < z.length + m && lat < z.half + m;
}

/** Toate zonele periculoase active pentru eroul lui p (telegraph-uri, jeturi, cioburi, nituri în zbor, inelul clopotului). */
export function collectZones(w: World, p: Player): Zone[] {
  const zs: Zone[] = [];
  const h = p.hero;
  for (const e of w.enemies) {
    const t = e.telegraph;
    if (!e.alive || !t) continue;
    if (t.kind === 'circle') {
      // Punctul în care apare clona unui Ecou nu rănește.
      if (e.state === 'split') continue;
      const wind = e.variant === 'cantor' ? CANTOR.cryWindup : e.variant === 'elite' ? CR.elite.slamWindup : EN.grunt.windup;
      zs.push({ shape: 'circle', c: t.center, r: t.radius + HR * 0.6 + M, tti: (1 - t.progress) * wind, label: 'Evită lovitura' });
    } else if (t.kind === 'line') {
      // Cât timp urmărește eroul, fuga laterală nu ajută; zona contează după blocare.
      if (t.locked) zs.push({ shape: 'rect', o: t.from, dir: t.dir, length: t.length, half: EN.riveter.rivetRadius + HR + M, back: 0, tti: (1 - t.progress) * EN.riveter.aim + 0.03, label: 'Evită nitul' });
    } else if (t.kind === 'rect') {
      const wind = e.variant === 'cantor' ? CANTOR.noteWindup * (e.ai.cried ? CANTOR.fast : 1)
        : e.variant === 'echo' || e.variant === 'clone' ? CR.echo.windup
        : e.variant === 'elite' ? CR.elite.chargeWindup
        : e.ai.phase2 ? BOSS.slamWindup2 : BOSS.slamWindup;
      zs.push({ shape: 'rect', o: t.origin, dir: t.dir, length: t.length + HR * 0.5 + M, half: t.width / 2 + HR * 0.5 + M, back: HR * 0.5, tti: (1 - t.progress) * wind, label: 'Evită ciocanul' });
    } else if (t.kind === 'ring' && e.variant !== 'bellringer') { // bătaia Clopotarului cheamă un Ecou, nu rănește
      // Unda pornește de la marginea clopotului: nu sta lipit de inel (dash-ul n-ar avea loc).
      const dur = e.state === 'crackWindup' ? BOSS.crackWindup : e.state === 'bellGap' ? BOSS.waveGap : BOSS.bellWindup;
      zs.push({ shape: 'circle', c: t.center, r: t.radius + 40, tti: (1 - t.progress) * dur, label: RING });
    }
  }
  const room = w.director.rt.def;
  const idle = room.jetCycle?.idle ?? 1.8;
  for (const hz of w.hazards) {
    if (hz.kind === 'firejet') {
      let tti = Infinity;
      if (hz.state === 'fire') tti = 0;
      else if (hz.state === 'warn') tti = hz.warn - hz.t;
      else if (hz.t > idle - 0.35) tti = idle - hz.t + hz.warn;
      if (tti === Infinity) continue;
      zs.push({ shape: 'rect', o: hz.origin, dir: hz.dir, length: hz.length + HR * 0.5 + M, half: hz.width / 2 + HR * 0.5 + M, back: HR * 0.5 + M, tti, label: 'Evită jetul de foc' });
    } else if (hz.kind === 'shard' && hz.state === 'warn') {
      zs.push({ shape: 'circle', c: hz.pos, r: hz.radius + HR * 0.6 + M, tti: hz.warn - hz.t, label: 'Evită cioburile' });
    } else if (hz.kind === 'echo') {
      // Periculos în ultimele ECHO_WARN s ale întârzierii și cât lovește.
      const tti = hz.state === 'strike' ? 0 : (hz.n === 0 ? hz.delay : hz.gap) - hz.t;
      if (tti > ECHO_WARN) continue;
      if (hz.shape === 'circle') zs.push({ shape: 'circle', c: hz.path[0], r: hz.radius + HR * 0.6 + M, tti, label: 'Evită ecoul' });
      else {
        const L = dist(hz.path[0], hz.path[1]);
        if (L < 1) continue;
        const dir = { x: (hz.path[1].x - hz.path[0].x) / L, y: (hz.path[1].y - hz.path[0].y) / L };
        zs.push({ shape: 'rect', o: hz.path[0], dir, length: L + HR * 0.5 + M, half: hz.width / 2 + HR * 0.5 + M, back: HR * 0.5 + M, tti, label: 'Evită ecoul' });
      }
    } else if (hz.kind === 'hot_sector') {
      const tti = hz.state === 'hot' ? 0 : hz.warn - hz.t;
      const mg = HR * 0.5 + M;
      zs.push({ shape: 'sector', c: hz.center, rIn: hz.rIn - mg, rOut: hz.rOut + mg, a0: hz.a0, a1: hz.a1, tti, label: 'Evită sectorul încins' });
    } else if (hz.kind === 'plate' && hz.state !== 'idle') {
      const tti = hz.state === 'lit' ? 0 : Math.max(0, (room.plates?.warn ?? 0.8) - hz.t);
      zs.push({ shape: 'circle', c: hz.pos, r: hz.radius + HR * 0.4 + M, tti, label: 'Evită placa' });
    }
  }
  for (const pr of w.projectiles) {
    const sp = len(pr.vel);
    if (sp < 1) continue;
    const dir = { x: pr.vel.x / sp, y: pr.vel.y / sp };
    const along = dot({ x: h.pos.x - pr.pos.x, y: h.pos.y - pr.pos.y }, dir);
    if (along < -HR) continue;
    zs.push({ shape: 'rect', o: pr.pos, dir, length: Math.min(sp * pr.life, sp * 0.6), half: pr.radius + HR + M, back: 0, tti: Math.max(0, along) / sp, label: 'Evită nitul' });
  }
  return zs;
}

/** Cea mai urgentă zonă care conține punctul (sau null). */
export function zoneAt(zs: Zone[], p: Vec, m = 0): Zone | null {
  let best: Zone | null = null;
  for (const z of zs) if (inZone(z, p, m) && (!best || z.tti < best.tti)) best = z;
  return best;
}

export function safeSpot(w: World, p: Vec, zs: Zone[], m = 0): boolean {
  return insideGeom(w.geom, p, HR + 6) && !inObstacle(w.geom, p, HR + 4) && !zoneAt(zs, p, m) && !bodyAt(w, p);
}

/** Punctul e ocupat de corpul unui inamic mare (boss, elită, Clopotar) — eroul nu poate sta acolo. */
export function bodyAt(w: World, p: Vec): boolean {
  return w.enemies.some(e => e.alive && e.kind !== 'dummy' && !e.hooked && e.radius >= 22 && dist(p, e.pos) < e.radius + HR + 4);
}

const DIRS: Vec[] = Array.from({ length: 16 }, (_, k) => ({ x: Math.cos((k * Math.PI) / 8), y: Math.sin((k * Math.PI) / 8) }));

/** Cel mai apropiat punct sigur în jurul lui `from` (preferă direcția spre `goal`). 80 de candidați, fără alocări mari. */
export function findSafe(w: World, zs: Zone[], from: Vec, goal: Vec | null): Vec | null {
  let best: Vec | null = null, bs = Infinity;
  for (const r of [34, 60, 92, 130, 175, 230]) {
    for (const d of DIRS) {
      const q = { x: from.x + d.x * r, y: from.y + d.y * r };
      if (!safeSpot(w, q, zs, 4)) continue;
      const s = r + (goal ? 0.2 * dist(q, goal) : 0);
      if (s < bs) { bs = s; best = q; }
    }
    if (best && bs < r * 1.6) break;
  }
  return best;
}

/** Undele clopotului: întoarce unda care atinge eroul în cadrul următor (cât să eschiveze acum), sau null. */
export function waveIncoming(w: World, p: Player, dt: number): { center: Vec } | null {
  const h = p.hero;
  for (const hz of w.hazards) {
    if (hz.kind !== 'wave' || hz.hitPids?.includes(p.id)) continue;
    const d = dist(h.pos, hz.center);
    const gap = d - (hz.thickness / 2 + HR * 0.5) - hz.r;
    if (gap > -6 && gap < hz.speed * Math.max(dt, 1 / 60) * 1.5 + 10) return { center: hz.center };
  }
  // Unda care pornește chiar acum de la clopot, cu eroul lipit de el (după prima undă a clopotului dublu).
  for (const e of w.enemies) {
    if (!e.alive || e.kind !== 'boss' || (e.state !== 'bellWindup' && e.state !== 'bellGap')) continue;
    const left = (e.state === 'bellGap' ? BOSS.waveGap : BOSS.bellWindup) - e.stateT;
    const br = w.geom.obstacles.find(o => o.kind === 'bell')?.r ?? CFG.arena.bellRadius;
    const gap = len(h.pos) - (BOSS.waveThickness / 2 + HR * 0.5) - br;
    if (left <= Math.max(dt, 1 / 60) * 1.5 && gap < BOSS.waveSpeed * Math.max(dt, 1 / 60) * 1.5 + 10) return { center: { x: 0, y: 0 } };
  }
  return null;
}

/** Numărul de inamici aflați pe segmentul spear.pos → hero.pos (traseul real al rechemării acum). */
export function returnLineHits(w: World, p: Player): number {
  const s = p.spear, h = p.hero;
  let n = 0;
  for (const e of w.enemies) {
    if (!attackable(e) || e.hooked) continue;
    if (distPointSeg(e.pos, s.pos, h.pos) > e.radius + CFG.spear.returnRadius - 3) continue;
    // În zbor: doar după ce sulița a trecut de inamic (rechemarea „de dincolo” de țintă).
    if (s.state === 'flying' && (e.pos.x - s.pos.x) * s.dir.x + (e.pos.y - s.pos.y) * s.dir.y > -e.radius) continue;
    n++;
  }
  return n;
}
