// Teste headless ale simulării (fără Phaser). Rulează cu: npm run test:sim
import { World } from '../../src/sim/world';
import type { InputState, Vec } from '../../src/sim/types';
import { norm, sub } from '../../src/sim/math';

const DT = 1 / 60;
let failures = 0;
const results: string[] = [];

export function check(name: string, ok: boolean, detail = '') {
  results.push(`${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures++;
}

export function input(over: Partial<InputState> = {}): InputState {
  return { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, meleePressed: false, spearPressed: false, dashPressed: false, ...over };
}

export function run(w: World, seconds: number, mk: (w: World) => InputState = () => input()) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) w.step(DT, mk(w));
}

/** Mergi spre un punct până ajungi (sau expiră timpul). */
export function walkTo(w: World, target: Vec, aim: Vec, maxT = 5) {
  let t = 0;
  while (t < maxT) {
    const d = sub(target, w.hero.pos);
    if (Math.hypot(d.x, d.y) < 8) break;
    w.step(DT, input({ move: norm(d), aim }));
    t += DT;
  }
}

export function clearEnemies(w: World) {
  w.enemies = [];
}

// ───────── Proba principală a conceptului: lovitură exclusiv la întoarcere ─────────
{
  const w = new World(1);
  w.debugSkipTo('arena');
  clearEnemies(w);
  w.hero.pos = { x: 0, y: 300 };
  const target = w.spawnEnemy('dummy', { x: 250, y: 300 });
  // Aruncăm în sus-dreapta, departe de țintă: traseul de zbor NU trece prin ea.
  const aim = { x: 250, y: 60 };
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 0.8, () => input({ aim }));
  const embedded = w.spear.state === 'embedded';
  const hpAfterThrow = target.hp;
  check('PoC: sulița se înfige la punctul țintit', embedded && Math.abs(w.spear.pos.x - 250) < 5 && Math.abs(w.spear.pos.y - 60) < 5,
    `stare=${w.spear.state} poz=(${w.spear.pos.x.toFixed(0)},${w.spear.pos.y.toFixed(0)})`);
  check('PoC: aruncarea nu atinge ținta', hpAfterThrow === target.maxHp);
  // Ne repoziționăm astfel încât ținta să fie între suliță și erou.
  walkTo(w, { x: 250, y: 470 }, aim);
  const events: string[] = [];
  w.step(DT, input({ aim, spearPressed: true }));
  for (let i = 0; i < 60 && w.spear.state !== 'held'; i++) {
    w.step(DT, input({ aim }));
    for (const e of w.drainEvents()) if (e.type === 'hit') events.push(e.source);
  }
  check('PoC: ținta e lovită de sulița care se întoarce', target.hp < target.maxHp && events.includes('return'), `surse=${events.join(',')}`);
  check('PoC: sulița revine în mână', w.spear.state === 'held');
}

// ───────── Retur spre poziția CURENTĂ (eroul se mișcă în timpul rechemării) ─────────
{
  const w = new World(2);
  w.debugSkipTo('arena');
  clearEnemies(w);
  w.hero.pos = { x: 0, y: 300 };
  const aim = { x: 0, y: -100 };
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 0.6, () => input({ aim }));
  const start = { ...w.spear.pos };
  w.step(DT, input({ aim, spearPressed: true }));
  // Eroul fuge spre dreapta-jos pe ecran în timp ce sulița se întoarce.
  let maxDev = 0;
  for (let i = 0; i < 120 && w.spear.state !== 'held'; i++) {
    w.step(DT, input({ aim, move: { x: 1, y: 0 } }));
    // Abaterea față de linia dreaptă spre poziția de la momentul rechemării (x = 0).
    maxDev = Math.max(maxDev, Math.abs(w.spear.pos.x - start.x));
  }
  check('Returul urmărește poziția curentă a eroului (traseu curbat)', w.spear.state === 'held' && maxDev > 15, `abatere max=${maxDev.toFixed(0)}`);
}

// ───────── Aruncare la marginea arenei: recuperabilă prin rechemare și pe jos ─────────
{
  const w = new World(3);
  w.debugSkipTo('arena');
  clearEnemies(w);
  w.hero.pos = { x: 300, y: 300 };
  const aim = { x: 2000, y: 2000 };
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 1, () => input({ aim }));
  check('Aruncarea spre perete se înfige în interiorul arenei', w.spear.state === 'embedded' && Math.hypot(w.spear.pos.x, w.spear.pos.y) < 540,
    `suprafață=${w.spear.surface}`);
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 1.5, () => input({ aim }));
  check('Rechemarea de la perete funcționează', w.spear.state === 'held');
  // Recuperare pe jos.
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 1, () => input({ aim }));
  const sp = { ...w.spear.pos };
  walkTo(w, sp, aim, 6);
  check('Sulița se poate ridica de jos de lângă perete', w.spear.state === 'held');
}

// ───────── Aruncarea în clopot ─────────
{
  const w = new World(4);
  w.debugSkipTo('arena');
  clearEnemies(w);
  w.hero.pos = { x: 250, y: 250 };
  const aim = { x: -200, y: -200 };
  w.step(DT, input({ aim, spearPressed: true }));
  run(w, 1, () => input({ aim }));
  check('Sulița se oprește în clopot', w.spear.state === 'embedded' && w.spear.surface === 'bell');
}

// Teste suplimentare (adăugate de Riven/Nyx) se înregistrează aici.
const extra = await import('./extra').catch(() => null);
if (extra && typeof extra.default === 'function') await extra.default({ check, input, run, walkTo, clearEnemies, DT });

console.log(results.join('\n'));
console.log(failures === 0 ? '\nToate testele simulării au trecut.' : `\n${failures} test(e) picate.`);
process.exit(failures === 0 ? 0 : 1);
