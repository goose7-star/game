// Ritmul partidei: tutorial → valuri → recompensă → boss (Nyx). Versiunea PoC: doar tutorialul.
import type { World } from './world';

export interface DirectorState {
  t: number;
  step: number;
}

export function initDirector(w: World): DirectorState {
  // Trei manechine, așezate astfel încât să le poți lovi doar la retur.
  w.spawnEnemy('dummy', { x: 60, y: 230 });
  w.spawnEnemy('dummy', { x: 230, y: 60 });
  w.spawnEnemy('dummy', { x: 170, y: 170 });
  w.emit({ type: 'message', text: 'Aruncă sulița dincolo de manechine (clic dreapta), apoi cheam-o înapoi prin ele.', duration: 6 });
  return { t: 0, step: 0 };
}

export function updateDirector(w: World, dt: number) {
  const d = w.director;
  d.t += dt;
}

/** Scurtătură de test (folosită de Vega prin __game.debug.skipTo): sare la o fază. Implementată de Nyx. */
export function debugSkipTo(_w: World, _phase: string) {}
