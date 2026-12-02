// Scalarea solo/duo (Nyx): numărul și viața inamicilor (și a bossului) cresc cu numărul de jucători conectați.
import type { EnemyKind, Enemy, Vec } from '../types';
import type { World } from '../world';
import { FOUNDRY } from './foundry';
import type { Scaling } from './types';

export interface ScaleInfo { players: number; enemyMul: number; hpMul: number; bossHpMul: number }

export function scalingOf(w: World): Scaling {
  return (w as unknown as { director?: { def?: { scaling: Scaling } } }).director?.def?.scaling ?? FOUNDRY.scaling;
}

export function scaleOf(w: World, sc: Scaling = scalingOf(w)): ScaleInfo {
  const players = Math.max(1, w.players.filter(p => p.connected).length);
  const x = players - 1;
  return { players, enemyMul: 1 + sc.enemyCountPerExtra * x, hpMul: 1 + sc.enemyHpPerExtra * x, bossHpMul: 1 + sc.bossHpPerExtra * x };
}

/** Numărul de inamici dintr-un grup de bază `n`, scalat. */
export function scaledCount(w: World, n: number, sc?: Scaling): number {
  return Math.max(1, Math.round(n * scaleOf(w, sc).enemyMul));
}

/** Apariție cu viața scalată (nu atinge manechinele/supapele). */
export function spawnScaled(w: World, kind: EnemyKind, pos: Vec, sc?: Scaling): Enemy {
  const e = w.spawnEnemy(kind, pos);
  const s = scaleOf(w, sc);
  const m = kind === 'boss' ? s.bossHpMul : kind === 'dummy' ? 1 : s.hpMul;
  if (m !== 1) { e.maxHp = Math.round(e.maxHp * m); e.hp = e.maxHp; }
  return e;
}
