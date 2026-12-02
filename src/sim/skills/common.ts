// Ajutoare comune magiilor (Riven): echipamentul cu valori implicite, multiplicatorii, încetinirea inamicilor.
import type { Enemy, GearStats, Hero, SkillId } from '../types';
import { NO_GEAR } from '../types';
import type { Player } from '../world';

/** Echipamentul jucătorului, completat cu valorile neutre (loadout-urile vechi nu au toate câmpurile). */
export function gearOf(p: Player): GearStats {
  return { ...NO_GEAR, ...(p.loadout?.gear ?? {}), effects: p.loadout?.gear?.effects ?? [] };
}

/** Multiplicatorul daunelor magice: echipament × binecuvântarea altarului. */
export function spellMul(p: Player): number {
  return gearOf(p).spellDamageMul * p.altarBonus;
}

/** Reîncărcarea efectivă a unei magii (spellCdMul pentru toate; Fulgerul și × boltCdMul). */
export function skillCdFor(p: Player, skill: SkillId, base: number): number {
  const g = gearOf(p);
  return base * g.spellCdMul * (skill === 'bolt' ? g.boltCdMul : 1);
}

/** Reîncărcarea rămasă / maximă a unei magii (pentru HUD: slotul Q/E citește magia echipată, nu Fulger/Sigiliu fix). */
export function skillCooldown(h: Hero, skill: SkillId): { cd: number; max: number } {
  switch (skill) {
    case 'bolt': return { cd: h.boltCd ?? 0, max: h.boltCdMax ?? 0 };
    case 'seal': return { cd: h.sealCd ?? 0, max: h.sealCdMax ?? 0 };
    case 'nova': return { cd: h.novaCd ?? 0, max: h.novaCdMax ?? 0 };
    case 'storm': return { cd: h.stormCd ?? 0, max: h.stormCdMax ?? 0 };
  }
}

export function setSkillCd(h: Hero, skill: SkillId, cd: number) {
  switch (skill) {
    case 'bolt': h.boltCd = cd; h.boltCdMax = cd; break;
    case 'seal': h.sealCd = cd; h.sealCdMax = cd; break;
    case 'nova': h.novaCd = cd; h.novaCdMax = cd; break;
    case 'storm': h.stormCd = cd; h.stormCdMax = cd; break;
  }
}

/** Aplică o încetinire (cea mai puternică / mai lungă câștigă). */
export function slowEnemy(e: Enemy, amount: number, t: number) {
  if ((e.slowT ?? 0) > 0) {
    e.slow = Math.max(e.slow ?? 0, amount);
    e.slowT = Math.max(e.slowT ?? 0, t);
  } else { e.slow = amount; e.slowT = t; }
}

/**
 * Multiplicatorul de viteză al inamicului din încetiniri (1 = normal). Destinat AI-ului lui Nyx (moveToward / boss).
 * Până când AI-ul îl aplică, skills.ts amortizează deplasarea inamicilor încetiniți (vezi SLOW_FALLBACK).
 */
export function enemySpeedMul(e: Enemy): number {
  return (e.slowT ?? 0) > 0 ? Math.max(0, 1 - (e.slow ?? 0)) : 1;
}

/** Durata unui efect de control asupra eroului, redusă de ccResist (0..0.8). Helper pentru încetinirile/amețirile viitoare. */
export function heroCcDuration(p: Player, t: number): number {
  const r = Math.min(0.8, Math.max(0, gearOf(p).ccResist));
  return t * (1 - r);
}
