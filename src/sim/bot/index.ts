// Automatizarea eroului (Riven): produce DOAR InputState, cu aceleași reguli ca jucătorul. Stub de integrare (Atlas).
import type { InputState } from '../types';
import type { Player, World } from '../world';

/**
 * Returnează input-ul efectiv pentru jucătorul p în modul lui (auto_combat / auto_dungeon).
 * `human` = ultimul input venit de la om (deplasarea în auto_combat; acțiunile manuale au prioritate).
 */
export function botInput(_w: World, _p: Player, human: InputState, _dt: number): InputState {
  return human;
}
