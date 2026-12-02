// Măsurătoare (Nyx): durata fiecărei camere și a bossului cu botul. Rulare: npx tsx tests/sim/measure_nyx.ts
import { World } from '../../src/sim/world';
const DT = 1 / 60;
export interface MeasureOpts { dungeon?: 'foundry' | 'crypt'; difficulty?: 'normal' | 'veteran'; branch?: boolean; maxSeconds?: number; /** bot nemuritor (până primește percepția ecourilor) */ immortal?: boolean }
export function measure(seed: number, ids: string[], o: MeasureOpts = {}) {
  const w = new World(seed, { players: ids.map(id => ({ id, name: id })) });
  if (o.dungeon || o.difficulty || o.branch) w.startExpedition(o.dungeon ?? 'foundry', o.difficulty ?? 'normal', { branch: o.branch });
  for (const p of w.players) w.setMode(p.id, 'auto_dungeon');
  w.drainEvents();
  const t0: Record<string, number> = { [w.director.rt.def.id]: 0 };
  let cur = w.director.rt.def.id, bossP2 = -1, hurt = 0, complete = false, branchDone = '';
  const dur: Record<string, number> = {};
  const lastRoom = w.director.rooms[w.director.rooms.length - 1].id;
  for (let i = 0; i < 60 * (o.maxSeconds ?? 1500) && !w.over; i++) {
    w.step(DT, {});
    if (o.immortal) for (const p of w.players) if (p.hero.alive) p.hero.hp = p.hero.maxHp;
    for (const e of w.drainEvents() as any[]) {
      if (e.type === 'roomEnter') { if (cur) dur[cur] = w.time - t0[cur]; cur = e.roomId; t0[cur] = w.time; }
      if ((e.type === 'bellCrack') && bossP2 < 0) bossP2 = w.time;
      if (e.type === 'heroHurt') hurt += e.amount;
      if (e.type === 'expeditionComplete') complete = true;
      if (e.type === 'branchDone') branchDone = e.kind;
    }
  }
  if (cur) dur[cur] = w.time - t0[cur];
  const b = w.enemies.find(e => e.kind === 'boss');
  const bossRoom = dur.bell !== undefined ? 'bell' : lastRoom;
  return { dur, total: w.time, phase: w.phase, p2: bossP2 >= 0 && t0[bossRoom] !== undefined ? bossP2 - t0[bossRoom] : -1, hurt, complete, branchDone, bossHp: b ? b.hp / b.maxHp : 0 };
}
if (process.argv[1]?.includes('measure_nyx')) {
  const cfgs: [string, string[], number[], MeasureOpts][] = [
    ['foundry solo', ['p1'], [1, 2, 3], {}],
    ['foundry duo', ['A', 'B'], [11, 12], {}],
    ['foundry branch', ['p1'], [1, 2], { branch: true }],
    ['foundry veteran', ['p1'], [1, 2], { difficulty: 'veteran', branch: true, immortal: true }],
    ['crypt solo', ['p1'], [1, 2, 3], { dungeon: 'crypt', immortal: true }],
    ['crypt duo', ['A', 'B'], [11, 12], { dungeon: 'crypt', immortal: true }],
    ['crypt veteran', ['p1'], [1, 2], { dungeon: 'crypt', difficulty: 'veteran', immortal: true }],
  ];
  for (const [name, ids, seeds, o] of cfgs) {
    for (const s of seeds) {
      const r = measure(s, ids, o);
      console.log(name, s, r.phase, 'total', r.total.toFixed(0), Object.entries(r.dur).map(([k, v]) => `${k}=${v.toFixed(0)}`).join(' '), 'p2@', r.p2.toFixed(0), 'dmg', r.hurt, r.branchDone, r.complete ? 'done' : '', 'bossHp', r.bossHp.toFixed(2));
    }
  }
}
