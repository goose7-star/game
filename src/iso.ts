// Proiecția izometrică 2:1 (fără rotație de scenă). Lumea e un plan (x, y); ecranul e (sx, sy).
// Folosită de randare pentru desen și de input pentru a traduce WASD/cursor în coordonate de lume.
import type { Vec } from './sim/types';

export const ISO_Y = 0.5;

export function toScreen(x: number, y: number): Vec {
  return { x: x - y, y: (x + y) * ISO_Y };
}

export function toWorld(sx: number, sy: number): Vec {
  const a = sy / ISO_Y;
  return { x: (a + sx) / 2, y: (a - sx) / 2 };
}

/** O direcție pe ecran (de ex. W = (0,-1)) devine o direcție normalizată în lume. */
export function screenDirToWorld(dx: number, dy: number): Vec {
  if (dx === 0 && dy === 0) return { x: 0, y: 0 };
  const w = toWorld(dx, dy);
  const l = Math.hypot(w.x, w.y);
  return { x: w.x / l, y: w.y / l };
}
