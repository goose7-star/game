// Piața refugiului (Atlas): o locație jucabilă, cu aceleași comenzi ca în luptă.
// Patru locuri în jurul unui fragment din clopotul crăpat: Fierăria, Atelierul Runelor (cu curtea de antrenament),
// Poarta Expedițiilor și Altarul de Reborn. Interacțiunea: E sau clic lângă NPC → eveniment `interact`,
// clientul deschide fereastra. În curtea de antrenament E lansează magia (fără progres: XP/loot doar în expediții).
import { copy, dist } from './math';
import type { RoomGeom } from './geom';
import type { InputState, Vec } from './types';
import type { Player, World } from './world';

export type NpcId = 'smith' | 'runes' | 'gate' | 'reborn';

export interface HubNpc {
  id: NpcId;
  /** Numele locului (afișat deasupra). */
  place: string;
  /** Numele NPC-ului. */
  name: string;
  /** Punctul de interacțiune (tejgheaua / masa / poarta / altarul). */
  pos: Vec;
  /** Raza în care apare indicația și merge E. */
  radius: number;
  /** Indicația afișată când eroul e aproape. */
  prompt: string;
}

/** Piața: dreptunghi 1300×1000 (lume), fragmentul de clopot în centru. Coordonatele sunt de lume (nu de ecran). */
export const HUB = {
  shape: { type: 'rect' as const, hw: 650, hh: 500 },
  /** Unde apare eroul la întoarcerea din expediție (în piață, lângă fragmentul de clopot). */
  spawn: { x: 150, y: 170 },
  npcs: [
    { id: 'smith', place: 'Fierăria', name: 'Meșterul Doru', pos: { x: -400, y: 40 }, radius: 95, prompt: 'E — Fierăria: cumpără, compară, vinde' },
    { id: 'runes', place: 'Atelierul Runelor', name: 'Maestra Ilinca', pos: { x: 40, y: -330 }, radius: 95, prompt: 'E — Atelierul Runelor: magii și evoluții' },
    { id: 'gate', place: 'Poarta Expedițiilor', name: 'Paznicul porții', pos: { x: 520, y: 260 }, radius: 110, prompt: 'E — Poarta Expedițiilor: alege dungeonul' },
    { id: 'reborn', place: 'Altarul de Reborn', name: 'Altarul', pos: { x: -330, y: 380 }, radius: 95, prompt: 'E — Altarul de Reborn' },
  ] as HubNpc[],
  /** Curtea de antrenament (lângă atelier): dreptunghi liber cu trei ținte așezate pentru retur lateral și Furtună. */
  yard: { min: { x: 210, y: -470 }, max: { x: 630, y: -90 } },
  targets: [{ x: 330, y: -380 }, { x: 520, y: -330 }, { x: 420, y: -180 }] as Vec[],
};

export function hubGeom(): RoomGeom {
  return {
    shape: HUB.shape,
    obstacles: [
      // Fragmentul de clopot crăpat în mijlocul pieței.
      { pos: { x: 0, y: 0 }, r: 70, kind: 'bell' },
      // Fierăria (clădire + cuptor + nicovală): eroul stă în fața tejghelei.
      { pos: { x: -540, y: -40 }, r: 95, kind: 'building' },
      { pos: { x: -520, y: 120 }, r: 55, kind: 'furnace' },
      { pos: { x: -470, y: -150 }, r: 40, kind: 'stall' },
      // Atelierul Runelor (clădire + masă de gravură).
      { pos: { x: -60, y: -440 }, r: 95, kind: 'building' },
      { pos: { x: 120, y: -440 }, r: 50, kind: 'stall' },
      // Poarta Expedițiilor (stâlpii porții).
      { pos: { x: 610, y: 150 }, r: 38, kind: 'pillar' },
      { pos: { x: 610, y: 380 }, r: 38, kind: 'pillar' },
      // Altarul de Reborn.
      { pos: { x: -420, y: 440 }, r: 55, kind: 'altar' },
    ],
  };
}

