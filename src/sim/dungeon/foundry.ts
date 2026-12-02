// Prima expediție: „Turnătoria Clopotului” (~5–8 minute pentru un om; botul perfect ~3 minute): Sala Lanțurilor → Cuptoarele → Altarul Runelor → Camera Clopotului.
import { bellArenaGeom, type RoomGeom } from '../geom';
import type { DungeonDef, JetDef, NavNode, RoomDef } from './types';

const chainsGeom = (): RoomGeom => ({
  shape: { type: 'rect', hw: 760, hh: 300 },
  obstacles: [
    { pos: { x: -40, y: -190 }, r: 34, kind: 'pillar' },
    { pos: { x: 330, y: 190 }, r: 34, kind: 'pillar' },
  ],
});

// Cuptoarele: trei cuptoare pe peretele de sus (jeturi verticale), unul pe peretele din dreapta (jet orizontal).
const FURNACE_TOP_Y = -380;
const furnaceTop = [-400, 0, 400];
const furnaceSide = { x: 690, y: 290 };
const furnacesGeom = (): RoomGeom => ({
  shape: { type: 'rect', hw: 720, hh: 430 },
  obstacles: [
    ...furnaceTop.map(x => ({ pos: { x, y: FURNACE_TOP_Y }, r: 46, kind: 'furnace' as const })),
    { pos: furnaceSide, r: 46, kind: 'furnace' },
  ],
});
const jet = (ox: number, oy: number, dx: number, dy: number, length: number, offset: number): JetDef =>
  ({ origin: { x: ox + dx * 46, y: oy + dy * 46 }, dir: { x: dx, y: dy }, length, width: 84, offset, damage: 14 });

const altarGeom = (): RoomGeom => ({
  shape: { type: 'circle', r: 380 },
  obstacles: [{ pos: { x: 0, y: -170 }, r: 46, kind: 'altar' }],
});

const nodes = (...n: NavNode[]) => n;

const chains: RoomDef = {
  id: 'chains', name: 'Sala Lanțurilor',
  intro: 'Aruncă sulița (clic dreapta) dincolo de manechine, apoi cheam-o înapoi prin ele. Doar returul le rănește.',
  geom: chainsGeom,
  entry: { x: -640, y: 0 },
  gate: { pos: { x: 680, y: 0 }, radius: 90 },
  objective: { kind: 'clear', text: 'Curăță sala' },
  fixed: [
    { kind: 'dummy', pos: { x: -440, y: 20 }, returnOnly: true, hp: 26, role: 'dummy' },
    { kind: 'dummy', pos: { x: -340, y: -50 }, returnOnly: true, hp: 26, role: 'dummy' },
    { kind: 'dummy', pos: { x: -250, y: 60 }, returnOnly: true, hp: 26, role: 'dummy' },
  ],
  groupsStart: 'fixedCleared', groupDelay: 2.4,
  groups: [
    { t: 0, kind: 'grunt', n: 3, at: [{ x: 690, y: -200 }, { x: 690, y: 0 }, { x: 690, y: 200 }] },
    { t: 9, kind: 'grunt', n: 3, at: [{ x: 690, y: -220 }, { x: 690, y: 220 }] },
    { t: 19, kind: 'grunt', n: 2, at: [{ x: 690, y: 0 }] },
    { t: 30, kind: 'grunt', n: 2, at: [{ x: 690, y: -160 }, { x: 690, y: 160 }] },
    { t: 31.5, kind: 'riveter', n: 1, at: [{ x: 690, y: 0 }] },
    { t: 42, kind: 'grunt', n: 3, at: [{ x: 690, y: -200 }, { x: 690, y: 0 }, { x: 690, y: 200 }] },
  ],
  nav: nodes(
    { id: 'start', pos: { x: -640, y: 0 }, tag: 'start', next: ['dummies'] },
    { id: 'dummies', pos: { x: -560, y: 0 }, tag: 'target', next: ['mid'] },
    { id: 'mid', pos: { x: -100, y: 0 }, tag: 'fight', next: ['gate'] },
    { id: 'gate', pos: { x: 680, y: 0 }, tag: 'gate', next: [] },
  ),
};

