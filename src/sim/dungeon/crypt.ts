// Cripta Ecourilor (Nyx): al doilea dungeon (~8–12 min pentru un om). Coridoare înguste, nișe și coloane ('pillar').
// Galeria Ecourilor → Ossuarul (Clopotarul spectral) → Camera Conductoarelor (descoperi Furtuna) → Corul Cantorului (boss).
import type { Obstacle, RoomGeom } from '../geom';
import type { DungeonDef, NavNode, RoomDef } from './types';

const nodes = (...n: NavNode[]) => n;

/** Rând de coloane pe orizontală între x0 și x1 (pas ~ diametru), cu goluri (nișe) [a,b] lăsate libere. */
function wall(x0: number, x1: number, y: number, gaps: [number, number][], r = 26): Obstacle[] {
  const out: Obstacle[] = [];
  for (let x = x0; x <= x1; x += r * 2 - 2) {
    if (gaps.some(([a, b]) => x > a - r && x < b + r)) continue;
    out.push({ pos: { x, y }, r, kind: 'pillar' });
  }
  return out;
}

const galleryGeom = (): RoomGeom => ({
  shape: { type: 'rect', hw: 760, hh: 300 },
  obstacles: [
    ...wall(-440, 440, -150, [[-120, -20], [220, 320]]),
    ...wall(-440, 440, 150, [[-320, -220], [120, 220]]),
  ],
});

const ossuaryGeom = (): RoomGeom => ({
  shape: { type: 'rect', hw: 620, hh: 380 },
  obstacles: [
    { pos: { x: -60, y: -150 }, r: 36, kind: 'pillar' }, { pos: { x: -60, y: 150 }, r: 36, kind: 'pillar' },
    { pos: { x: 330, y: -170 }, r: 36, kind: 'pillar' }, { pos: { x: 330, y: 170 }, r: 36, kind: 'pillar' },
    ...wall(-200, 60, -330, [], 24),
    ...wall(-200, 60, 330, [], 24),
  ],
});

export const CONDUCTOR_POINTS = [
  { x: 0, y: -190 }, { x: 165, y: 95 }, { x: -165, y: 95 },
];
const conductorsGeom = (): RoomGeom => ({
  shape: { type: 'circle', r: 380 },
  obstacles: CONDUCTOR_POINTS.map(pos => ({ pos: { ...pos }, r: 26, kind: 'conductor' as const })),
});

const choirGeom = (): RoomGeom => ({
  shape: { type: 'circle', r: 470 },
  obstacles: [45, 135, 225, 315].map(a => ({
    pos: { x: Math.cos((a * Math.PI) / 180) * 250, y: Math.sin((a * Math.PI) / 180) * 250 }, r: 30, kind: 'pillar' as const,
  })),
});

const gallery: RoomDef = {
  id: 'gallery', name: 'Galeria Ecourilor',
  intro: 'Coridoare înguste cu nișe. Ecourile se despart și lovesc din flanc: nu sta într-un loc, ia-le pe rând.',
  geom: galleryGeom,
  entry: { x: -690, y: 0 },
  gate: { pos: { x: 690, y: 0 }, radius: 90 },
  objective: { kind: 'clear', text: 'Curăță galeria' },
  groupsStart: 'enter',
  groups: [
    { t: 3, kind: 'echo', n: 2, at: [{ x: 700, y: -120 }, { x: 700, y: 120 }] },
    { t: 15, kind: 'echo', n: 3, at: [{ x: -70, y: -240 }, { x: 270, y: -240 }, { x: 700, y: 0 }] },
    { t: 30, kind: 'echo', n: 3, at: [{ x: -270, y: 240 }, { x: 170, y: 240 }, { x: 700, y: 0 }] },
    { t: 46, kind: 'grunt', n: 2, at: [{ x: 700, y: -100 }, { x: 700, y: 100 }] },
    { t: 47, kind: 'echo', n: 3, at: [{ x: -70, y: -240 }, { x: 170, y: 240 }] },
    { t: 62, kind: 'riveter', n: 1, at: [{ x: 700, y: 0 }] },
    { t: 63, kind: 'echo', n: 3, at: [{ x: -270, y: 240 }, { x: 270, y: -240 }] },
  ],
  nav: nodes(
    { id: 'start', pos: { x: -690, y: 0 }, tag: 'start', next: ['mid'] },
    { id: 'mid', pos: { x: -150, y: 0 }, tag: 'fight', next: ['gate'] },
    { id: 'gate', pos: { x: 690, y: 0 }, tag: 'gate', next: [] },
  ),
};

