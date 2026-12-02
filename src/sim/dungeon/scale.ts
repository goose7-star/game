// Scalarea solo/duo (Nyx): numărul și viața inamicilor (și a bossului) cresc cu numărul de jucători conectați.
import type { EnemyKind, Enemy, Vec } from '../types';
import type { World } from '../world';
import { FOUNDRY } from './foundry';
import type { Scaling } from './types';

export interface ScaleInfo { players: number; enemyMul: number; hpMul: number; bossHpMul: number; /** Veteran: viața ×1.3 (inclusă în hpMul/bossHpMul). */ vetMul?: number }

/** Multiplicatorul dificultății Veteran pentru viață (1 în normal). */
export function vetHpMul(w: World): number {
  return (w as unknown as { director?: { vetHp?: number } }).director?.vetHp ?? 1;
}

export function scalingOf(w: World): Scaling {
  return (w as unknown as { director?: { def?: { scaling: Scaling } } }).director?.def?.scaling ?? FOUNDRY.scaling;
}

export function scaleOf(w: World, sc: Scaling = scalingOf(w)): ScaleInfo {
  const players = Math.max(1, w.players.filter(p => p.connected).length);
  const x = players - 1;
  const vm = vetHpMul(w);
  const r2 = (n: number) => Math.round(n * 1000) / 1000;
  return { players, enemyMul: 1 + sc.enemyCountPerExtra * x, hpMul: r2((1 + sc.enemyHpPerExtra * x) * vm), bossHpMul: r2((1 + sc.bossHpPerExtra * x) * vm), vetMul: vm };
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
