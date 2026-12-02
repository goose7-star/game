// Ritmul partidei (Nyx): tutorial → wave1 → wave2 → reward → wave3 → bossIntro → boss → victory.
// Durată țintă ~3–5 minute. Inamicii apar la marginea arenei, departe de erou.
import { CFG } from './config';
import { copy, dist } from './math';
import type { EnemyKind, Phase, Vec } from './types';
import type { World } from './world';

/** Tuning ritm. */
export const DIR = {
  spawnRadius: CFG.arena.radius - 34,
  minSpawnDist: 420,
  stagger: 0.4,
  tutorialClearPause: 2.6,
  wavePause: 2.2,
  relicPos: { x: -230, y: 170 },
  bellIntro: 2.5,
  tutorialHintAt: 28,
} as const;

interface QItem { t: number; kind: EnemyKind; angle: number }

export interface DirectorState {
  t: number;
  step: number;
  /** Timpul de la intrarea în faza curentă (s). */
  phaseT: number;
  queue: QItem[];
  relicDropped: boolean;
  relicTaken: boolean;
  bossId: number | null;
  clearT: number;
  hinted: boolean;
}

type WaveDef = { t: number; kind: EnemyKind; n: number; group?: boolean }[];

const WAVES: Partial<Record<Phase, { intro: string; groups: WaveDef }>> = {
  wave1: {
    intro: 'Zgurile vin în grup. Ține distanța, lovește când își termină atacul.',
    groups: [{ t: 0, kind: 'grunt', n: 3 }, { t: 7, kind: 'grunt', n: 2 }],
  },
  wave2: {
    intro: 'Nituitorii trag de departe: vezi linia, apoi fugi într-o parte.',
    groups: [{ t: 0, kind: 'grunt', n: 3 }, { t: 0.5, kind: 'riveter', n: 2 }, { t: 9, kind: 'grunt', n: 2 }],
  },
  wave3: {
    intro: 'Încă un val. Simte ce a schimbat sulița.',
    groups: [{ t: 0, kind: 'grunt', n: 3 }, { t: 0.5, kind: 'riveter', n: 1 }, { t: 6, kind: 'grunt', n: 2 }],
  },
};

export function initDirector(w: World): DirectorState {
  spawnDummies(w);
  w.emit({ type: 'message', text: 'Aruncă sulița dincolo de manechine (clic dreapta), apoi cheam-o înapoi prin ele.', duration: 6 });
  return { t: 0, step: 0, phaseT: 0, queue: [], relicDropped: false, relicTaken: false, bossId: null, clearT: 0, hinted: false };
}

function spawnDummies(w: World) {
  // Trei manechine, așezate astfel încât să le poți lovi doar la retur.
  w.spawnEnemy('dummy', { x: 60, y: 230 });
  w.spawnEnemy('dummy', { x: 230, y: 60 });
  w.spawnEnemy('dummy', { x: 170, y: 170 });
}

function msg(w: World, text: string, duration = 4) { w.emit({ type: 'message', text, duration }); }

/** Punct la marginea arenei, departe de erou. */
function edgePoint(w: World, angle: number): Vec {
  return { x: Math.cos(angle) * DIR.spawnRadius, y: Math.sin(angle) * DIR.spawnRadius };
}

function baseAngle(w: World): number {
  const h = w.hero.pos;
  const opp = Math.atan2(-h.y, -h.x);
  let best = opp, bestD = -1;
  for (let i = 0; i < 12; i++) {
    const a = opp + (w.rng() - 0.5) * 1.6;
    const d = dist(edgePoint(w, a), h);
    if (d >= DIR.minSpawnDist) return a;
    if (d > bestD) { bestD = d; best = a; }
  }
  return best;
}

function startPhase(w: World, phase: Phase) {
  const d = w.director;
  w.phase = phase;
  d.phaseT = 0;
  d.queue = [];
  w.emit({ type: 'phase', phase });
  const wave = WAVES[phase];
  if (wave) {
    msg(w, wave.intro, 4.5);
    for (const g of wave.groups) {
      const base = baseAngle(w);
      for (let i = 0; i < g.n; i++) {
        d.queue.push({ t: g.t + i * DIR.stagger, kind: g.kind, angle: base + (i - (g.n - 1) / 2) * 0.28 + (w.rng() - 0.5) * 0.1 });
      }
    }
    d.queue.sort((a, b) => a.t - b.t);
  } else if (phase === 'reward') {
    d.relicDropped = false; d.relicTaken = false;
    msg(w, 'Ceva s-a trezit lângă clopot. Ridică obiectul.', 5);
    const pos = copy(DIR.relicPos);
    w.pickups.push({ id: w.id(), kind: 'relic', pos, t: 0 });
    w.emit({ type: 'drop', pos: copy(pos), kind: 'relic' });
    d.relicDropped = true;
  } else if (phase === 'bossIntro') {
    w.emit({ type: 'bellToll', pos: { x: 0, y: 0 }, strong: true });
    msg(w, 'Clopotul bate. Ceva se trezește în fier...', 2.5);
  } else if (phase === 'boss') {
    spawnBoss(w);
  } else if (phase === 'victory') {
    msg(w, 'Turnătorul a căzut. Clopotul tace.', 8);
  }
}

