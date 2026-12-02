// Magiile active (Riven): Q — Fulger, E — Sigiliu de jar, plus runele lor. Stub de integrare (Atlas).
import type { InputState } from './types';
import type { World } from './world';

/** Apelat pentru jucătorul curent (w.cur), după erou și suliță. */
export function updateSkills(_w: World, _input: InputState, _dt: number) {}

/** Apelat o dată pe pas, după inamici: pericolele/efectele magiilor (sigilii, explozii, salturi de fulger). */
export function updateSkillEffects(_w: World, _dt: number) {}