const furnaces: RoomDef = {
  id: 'furnaces', name: 'Cuptoarele',
  intro: 'Jeturile de foc se anunță o secundă: fâșia roșie se aprinde. Fugi din fâșie, lovește supapele între explozii.',
  geom: furnacesGeom,
  entry: { x: -620, y: 60 },
  gate: { pos: { x: 640, y: -80 }, radius: 90 },
  objective: { kind: 'valves', text: 'Distruge cele 3 supape', count: 3 },
  fixed: [
    { kind: 'dummy', pos: { x: -200, y: 80 }, returnOnly: false, hp: 70, role: 'valve', unlockWave: 1 },
    { kind: 'dummy', pos: { x: 0, y: -170 }, returnOnly: false, hp: 90, role: 'valve', unlockWave: 2 },
    { kind: 'dummy', pos: { x: 470, y: 120 }, returnOnly: false, hp: 110, role: 'valve', unlockWave: 4 },
  ],
  groupsStart: 'enter',
  groups: [
    { t: 3, wave: 1, kind: 'grunt', n: 2, at: [{ x: 560, y: 340 }, { x: -520, y: 340 }] },
    { t: 4, wave: 1, kind: 'riveter', n: 1, at: [{ x: 600, y: 300 }] },
    { t: 20, wave: 2, kind: 'grunt', n: 2, at: [{ x: 560, y: 340 }, { x: -520, y: 340 }] },
    { t: 21, wave: 2, kind: 'riveter', n: 2, at: [{ x: 600, y: 300 }, { x: -560, y: 300 }] },
    { t: 38, wave: 3, kind: 'grunt', n: 3, at: [{ x: 560, y: 340 }, { x: -520, y: 340 }] },
    { t: 52, wave: 4, kind: 'grunt', n: 2, at: [{ x: 560, y: 340 }, { x: -520, y: 340 }] },
    { t: 53, wave: 4, kind: 'riveter', n: 2, at: [{ x: 600, y: 300 }, { x: -560, y: 300 }] },
  ],
  jetGrace: 4,
  jetCycle: { idle: 1.8, warn: 1.0, fire: 1.2 },
  jets: [
    jet(-400, FURNACE_TOP_Y, 0, 1, 640, 0),
    jet(400, FURNACE_TOP_Y, 0, 1, 640, 0),
    jet(0, FURNACE_TOP_Y, 0, 1, 640, 2.0),
    jet(furnaceSide.x, furnaceSide.y, -1, 0, 1000, 1.0),
  ],
  relic: { x: 560, y: -250 },
  nav: nodes(
    { id: 'start', pos: { x: -620, y: 60 }, tag: 'start', next: ['v1'] },
    { id: 'v1', pos: { x: -270, y: 80 }, tag: 'valve', next: ['v2'] },
    { id: 'v2', pos: { x: 70, y: -170 }, tag: 'valve', next: ['v3'] },
    { id: 'v3', pos: { x: 400, y: 120 }, tag: 'valve', next: ['relic'] },
    { id: 'relic', pos: { x: 560, y: -250 }, tag: 'relic', next: ['gate'] },
    { id: 'gate', pos: { x: 640, y: -80 }, tag: 'gate', next: [] },
  ),
};

const altar: RoomDef = {
  id: 'altar', name: 'Altarul Runelor',
  intro: 'Atinge altarul și alege o rună. Apoi lovește ținta cu o magie (Q sau E).',
  geom: altarGeom,
  entry: { x: 0, y: 290 },
  gate: { pos: { x: 0, y: -300 }, radius: 80 },
  objective: { kind: 'altar', text: 'Alege o rună și lovește ținta cu o magie' },
  altar: { pos: { x: 0, y: -170 }, target: { x: 190, y: 40 } },
  nav: nodes(
    { id: 'start', pos: { x: 0, y: 290 }, tag: 'start', next: ['altar'] },
    { id: 'altar', pos: { x: 0, y: -105 }, tag: 'altar', next: ['target'] },
    { id: 'target', pos: { x: 90, y: 80 }, tag: 'target', next: ['gate'] },
    { id: 'gate', pos: { x: 0, y: -300 }, tag: 'gate', next: [] },
  ),
};

const bell: RoomDef = {
  id: 'bell', name: 'Camera Clopotului',
  intro: 'Clopotul bate. Ceva se trezește în fier...',
  geom: bellArenaGeom,
  entry: { x: 290, y: 290 },
  gate: null,
  objective: { kind: 'boss', text: 'Învinge Turnătorul' },
  boss: { spawnDist: 250 },
  nav: nodes(
    { id: 'start', pos: { x: 290, y: 290 }, tag: 'start', next: ['ring'] },
    { id: 'ring', pos: { x: 260, y: 0 }, tag: 'boss', next: [] },
  ),
};

export const FOUNDRY: DungeonDef = {
  id: 'foundry', name: 'Turnătoria Clopotului',
  scaling: { enemyCountPerExtra: 0.4, enemyHpPerExtra: 0.2, bossHpPerExtra: 0.9 },
  rooms: [chains, furnaces, altar, bell],
};

export const DUNGEONS: Record<string, DungeonDef> = { foundry: FOUNDRY };
export const DEFAULT_DUNGEON = 'foundry';
