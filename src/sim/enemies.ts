// Inamici (Nyx). Versiunea PoC: doar manechinele din tutorial.
import { copy } from './math';
import type { Enemy, EnemyKind, Vec } from './types';
import type { World } from './world';

const STATS: Record<EnemyKind, { hp: number; radius: number; light: boolean }> = {
  dummy: { hp: 26, radius: 20, light: false },
  grunt: { hp: 30, radius: 17, light: true },
  riveter: { hp: 26, radius: 17, light: true },
  boss: { hp: 600, radius: 46, light: false },
};

export function makeEnemy(w: World, kind: EnemyKind, pos: Vec): Enemy {
  const st = STATS[kind];
  return {
    id: w.id(), kind, pos: copy(pos), vel: { x: 0, y: 0 }, facing: { x: 1, y: 0 },
    radius: st.radius, hp: st.hp, maxHp: st.hp, alive: true, light: st.light,
    state: 'idle', stateT: 0, telegraph: null, vulnerable: false, stun: 0, hitFlash: 0,
    knock: { x: 0, y: 0 }, hooked: false, emberCd: 0, returnOnly: kind === 'dummy', ai: {},
  };
}

export function updateEnemies(w: World, dt: number) {
  for (const e of w.enemies) {
    if (!e.alive) continue;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.stateT += dt;
    if (e.hooked) continue;
    // Împingerea din lovituri, amortizată.
    e.pos.x += e.knock.x * dt; e.pos.y += e.knock.y * dt;
    const damp = Math.exp(-10 * dt);
    e.knock.x *= damp; e.knock.y *= damp;
    if (e.kind === 'dummy') { e.knock.x = 0; e.knock.y = 0; }
  }
}
