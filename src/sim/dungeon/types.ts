// Definiții de dungeon data-driven (Nyx). Un dungeon = listă de camere; fiecare cameră își declară geometria,
// intrarea, poarta, obiectivul, întâlnirile și punctele de navigare. director.ts rulează orice DungeonDef.
import type { RoomGeom } from '../geom';
import type { Vec } from '../types';

/** Scalarea cu numărul de jucători conectați (P): factor = 1 + per * (P - 1). */
export interface Scaling {
  /** +40% inamici per jucător în plus. */
  enemyCountPerExtra: number;
  /** +20% viață inamici. */
  enemyHpPerExtra: number;
  /** +60% viață boss (×1.6 în duo). */
  bossHpPerExtra: number;
}

export type Objective =
  /** Distruge toate entitățile fixe (manechine) și învinge toate grupurile. */
  | { kind: 'clear'; text: string }
  /** Distruge `count` supape (entitățile fixe), apoi ce a mai rămas, apoi ridică relicva. */
  | { kind: 'valves'; text: string; count: number }
  /** Fiecare jucător alege o rună la altar și lovește ținta cu o magie. */
  | { kind: 'altar'; text: string }
  /** Învinge bossul (camera finală, fără poartă). */
  | { kind: 'boss'; text: string }
  /** Camera Conductoarelor: atinge mijlocul (descoperi Furtuna), apoi fiecare jucător o folosește o dată (sau după `fallback` secunde). */
  | { kind: 'conductors'; text: string; fallback: number }
  /** Ramificație: învinge elita (drop marcat). */
  | { kind: 'elite'; text: string }
  /** Ramificație: supraviețuiește `duration` secunde pe plăcile care se aprind în tipar. */
  | { kind: 'plates'; text: string; duration: number };

export interface SpawnGroup {
  /** Secunde de la începutul întâlnirii (sau de la curățarea entităților fixe, vezi RoomDef.groupsStart). */
  t: number;
  kind: 'grunt' | 'riveter' | 'echo' | 'bellringer' | 'elite';
  /** Numărul de bază (pentru 1 jucător); se scalează cu numărul de jucători. */
  n: number;
  /** Puncte de apariție (ciclate) sau 'edge' = marginea arenei circulare, departe de eroi. */
  at: Vec[] | 'edge';
  /** Numărul valului (1..): folosit de supapele cu `unlockWave`. */
  wave?: number;
}

export interface FixedDef {
  kind: 'dummy';
  pos: Vec;
  /** Doar sulița care se întoarce le rănește (tutorial). */
  returnOnly: boolean;
  hp: number;
  /** 'valve' = supapă (obiectiv în Cuptoare), 'dummy' = manechin de tutorial. */
  role: 'valve' | 'dummy';
  /** Supapa e blocată (nu primește daune, ai.locked=1) până când valul cu acest număr (și cele dinaintea lui) a apărut și a fost învins. */
  unlockWave?: number;
}

export interface JetDef {
  /** Cuptorul sursă (un obstacol 'furnace' din geometrie): jetul pornește de la marginea lui. */
  origin: Vec;
  dir: Vec;
  length: number;
  width: number;
  /** Decalaj în ciclu (s): jeturile cu decalaje diferite alternează pe tipare previzibile. */
  offset: number;
  damage: number;
}

export interface NavNode {
  id: string;
  pos: Vec;
  /** Ce se face acolo: 'start' | 'fight' | 'valve' | 'altar' | 'target' | 'relic' | 'gate' | 'safe' | 'boss'. */
  tag: string;
  /** Nodurile următoare în traseu. */
  next: string[];
}

export interface RoomDef {
  id: string;
  name: string;
  /** Mesaj afișat la intrare. */
  intro: string;
  geom: () => RoomGeom;
  /** Punctul de intrare al echipei (jucătorii se așază în jurul lui). */
  entry: Vec;
  /** Poarta de ieșire; lipsește în camera finală. */
  gate: { pos: Vec; radius: number } | null;
  objective: Objective;
  fixed?: FixedDef[];
  groups?: SpawnGroup[];
  /** 'enter' = de la intrare; 'fixedCleared' = după distrugerea entităților fixe (+ pauza groupDelay). */
  groupsStart?: 'enter' | 'fixedCleared';
  groupDelay?: number;
  jets?: JetDef[];
  /** Secunde de la intrare până la primul ciclu al jeturilor (timp ca echipa să se orienteze). */
  jetGrace?: number;
  /** Ciclul jeturilor (s). */
  jetCycle?: { idle: number; warn: number; fire: number };
  altar?: { pos: Vec; target: Vec };
  relic?: Vec;
  boss?: { spawnDist: number; kind: 'foundry' | 'cantor'; victory: string };
  /** Puncte de traseu (graf simplu) pentru auto-dungeon. */
  nav: NavNode[];
  /** Conductoarele camerei (descărcarea demonstrativă) și mijlocul ei. */
  conductors?: { points: Vec[]; center: Vec };
  /** Plăcile provocării de poziționare (centre, rază) și tiparele (liste de indici aprinși). */
  plates?: { pos: Vec[]; radius: number; patterns: number[][]; warn: number; lit: number; rest: number; grace: number };
  /** Ținte de probă (nu mor, nu contează la obiectiv). */
  probes?: Vec[];
  /**
   * Ramificație (activă doar dacă expediția a fost pornită cu `branch`): în loc de `gate` apar două ieșiri.
   * Alegerea = zona în care intră grupul. `nav` înlocuiește graful camerei cât timp ramificația e activă.
   */
  branch?: { gates: BranchGate[]; nav: NavNode[] };
}

export interface BranchGate {
  kind: 'elite' | 'challenge';
  pos: Vec;
  radius: number;
  /** Eticheta afișată deasupra ieșirii. */
  label: string;
}

/** Metadate pentru Poarta Expedițiilor (text/etichete; recompensele exacte le dă Nexus). */
export interface DungeonInfo {
  id: string;
  name: string;
  desc: string;
  /** Mecanica specială (text scurt, afișat pe poartă și în w.dungeon.special). */
  special: string;
  /** Lootul disponibil: etichete de slot/tip. */
  loot: string[];
  /** Camerele, în ordine (nume). */
  roomNames: string[];
  /** Timp estimat pentru un om (min). */
  minutes: [number, number];
  /** Ramificația (doar dacă dungeonul are una). */
  branch?: { elite: string; challenge: string };
  /** Modificarea Veteran + recompensa ei. */
  veteran: { desc: string; reward: string; hpMul: number; dmgMul: number };
}

export interface DungeonDef {
  id: string;
  name: string;
  info: DungeonInfo;
  scaling: Scaling;
  rooms: RoomDef[];
  /** Camere inserate de ramificație, după tip. */
  branchRooms?: Partial<Record<'elite' | 'challenge', RoomDef>>;
}
