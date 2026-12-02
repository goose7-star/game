// Rezumatul profilului trimis gazdei la intrare (Nexus) și validarea lui / a preferințelor botului.
// În modul „room” și solo, profilul stă la client (db / localStorage); serverul de partidă primește doar
// ce îi trebuie ca să construiască jucătorul: runele permanente, bonusurile echipamentului, nivelul și botPrefs.
import { DEFAULT_BOT_PREFS, NO_GEAR, type BotPrefs, type GearStats, type PlayerLoadout, type RuneId } from '../sim/types';
import { PROGRESSION, loadoutOf, type Profile } from './progression';

export interface ProfileSummary {
  runes: RuneId[];
  gear: GearStats;
  level: number;
  prefs: BotPrefs;
}

export function summaryOf(p: Profile): ProfileSummary {
  const l = loadoutOf(p);
  return { runes: l.permanentRunes, gear: l.gear, level: l.level, prefs: { ...p.botPrefs } };
}

const num = (v: unknown, d: number, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;

const RUNES: RuneId[] = ['chain_bolt', 'explosive_seal'];

/** Preferințele botului, validate câmp cu câmp (valorile necunoscute sunt ignorate). */
export function sanitizePrefs(raw: unknown, base: BotPrefs = DEFAULT_BOT_PREFS): BotPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  return {
    target: pick(r.target, ['nearest', 'weakest', 'ranged'] as const, base.target),
    spell: pick(r.spell, ['bolt', 'seal', 'both'] as const, base.spell),
    rune: pick(r.rune, RUNES, base.rune),
    mod: pick(r.mod, ['split_hook', 'ember_chain'] as const, base.mod),
  };
}

/** Rezumat primit de la un client: limitat la valorile pe care le pot produce regulile de progres. */
export function sanitizeSummary(raw: unknown): ProfileSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const g = (r.gear && typeof r.gear === 'object' ? r.gear : {}) as Record<string, unknown>;
  const runes = Array.isArray(r.runes) ? RUNES.filter(x => (r.runes as unknown[]).includes(x)) : [];
  return {
    runes,
    gear: {
      ...NO_GEAR,
      sealDurationMul: num(g.sealDurationMul, NO_GEAR.sealDurationMul, 1, 3),
      boltCdMul: num(g.boltCdMul, NO_GEAR.boltCdMul, 0.3, 1),
      spearDamageMul: num(g.spearDamageMul, NO_GEAR.spearDamageMul, 1, 2.5),
      maxHpBonus: Math.round(num(g.maxHpBonus, NO_GEAR.maxHpBonus, 0, 120)),
    },
    level: Math.round(num(r.level, 1, 1, PROGRESSION.maxLevel)),
    prefs: sanitizePrefs(r.prefs),
  };
}

export function loadoutFromSummary(s: ProfileSummary): PlayerLoadout {
  return { permanentRunes: [...s.runes], gear: { ...s.gear }, level: s.level };
}