const ossuary: RoomDef = {
  id: 'ossuary', name: 'Ossuarul',
  intro: 'Clopotarul spectral leagă aliații din jurul lui: legați, ei primesc puțin din față. Separă-i: trage-l afară cu Cârligul sau lovește din flanc.',
  geom: ossuaryGeom,
  entry: { x: -540, y: 0 },
  gate: { pos: { x: 560, y: 0 }, radius: 80 },
  objective: { kind: 'clear', text: 'Învinge Clopotarul și ecourile lui' },
  groupsStart: 'enter',
  groups: [
    { t: 0.5, kind: 'bellringer', n: 1, at: [{ x: 190, y: 0 }] },
    { t: 0.6, kind: 'echo', n: 3, at: [{ x: 120, y: -70 }, { x: 120, y: 70 }, { x: 260, y: 0 }] },
    { t: 16, kind: 'bellringer', n: 1, at: [{ x: 420, y: 230 }] },
    { t: 16.2, kind: 'echo', n: 3, at: [{ x: 360, y: 180 }, { x: 480, y: 180 }, { x: 420, y: 290 }] },
  ],
  nav: nodes(
    { id: 'start', pos: { x: -540, y: 0 }, tag: 'start', next: ['mid'] },
    { id: 'mid', pos: { x: -100, y: 0 }, tag: 'fight', next: ['gate'] },
    { id: 'gate', pos: { x: 560, y: 0 }, tag: 'gate', next: [] },
  ),
};

const conductors: RoomDef = {
  id: 'conductors', name: 'Camera Conductoarelor',
  intro: 'Trei conductoare vechi. Privește descărcarea, apoi atinge mijlocul triunghiului.',
  geom: conductorsGeom,
  entry: { x: 0, y: 330 },
  gate: { pos: { x: 0, y: -320 }, radius: 70 },
  objective: { kind: 'conductors', text: 'Atinge mijlocul triunghiului', fallback: 25 },
  conductors: { points: CONDUCTOR_POINTS, center: { x: 0, y: 0 } },
  probes: [{ x: 82, y: -47 }, { x: 0, y: 95 }, { x: -82, y: -47 }],
  nav: nodes(
    { id: 'start', pos: { x: 0, y: 330 }, tag: 'start', next: ['center'] },
    { id: 'center', pos: { x: 0, y: 0 }, tag: 'altar', next: ['gate'] },
    { id: 'gate', pos: { x: 0, y: -320 }, tag: 'gate', next: [] },
  ),
};

const choir: RoomDef = {
  id: 'choir', name: 'Corul Cantorului',
  intro: 'Cantorul Orb te aude. Fiecare notă lasă un ecou pe podea.',
  geom: choirGeom,
  entry: { x: 0, y: 390 },
  gate: null,
  objective: { kind: 'boss', text: 'Învinge Cantorul Orb' },
  boss: { spawnDist: 200, kind: 'cantor', victory: 'Cantorul tace. Ecourile se sting.' },
  nav: nodes(
    { id: 'start', pos: { x: 0, y: 390 }, tag: 'start', next: ['ring'] },
    { id: 'ring', pos: { x: 0, y: 130 }, tag: 'boss', next: [] },
  ),
};

export const CRYPT: DungeonDef = {
  id: 'crypt', name: 'Cripta Ecourilor',
  info: {
    id: 'crypt', name: 'Cripta Ecourilor',
    desc: 'Coridoare înguste, nișe și umbre care se despart. Aici descoperi Furtuna celor Trei Fulgere. Lecția Criptei: separă, nu aduna.',
    special: 'Ecouri: loviturile Cantorului lasă urme pe podea care se repetă după ~1,6 s. Clopotarul spectral leagă aliații: trage-l afară cu Cârligul sau lovește din flanc.',
    loot: ['Arme: sulițe', 'Armuri: cap, piept, mănuși', 'Inele de conductor', 'Magie: Furtuna celor Trei Fulgere (descoperire)'],
    roomNames: ['Galeria Ecourilor', 'Ossuarul', 'Camera Conductoarelor', 'Corul Cantorului'],
    minutes: [8, 12],
    veteran: {
      desc: 'Cantorul lasă un ecou suplimentar care taie una din rutele de retragere (calea liberă e marcată). Viață și daune +30%.',
      reward: 'Material rar de cripta + șanse mai bune la piese rare', hpMul: 1.3, dmgMul: 1.3,
    },
  },
  scaling: { enemyCountPerExtra: 0.4, enemyHpPerExtra: 0.2, bossHpPerExtra: 0.9 },
  rooms: [gallery, ossuary, conductors, choir],
};
