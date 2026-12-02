// Cantorul Orb (Nyx): bossul Criptei Ecourilor. Atacurile lui (linii, cercuri) lasă ECOURI pe podea (hazard 'echo'):
// fantoma repetă traseul loviturii după ~1,6 s. Fiecare atac are telegraph și fereastră de contraatac (vulnerable).
// Ciclul fazei 1: notă (linie) → acord (cercuri) → notă → acord. La 50%: strigătul (cry, cerc în jurul lui) → amețit,
// apoi FAZA 2: ecourile se dublează (a doua lovitură după ~0,9 s), ritm mai rapid, mai multe cercuri; ciclu: notă, acord, notă.
// Veteran: după fiecare notă, un ecou suplimentar traversează ruta de retragere pe care stai (cale liberă de partea cealaltă).
// Stări (e.state): spawn | idle | noteWindup | noteRecover | chordWindup | chordRecover | cryWindup | stunned
import { add, copy, dirTo, dist, dot, scale, sub, perp } from './math';
import { confineGeom } from './geom';
import type { Enemy, Vec } from './types';
import { damageHero, type World } from './world';
import { scaleOf } from './dungeon/scale';
import { addEcho, ECHO } from './dungeon/hazards';
import { spawnVariant } from './dungeon/variants';

export const CANTOR = {
  hp: 4200, radius: 40, speed: 85, spawnTime: 1.4, approachMax: 2.6, noteRange: 400,
  noteWindup: 1.0, noteTrack: 0.55, noteLength: 560, noteWidth: 74, noteDamage: 26, noteRecover: 1.6,
  chordWarn: 1.1, chordRadius: 66, chordDamage: 20, chordRing: 3, chordRingR: 135, chordRecover: 1.9,
  cryWindup: 1.3, cryRadius: 190, cryDamage: 18, cryStun: 2.6,
  /** Ecoul repetă cu daune ușor mai mici decât lovitura originală. */
  echoDmgMul: 0.85,
  phase2Hp: 0.5, phase1Floor: 0.5, phase2Floor: 0.1, phase2Attacks: 3, minFloorHp: 90,
  /** Faza 2: windup-urile se scurtează. */
  fast: 0.85,
  extraOffset: 150, extraLen: 430, extraWidth: 64, extraDelay: 1.9,
} as const;

export function initCantor(e: Enemy) {
  e.variant = 'cantor';
  e.state = 'spawn';
  e.radius = CANTOR.radius;
  e.hp = e.maxHp = CANTOR.hp;
  e.ai = { cantor: 1, cycle: 0, p2n: 0, phase2: 0, cried: 0, crackNext: 0, sawNote: 0, sawChord: 0, sawEcho: 0, dx: 1, dy: 0, n: 0 };
}

/** Apariția Cantorului cu viața scalată (jucători + Veteran). */
export function spawnCantor(w: World, pos: Vec): Enemy {
  const e = w.spawnEnemy('boss', pos);
  initCantor(e);
  const m = scaleOf(w).bossHpMul;
  if (m !== 1) { e.maxHp = Math.round(e.maxHp * m); e.hp = e.maxHp; }
  return e;
}

export function cantorFloor(e: Enemy): number {
  const A = e.ai;
  if (!A.cried) return Math.max(CANTOR.minFloorHp, Math.floor(e.maxHp * CANTOR.phase1Floor));
  if (A.p2n < CANTOR.phase2Attacks) return Math.max(CANTOR.minFloorHp, Math.ceil(e.maxHp * CANTOR.phase2Floor));
  return 0;
}

const setSt = (e: Enemy, s: string) => { e.state = s; e.stateT = 0; };
const say = (w: World, text: string, duration = 5) => w.emit({ type: 'message', text, duration });
const isVet = (w: World) => !!w.director.vet;

function nextAttack(A: Record<string, number>): 'note' | 'chord' {
  return A.cycle % 2 === 0 ? 'note' : 'chord';
}
function endAttack(A: Record<string, number>) {
  A.cycle++;
  if (A.cried) A.p2n++;
}

function moveToward(e: Enemy, dir: Vec, speed: number, dt: number) {
  const slow = (e as unknown as { slowT?: number }).slowT;
  const m = slow && slow > 0 ? 0.5 : 1;
  e.pos.x += dir.x * speed * m * dt; e.pos.y += dir.y * speed * m * dt;
  e.vel = scale(dir, speed * m);
}

/** Eroii vii din dreptunghiul [origin, +dir*length] cu semilățimea `half`. */
function rectHeroes(w: World, origin: Vec, dir: Vec, length: number, half: number) {
  return w.players.filter(pl => {
    const h = pl.hero;
    if (!h.alive) return false;
    const rel = sub(h.pos, origin);
    const fwd = dot(rel, dir);
    const lat = Math.abs(rel.x * -dir.y + rel.y * dir.x);
    return fwd > -h.radius * 0.5 && fwd < length + h.radius * 0.5 && lat < half + h.radius * 0.5;
  });
}

