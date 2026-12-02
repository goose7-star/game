// Geometria camerei curente (Atlas). Fiecare cameră de dungeon e o formă convexă centrată în (0,0)
// plus obstacole circulare (clopotul, stâlpi, cuptoare). Toate regulile de coliziune trec pe aici,
// ca o cameră nouă să nu ceară modificări în erou, suliță sau inamici.
import { CFG } from './config';
import { clamp, len, segCircleEnter } from './math';
import type { Vec } from './types';

export type RoomShape =
  | { type: 'circle'; r: number }
  /** Dreptunghi în coordonate de lume: x ∈ [-hw, hw], y ∈ [-hh, hh]. */
  | { type: 'rect'; hw: number; hh: number };

export type ObstacleKind = 'bell' | 'pillar' | 'furnace' | 'altar' | 'building' | 'stall' | 'conductor';
export interface Obstacle { pos: Vec; r: number; kind: ObstacleKind }

export interface RoomGeom {
  shape: RoomShape;
  obstacles: Obstacle[];
}

/** Arena prototipului: cerc cu clopotul uriaș în centru. */
export function bellArenaGeom(): RoomGeom {
  return {
    shape: { type: 'circle', r: CFG.arena.radius },
    obstacles: [{ pos: { x: 0, y: 0 }, r: CFG.arena.bellRadius, kind: 'bell' }],
  };
}

/** Ține punctul p (rază r) în cameră și în afara obstacolelor. Returnează true dacă a atins peretele. */
export function confineGeom(g: RoomGeom, p: Vec, r: number): boolean {
  let hit = false;
  const s = g.shape;
  if (s.type === 'circle') {
    const R = s.r - r;
    const d = len(p);
    if (d > R) { p.x *= R / d; p.y *= R / d; hit = true; }
  } else {
    const nx = clamp(p.x, -s.hw + r, s.hw - r), ny = clamp(p.y, -s.hh + r, s.hh - r);
    if (nx !== p.x || ny !== p.y) hit = true;
    p.x = nx; p.y = ny;
  }
  for (const o of g.obstacles) {
    const dx = p.x - o.pos.x, dy = p.y - o.pos.y;
    const d = Math.hypot(dx, dy), B = o.r + r;
    if (d < B) {
      const nx = d > 1e-3 ? dx / d : 1, ny = d > 1e-3 ? dy / d : 0;
      p.x = o.pos.x + nx * B; p.y = o.pos.y + ny * B;
    }
  }
  return hit;
}

/** Punctul e în interiorul camerei (cu marja m față de perete)? */
export function insideGeom(g: RoomGeom, p: Vec, m = 0): boolean {
  const s = g.shape;
  if (s.type === 'circle') return len(p) <= s.r - m;
  return Math.abs(p.x) <= s.hw - m && Math.abs(p.y) <= s.hh - m;
}

/** Punctul e într-un obstacol? */
export function inObstacle(g: RoomGeom, p: Vec, m = 0): boolean {
  return g.obstacles.some(o => Math.hypot(p.x - o.pos.x, p.y - o.pos.y) < o.r + m);
}

/**
 * Primul impact al segmentului a→b cu peretele camerei (cu marja m spre interior) sau cu un obstacol.
 * Returnează punctul de impact și suprafața, sau null.
 */
export function segHit(g: RoomGeom, a: Vec, b: Vec, m = 14): { t: number; surface: 'wall' | 'bell' | ObstacleKind } | null {
  let best: { t: number; surface: 'wall' | 'bell' | ObstacleKind } | null = null;
  for (const o of g.obstacles) {
    const t = segCircleEnter(a, b, o.pos, o.r + 2);
    if (t !== null && t > 0 && (!best || t < best.t)) best = { t, surface: o.kind };
  }
  if (!insideGeom(g, b, m)) {
    // Căutare binară a ieșirii din formă (forma e convexă, a e înăuntru).
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      const q = { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
      if (insideGeom(g, q, m)) lo = mid; else hi = mid;
    }
    if (!best || lo < best.t) best = { t: lo, surface: 'wall' };
  }
  return best;
}
