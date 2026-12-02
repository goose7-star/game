// Măsurătoare (Nyx): durata fiecărei camere și a bossului cu botul. Rulare: npx tsx tests/sim/measure_nyx.ts
import { World } from '../../src/sim/world';
const DT = 1 / 60;
export function measure(seed: number, ids: string[]) {
  const w = new World(seed, { players: ids.map(id => ({ id, name: id })) });
  for (const p of w.players) w.setMode(p.id, 'auto_dungeon');
  const t0: Record<string, number> = {};
  let cur = '', bossP2 = -1, bossT0 = -1, hurt = 0;
  const dur: Record<string, number> = {};
  for (let i = 0; i < 60 * 1500 && !w.over; i++) {
    w.step(DT, {});
    for (const e of w.drainEvents() as any[]) {
      if (e.type === 'roomEnter') { if (cur) dur[cur] = w.time - t0[cur]; cur = e.roomId; t0[cur] = w.time; }
      if (e.type === 'bellCrack' && bossP2 < 0) bossP2 = w.time;
      if (e.type === 'heroHurt') hurt += e.amount;
    }
  }
  if (cur) dur[cur] = w.time - t0[cur];
  return { dur, total: w.time, phase: w.phase, p2: bossP2 >= 0 ? bossP2 - t0.bell : -1, hurt };
}
if (process.argv[1]?.includes('measure_nyx')) {
  for (const [name, ids, seeds] of [['solo', ['p1'], [1, 2, 3, 4, 5]], ['duo', ['A', 'B'], [11, 12, 13, 14, 15]]] as const) {
    for (const s of seeds) {
      const r = measure(s, [...ids]);
      console.log(name, s, r.phase, 'total', r.total.toFixed(0), Object.entries(r.dur).map(([k, v]) => `${k}=${v.toFixed(0)}`).join(' '), 'p2@', r.p2.toFixed(0), 'dmg', r.hurt);
    }
  }
}