export function updateCantor(w: World, e: Enemy, dt: number) {
  const C = CANTOR;
  const A = e.ai;
  const h = w.hero;
  const p2 = !!A.cried;
  if (e.alive) { const f = cantorFloor(e); if (f > 0 && e.hp < f) e.hp = f; }
  if (!A.phase2 && e.hp <= e.maxHp * C.phase2Hp) {
    A.phase2 = 1; A.crackNext = 1;
    say(w, 'Cantorul se înfurie: urmează strigătul lui.', 3.5);
  }
  const toHero = dirTo(e.pos, h.pos);
  const fast = p2 ? C.fast : 1;
  const repeats = p2 ? 2 : 1;

  switch (e.state) {
    case 'spawn': {
      e.vulnerable = false;
      if (e.stateT >= C.spawnTime) { A.cycle = 0; setSt(e, 'idle'); }
      break;
    }
    case 'idle': {
      e.vulnerable = false;
      e.facing = toHero;
      if (A.crackNext) {
        setSt(e, 'cryWindup');
        e.telegraph = { kind: 'circle', center: copy(e.pos), radius: C.cryRadius, progress: 0 };
        w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'circle', enemyId: e.id });
        say(w, 'Cantorul își ia suflul: strigătul lovește în jurul lui. Depărtează-te de cerc, apoi e amețit!', 4);
        break;
      }
      const atk = nextAttack(A);
      if (atk === 'note') {
        const d = dist(e.pos, h.pos);
        if (d > C.noteRange * 0.8) moveToward(e, toHero, C.speed, dt);
        if (d <= C.noteRange || e.stateT >= C.approachMax) {
          setSt(e, 'noteWindup');
          A.dx = toHero.x; A.dy = toHero.y;
          e.telegraph = { kind: 'rect', origin: copy(e.pos), dir: toHero, length: C.noteLength, width: C.noteWidth, progress: 0 };
          w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'rect', enemyId: e.id });
          if (!A.sawNote) {
            A.sawNote = 1;
            say(w, 'Cantorul orb te aude: cântă o notă în linie. Ieși din bandă. Apoi e deschis — dar ECOUL notei revine pe același traseu după ~1,5 s.', 6.5);
          }
        }
      } else if (e.stateT >= 0.6) {
        startChord(w, e);
        setSt(e, 'chordWindup');
        if (!A.sawChord) {
          A.sawChord = 1;
          say(w, 'Acord: cercuri sub tine și în jurul lui. Rămâi între ele; fiecare cerc se repetă după ~1,5 s. Lovește și retrage-te.', 6.5);
        }
      }
      break;
    }
    case 'noteWindup': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'rect') { setSt(e, 'idle'); break; }
      const wind = C.noteWindup * fast;
      tg.progress = Math.min(1, e.stateT / wind);
      tg.origin = copy(e.pos);
      if (e.stateT < C.noteTrack * fast) { tg.dir = toHero; A.dx = toHero.x; A.dy = toHero.y; }
      e.facing = tg.dir;
      if (e.stateT >= wind) {
        const dir = { x: A.dx, y: A.dy };
        const saved = w.cur;
        for (const pl of rectHeroes(w, e.pos, dir, C.noteLength, C.noteWidth / 2)) { w.cur = pl; damageHero(w, C.noteDamage, 'beam', e.pos); }
        w.cur = saved;
        w.emit({ type: 'bossSlam', pos: add(e.pos, scale(dir, C.noteLength * 0.5)), dir: copy(dir) });
        // Ecoul: același traseu, după întârziere.
        const from = copy(e.pos), to = add(e.pos, scale(dir, C.noteLength));
        addEcho(w, { shape: 'line', path: [from, to], width: C.noteWidth, damage: Math.round(C.noteDamage * C.echoDmgMul), repeats });
        if (isVet(w)) addExtraEcho(w, e, dir);
        if (!A.sawEcho) { A.sawEcho = 1; say(w, 'Fantoma de pe podea e ecoul: lovește exact traseul notei, după întârziere. Nu sta pe el.', 5); }
        e.telegraph = null;
        setSt(e, 'noteRecover');
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'noteRecover': {
      e.vulnerable = true;
      if (e.stateT >= C.noteRecover) { e.vulnerable = false; setSt(e, 'idle'); }
      break;
    }
    case 'chordWindup': {
      e.vulnerable = false;
      e.facing = toHero;
      if (e.stateT >= C.chordWarn * fast) {
        // La impact cercurile lasă ecouri (la fel de mari, repetate).
        const n = A.n;
        for (let i = 0; i < n; i++) {
          addEcho(w, { shape: 'circle', path: [{ x: A['c' + i + 'x'], y: A['c' + i + 'y'] }], radius: C.chordRadius, damage: Math.round(C.chordDamage * C.echoDmgMul), repeats });
        }
        setSt(e, 'chordRecover');
        e.vulnerable = true;
        endAttack(A);
      }
      break;
    }
    case 'chordRecover': {
      e.vulnerable = true;
      if (e.stateT >= C.chordRecover) { e.vulnerable = false; setSt(e, 'idle'); }
      break;
    }
    case 'cryWindup': {
      const tg = e.telegraph;
      if (tg && tg.kind === 'circle') tg.progress = Math.min(1, e.stateT / C.cryWindup);
      e.vulnerable = false;
      if (e.stateT >= C.cryWindup) {
        const saved = w.cur;
        for (const pl of w.players) {
          if (pl.hero.alive && dist(pl.hero.pos, e.pos) < C.cryRadius + pl.hero.radius * 0.5) { w.cur = pl; damageHero(w, C.cryDamage, 'slam', e.pos); }
        }
        w.cur = saved;
        w.emit({ type: 'bellToll', pos: copy(e.pos), strong: true });
        A.crackNext = 0; A.cried = 1; A.cycle = 0; A.p2n = 0;
        // Ajutoare: doi Ecouri.
        const alive = w.enemies.filter(o => o.alive && o.ai.echo === 1).length;
        for (let i = 0; i < Math.min(2, Math.max(0, 6 - alive)); i++) {
          const a = (i ? Math.PI : 0) + Math.atan2(e.pos.y, e.pos.x) + Math.PI / 2;
          const p = { x: e.pos.x + Math.cos(a) * 120, y: e.pos.y + Math.sin(a) * 120 };
          confineGeom(w.geom, p, 20);
          const a1 = spawnVariant(w, 'echo', p);
          a1.ai.grp = 0;
        }
        say(w, 'Faza a doua: ECOURILE SE DUBLEAZĂ — fiecare urmă lovește de două ori. Ieși de pe traseu și așteaptă a doua lovitură. Lovește-l cât e amețit!', 6.5);
        e.telegraph = null;
        setSt(e, 'stunned');
        e.vulnerable = true;
      }
      break;
    }
    case 'stunned': {
      e.vulnerable = true;
      if (e.stateT >= C.cryStun) { e.vulnerable = false; setSt(e, 'idle'); }
      break;
    }
    default: setSt(e, 'idle');
  }
}

