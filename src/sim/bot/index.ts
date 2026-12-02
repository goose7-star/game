// Automatizarea eroului (Riven): produce DOAR InputState, cu aceleași reguli ca jucătorul (World îl aplică exact ca pe al unui om).
//  • auto_combat: omul controlează deplasarea (human.move); botul țintește și apasă acțiunile.
//  • auto_dungeon: botul controlează tot (navigare, obiective, pericole, luptă) — vezi dungeon.ts.
//  Acțiunile manuale ale omului au prioritate imediată în cadrul lor; după o apăsare manuală a suliței, botul o lasă ~1 s.
//  Singurele apeluri în afara input-ului: alegerile de UI (w.chooseMod / w.chooseRune) când jucătorul are fereastra deschisă.
import type { InputState } from '../types';
import type { Player, World } from '../world';
import { combatActions } from './combat';
import { planDungeon, planToInput } from './dungeon';
import { memOf } from './mem';
import { attackable, enemyName, pickByPref } from './perception';
import { dist } from '../math';

/** Raza în care auto-lupta caută ținte. */
export const COMBAT_RANGE = 430;

const humanActs = (h: InputState) => !!(h.meleePressed || h.spearPressed || h.dashPressed || h.skill1Pressed || h.skill2Pressed);

/**
 * Returnează input-ul efectiv pentru jucătorul p în modul lui (auto_combat / auto_dungeon).
 * `human` = ultimul input venit de la om (deplasarea în auto_combat; acțiunile manuale au prioritate).
 */
export function botInput(w: World, p: Player, human: InputState, dt: number): InputState {
  const mem = memOf(p);
  const h = p.hero;
  if (human.spearPressed) mem.humanSpearT = w.time;

  // Alegerile de UI deschise pentru acest jucător (aceleași funcții ca butoanele).
  if (p.mode === 'auto_dungeon' || p.mode === 'auto_combat') {
    if (p.choosingMod) { w.chooseMod(p.botPrefs.mod, p.id); p.botStatus = 'Alege modificarea'; }
    if (p.choosingRune) {
      const offers = w.dungeon.altar?.offers[p.id] ?? [];
      const rune = offers.includes(p.botPrefs.rune) ? p.botPrefs.rune : offers[0];
      if (rune) w.chooseRune(p.id, rune);
      p.botStatus = 'Alege runa';
      return { ...emptyOf(human), aim: human.aim };
    }
  }
  if (!h.alive) { p.botStatus = 'Căzut'; return emptyOf(human); }

  if (p.mode === 'auto_dungeon') {
    const plan = planDungeon(w, p, mem, dt);
    p.botStatus = plan.status;
    if (humanActs(human)) return { ...human, move: plan.move, aim: human.aim };
    return planToInput(plan);
  }

  // auto_combat: deplasarea e exact a omului.
  if (humanActs(human)) { p.botStatus = 'Control manual'; return { ...human }; }
  const near = w.enemies.filter(e => attackable(e) && dist(e.pos, h.pos) <= COMBAT_RANGE);
  const target = pickByPref(near, h.pos, p.botPrefs.target, mem.targetId);
  mem.targetId = target ? target.id : null;
  const act = combatActions(w, p, mem, target);
  p.botStatus = target ? (target.kind === 'boss' ? 'Luptă cu Turnătorul' : `Atacă: ${enemyName(target)}`) : 'Caută ținte';
  return {
    move: { x: human.move.x, y: human.move.y },
    aim: act.aim ?? (target ? target.pos : human.aim),
    meleePressed: act.melee, spearPressed: act.spear, dashPressed: false,
    skill1Pressed: act.bolt, skill2Pressed: act.seal,
  };
}

function emptyOf(human: InputState): InputState {
  return { move: { x: 0, y: 0 }, aim: human.aim, meleePressed: false, spearPressed: false, dashPressed: false };
}