export function npcById(id: string) { return HUB.npcs.find(n => n.id === id); }

/** NPC-ul în raza căruia se află eroul (cel mai apropiat), sau null. */
export function nearNpc(p: Player): HubNpc | null {
  let best: HubNpc | null = null, bd = Infinity;
  for (const n of HUB.npcs) {
    const d = dist(p.hero.pos, n.pos);
    if (d <= n.radius && d < bd) { bd = d; best = n; }
  }
  return best;
}

export function inYard(pos: Vec) {
  const y = HUB.yard;
  return pos.x >= y.min.x && pos.x <= y.max.x && pos.y >= y.min.y && pos.y <= y.max.y;
}

/**
 * Lângă un NPC, E (skill2Pressed) înseamnă „vorbește” — în afara razei rămâne magia de pe E.
 * Returnează input-ul cu E consumat dacă a fost o interacțiune.
 */
export function hubInput(w: World, p: Player, inp: InputState): InputState {
  if (!inp.skill2Pressed) return inp;
  const n = nearNpc(p);
  if (!n) return inp;
  interact(w, p.id, n.id);
  return { ...inp, skill2Pressed: false };
}

/** Interacțiune (din E sau din clic, validată de server pe distanță). */
export function interact(w: World, pid: string, npc: string): boolean {
  const p = w.player(pid), n = npcById(npc);
  if (!p || !n || w.phase !== 'hub' || !p.hero.alive) return false;
  if (dist(p.hero.pos, n.pos) > n.radius + 40) return false;
  w.emit({ type: 'interact', pid, npc: n.id });
  return true;
}

/** Intră în piață: geometrie nouă, eroii la fântână, fără inamici, cu țintele din curte. */
export function enterHub(w: World) {
  w.phase = 'hub';
  w.geom = hubGeom();
  w.enemies = []; w.hazards = []; w.projectiles = []; w.pickups = [];
  w.hitstop = 0;
  const d = w.director as unknown as { sandbox?: boolean };
  d.sandbox = true;
  w.players.forEach((p, i) => {
    const pos = { x: HUB.spawn.x + i * 70, y: HUB.spawn.y - i * 40 };
    p.hero.pos = copy(pos); p.hero.vel = { x: 0, y: 0 };
    p.hero.alive = true; p.hero.hp = p.hero.maxHp; p.hero.invuln = 0.5;
    p.spear.state = 'held'; p.spear.pos = copy(pos); p.spear.hookedId = null;
    p.choosingMod = false; p.choosingRune = false;
    if (p.mode === 'auto_dungeon') p.mode = 'manual';
    p.botStatus = '';
  });
  for (const t of HUB.targets) {
    const e = w.spawnEnemy('dummy', t);
    e.returnOnly = false;
    e.light = true; // se poate trage cu Cârligul în sigiliu (curtea de antrenament)
    e.hp = e.maxHp = 99999;
    e.ai.target = 1;
    e.ai.homeX = t.x; e.ai.homeY = t.y;
  }
  w.emit({ type: 'roomEnter', roomId: 'hub', name: 'Piața Clopotului', index: -1 });
}

/** Pasul pieței: țintele se refac și revin încet la locul lor (după o tragere cu Cârligul). */
export function updateHub(w: World, dt: number) {
  for (const e of w.enemies) {
    if (!e.ai.target) continue;
    e.hp = e.maxHp; e.alive = true;
    if (e.hooked || e.stun > 0) continue;
    const hx = e.ai.homeX ?? e.pos.x, hy = e.ai.homeY ?? e.pos.y;
    const dx = hx - e.pos.x, dy = hy - e.pos.y, d = Math.hypot(dx, dy);
    if (d > 2) { const k = Math.min(1, (90 * dt) / d); e.pos.x += dx * k; e.pos.y += dy * k; }
  }
}