function spawnBoss(w: World) {
  const h = w.hero.pos;
  const a = Math.atan2(-h.y, -h.x);
  const r = 250;
  const e = w.spawnEnemy('boss', { x: Math.cos(a) * r, y: Math.sin(a) * r });
  w.director.bossId = e.id;
  msg(w, 'Turnătorul! Citește-i loviturile: fiecare are semnal.', 4.5);
}

function nonDummies(w: World) { return w.enemies.filter(e => e.alive && e.kind !== 'dummy'); }

export function updateDirector(w: World, dt: number) {
  const d = w.director;
  d.t += dt;
  d.phaseT += dt;
  switch (w.phase) {
    case 'tutorial': {
      const dummies = w.enemies.filter(e => e.alive && e.kind === 'dummy').length;
      if (dummies === 0) {
        d.clearT += dt;
        if (d.clearT < dt * 1.5) msg(w, 'Bine! Ai spart manechinele. Acum vin Zgurile.', 3);
        if (d.clearT >= DIR.tutorialClearPause) startPhase(w, 'wave1');
      } else if (!d.hinted && d.phaseT > DIR.tutorialHintAt) {
        d.hinted = true;
        msg(w, 'Sfat: manechinele pot fi lovite doar de sulița care se întoarce.', 5);
      }
      break;
    }
    case 'wave1': case 'wave2': case 'wave3': {
      while (d.queue.length && d.queue[0].t <= d.phaseT) {
        const q = d.queue.shift()!;
        w.spawnEnemy(q.kind, edgePoint(w, q.angle));
      }
      if (!d.queue.length && nonDummies(w).length === 0) {
        d.clearT += dt;
        if (d.clearT >= DIR.wavePause) {
          d.clearT = 0;
          startPhase(w, w.phase === 'wave1' ? 'wave2' : w.phase === 'wave2' ? 'reward' : 'bossIntro');
        }
      } else d.clearT = 0;
      break;
    }
    case 'reward': {
      if (d.relicDropped && !d.relicTaken && !w.pickups.some(p => p.kind === 'relic' && p.t > -1)) d.relicTaken = true;
      if (d.relicTaken && !w.choosingMod) {
        d.clearT += dt;
        if (w.players.every(p => p.mod !== 'none') || d.clearT > 1) { d.clearT = 0; startPhase(w, 'wave3'); }
      }
      break;
    }
    case 'bossIntro': {
      if (d.phaseT >= DIR.bellIntro) startPhase(w, 'boss');
      break;
    }
    case 'boss': {
      const b = d.bossId !== null ? w.enemyById(d.bossId) : undefined;
      if (!b || !b.alive) {
        for (const e of w.enemies) if (e.kind !== 'boss') e.alive = false;
        w.projectiles = [];
        startPhase(w, 'victory');
      }
      break;
    }
  }
}

/** Scurtătură de test (folosită de Vega prin __game.debug.skipTo): sare la o fază. */
export function debugSkipTo(w: World, phase: string) {
  const d = w.director;
  w.enemies = [];
  w.projectiles = [];
  w.hazards = [];
  w.pickups = [];
  w.choosingMod = false;
  d.queue = []; d.clearT = 0; d.bossId = null; d.relicDropped = false; d.relicTaken = false;
  w.hero.hp = Math.max(w.hero.hp, 1);
  switch (phase) {
    case 'tutorial': w.phase = 'tutorial'; d.phaseT = 0; spawnDummies(w); w.emit({ type: 'phase', phase: 'tutorial' }); break;
    case 'wave1': case 'wave2': case 'reward': case 'wave3': case 'bossIntro': case 'boss':
      startPhase(w, phase as Phase); break;
    case 'victory': startPhase(w, 'victory'); break;
  }
}
