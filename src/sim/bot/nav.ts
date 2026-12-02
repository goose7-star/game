// Deplasarea botului (Riven): direcție spre un punct, ocolind obstacolele circulare din w.geom și zonele periculoase.
// Camerele sunt convexe, deci doar obstacolele (clopot, stâlpi, cuptoare, altar) cer ocolire: punct tangent pe partea apropiată.
import { CFG } from '../config';
import { dist, distPointSeg, dot, norm, rot, sub } from '../math';
import type { Vec } from '../types';
import type { World } from '../world';
import { zoneAt, type Zone } from './perception';

const HR = CFG.hero.radius;

export function steer(w: World, from: Vec, to: Vec): Vec {
  const d = dist(from, to);
  if (d < 6) return { x: 0, y: 0 };
  const dir = norm(sub(to, from));
  let block: { wp: Vec; along: number } | null = null;
  for (const o of w.geom.obstacles) {
    const R = o.r + HR + 10;
    if (dist(to, o.pos) < R) continue; // ținta e lipită de obstacol: confine rezolvă
    const rel = sub(o.pos, from);
    const along = dot(rel, dir);
    if (along < -R * 0.3 || along > d + R) continue;
    if (distPointSeg(o.pos, from, to) >= R) continue;
    const n = { x: -dir.y, y: dir.x };
    const c = dot(sub(from, o.pos), n);
    const side = Math.abs(c) < 1 ? 1 : Math.sign(c);
    const wp = { x: o.pos.x + n.x * side * (R + 14), y: o.pos.y + n.y * side * (R + 14) };
    if (!block || along < block.along) block = { wp, along };
  }
  return block ? norm(sub(block.wp, from)) : dir;
}

/** Nu păși într-o zonă periculoasă din afara ei: rotește direcția sau oprește-te. */
export function avoidStep(zs: Zone[], from: Vec, dir: Vec): Vec {
  if (dir.x === 0 && dir.y === 0) return dir;
  if (zoneAt(zs, from)) return dir; // deja înăuntru: fuga e decisă în altă parte
  for (const a of [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]) {
    const r = a === 0 ? dir : rot(dir, a);
    const q = { x: from.x + r.x * 30, y: from.y + r.y * 30 };
    if (!zoneAt(zs, q)) return r;
  }
  return { x: 0, y: 0 };
}