/** Acordul: cerc sub fiecare erou (cu avans) + inel în jurul Cantorului (golurile dintre cercuri rămân sigure). */
function startChord(w: World, e: Enemy) {
  const C = CANTOR, A = e.ai;
  const spots: Vec[] = [];
  for (const pl of w.players) if (pl.hero.alive) spots.push({ x: pl.hero.pos.x + pl.hero.vel.x * 0.3, y: pl.hero.pos.y + pl.hero.vel.y * 0.3 });
  const ring = C.chordRing + (A.cried ? 1 : 0);
  const a0 = w.rng() * Math.PI * 2;
  for (let i = 0; i < ring; i++) {
    const a = a0 + (i * Math.PI * 2) / ring;
    spots.push({ x: e.pos.x + Math.cos(a) * C.chordRingR, y: e.pos.y + Math.sin(a) * C.chordRingR });
  }
  const warn = C.chordWarn * (A.cried ? C.fast : 1);
  let n = 0;
  for (const p of spots) {
    if (n >= 8) break;
    confineGeom(w.geom, p, 20);
    A['c' + n + 'x'] = p.x; A['c' + n + 'y'] = p.y; n++;
    w.hazards.push({ kind: 'shard', pos: p, radius: C.chordRadius, state: 'warn', t: 0, warn, damage: C.chordDamage, r: 0, maxR: 1e9 });
  }
  A.n = n;
}

/** Veteran: ecou suplimentar paralel cu nota, pe partea unde stai (ruta de retragere); partea opusă rămâne liberă. */
function addExtraEcho(w: World, e: Enemy, dir: Vec) {
  const C = CANTOR;
  const h = w.hero;
  const side = dot(sub(h.pos, e.pos), perp(dir)) >= 0 ? 1 : -1;
  const n = scale(perp(dir), side);
  const from = add(add(e.pos, scale(n, C.extraOffset)), scale(dir, 40));
  const to = add(add(e.pos, scale(n, C.extraOffset)), scale(dir, C.extraLen));
  const free = scale(n, -C.extraOffset);
  const avoid = [add(add(e.pos, free), scale(dir, 60)), add(add(e.pos, free), scale(dir, C.extraLen * 0.85))];
  addEcho(w, { shape: 'line', path: [from, to], width: C.extraWidth, damage: Math.round(C.noteDamage * C.echoDmgMul), repeats: 1, delay: C.extraDelay, extra: true, avoid });
  if (!(e.ai.sawExtra)) {
    e.ai.sawExtra = 1;
    say(w, 'Veteran: un ecou în plus taie ruta de retragere pe care stai. Calea liberă e marcată de partea opusă.', 6);
  }
}

void ECHO;
