// Rezumatul profilului trimis gazdei la intrare (Nexus) și validarea lui / a preferințelor botului.
// În modul „room” și solo, profilul stă la client (db / localStorage); serverul de partidă primește doar
// ce îi trebuie ca să construiască jucătorul: runele permanente, bonusurile echipamentului, nivelul, magiile, evoluțiile,
// deblocările (pentru validarea pornirii unei expediții) și botPrefs.
import { DEFAULT_BOT_PREFS, NO_GEAR, SKILL_EFFECTS, type BotPrefs, type EffectId, type GearEffectId, type GearStats, type PlayerLoadout, type RuneId, type SkillId } from '../sim/types';
import { DUNGEON_INFO } from './content';
import { PROGRESSION, firstDropId, hasPlayed, loadoutOf, type Profile, type Unlocks } from './progression';

export interface ProfileSummary {
  runes: RuneId[];
  gear: GearStats;
  level: number;
  prefs: BotPrefs;
  skills: { q: SkillId; e: SkillId };
  unlocked: SkillId[];
  evolutions: Partial<Record<SkillId, EffectId>>;
  unlocks: Unlocks;
  /** A încheiat cel puțin o expediție: intrarea în partidă duce în piață. */
  played: boolean;
  /** Prima piesă din prima expediție e deja acordată (nu mai apare drop). */
  firstDrop: boolean;
}

export function summaryOf(p: Profile): ProfileSummary {
  const l = loadoutOf(p);
  return {
    runes: l.permanentRunes, gear: l.gear, level: l.level, prefs: { ...p.botPrefs },
    skills: { ...p.skills }, unlocked: [...p.unlockedSkills], evolutions: { ...(l.evolutions ?? {}) },
    unlocks: structuredClone(p.unlocks), played: hasPlayed(p), firstDrop: p.claimed.includes(firstDropId(p.charId)),
  };
}

const num = (v: unknown, d: number, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;

const RUNES: RuneId[] = ['chain_bolt', 'explosive_seal'];
const SKILLS: SkillId[] = ['bolt', 'seal', 'nova', 'storm'];
const GEAR_EFFECTS_LIST: GearEffectId[] = ['ember_return', 'charged_return', 'binding_pull', 'lightning_tip'];

/** Preferințele botului, validate câmp cu câmp (valorile necunoscute sunt ignorate). */
export function sanitizePrefs(raw: unknown, base: BotPrefs = DEFAULT_BOT_PREFS): BotPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  return {
    target: pick(r.target, ['nearest', 'weakest', 'ranged'] as const, base.target),
    spell: pick(r.spell, ['bolt', 'seal', 'both'] as const, base.spell),
    rune: pick(r.rune, RUNES, base.rune),
    mod: pick(r.mod, ['split_hook', 'ember_chain'] as const, base.mod),
    novaReserve: typeof r.novaReserve === 'boolean' ? r.novaReserve : base.novaReserve ?? true,
    storm: pick(r.storm, ['groups', 'elites'] as const, base.storm ?? 'groups'),
  };
}

/** Rezumat primit de la un client: limitat la valorile pe care le pot produce regulile de progres. */
export function sanitizeSummary(raw: unknown): ProfileSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const g = (r.gear && typeof r.gear === 'object' ? r.gear : {}) as Record<string, unknown>;
  const runes = Array.isArray(r.runes) ? RUNES.filter(x => (r.runes as unknown[]).includes(x)) : [];
  const unlocked = [...new Set<SkillId>(['bolt', 'seal', ...(Array.isArray(r.unlocked) ? (r.unlocked as unknown[]).filter((s): s is SkillId => SKILLS.includes(s as SkillId)) : [])])];
  const sk = (r.skills && typeof r.skills === 'object' ? r.skills : {}) as Record<string, unknown>;
  let q: SkillId = SKILLS.includes(sk.q as SkillId) && unlocked.includes(sk.q as SkillId) ? (sk.q as SkillId) : 'bolt';
  let e: SkillId = SKILLS.includes(sk.e as SkillId) && unlocked.includes(sk.e as SkillId) ? (sk.e as SkillId) : 'seal';
  if (q === e) { q = 'bolt'; e = 'seal'; }
  const evolutions: Partial<Record<SkillId, EffectId>> = {};
  for (const [k, v] of Object.entries((r.evolutions && typeof r.evolutions === 'object' ? r.evolutions : {}) as Record<string, unknown>)) {
    if (SKILLS.includes(k as SkillId) && (SKILL_EFFECTS[k as SkillId] as string[]).includes(v as string)) evolutions[k as SkillId] = v as EffectId;
  }
  const un = (r.unlocks && typeof r.unlocks === 'object' ? r.unlocks : {}) as Record<string, unknown>;
  const flags = (v: unknown) => {
    const out: Record<string, boolean> = {};
    if (v && typeof v === 'object') for (const k of Object.keys(DUNGEON_INFO)) if ((v as Record<string, unknown>)[k] === true) out[k] = true;
    return out;
  };
  const effects = (Array.isArray(g.effects) ? (g.effects as unknown[]) : []).filter((x): x is GearEffectId => GEAR_EFFECTS_LIST.includes(x as GearEffectId));
  return {
    runes,
    gear: {
      ...NO_GEAR,
      sealDurationMul: num(g.sealDurationMul, NO_GEAR.sealDurationMul, 1, 3),
      boltCdMul: num(g.boltCdMul, NO_GEAR.boltCdMul, 0.3, 1),
      spearDamageMul: num(g.spearDamageMul, NO_GEAR.spearDamageMul, 1, 3),
      maxHpBonus: Math.round(num(g.maxHpBonus, NO_GEAR.maxHpBonus, 0, 250)),
      meleeDamageMul: num(g.meleeDamageMul, 1, 1, 3),
      returnDamageMul: num(g.returnDamageMul, 1, 1, 3),
      spellDamageMul: num(g.spellDamageMul, 1, 1, 3),
      spellCdMul: num(g.spellCdMul, 1, 0.4, 1),
      armor: num(g.armor, 0, 0, 0.6),
      ccResist: num(g.ccResist, 0, 0, 0.8),
      moveSpeedMul: num(g.moveSpeedMul, 1, 1, 1.6),
      dashCdMul: num(g.dashCdMul, 1, 0.4, 1),
      effects: [...new Set(effects)],
    },
    level: Math.round(num(r.level, 1, 1, PROGRESSION.maxLevel)),
    prefs: sanitizePrefs(r.prefs),
    skills: { q, e }, unlocked, evolutions,
    unlocks: { nova: un.nova === true, crypt: un.crypt === true, veteran: flags(un.veteran), branch: flags(un.branch) },
    played: r.played === true, firstDrop: r.firstDrop === true,
  };
}

export function loadoutFromSummary(s: ProfileSummary): PlayerLoadout {
  return { permanentRunes: [...s.runes], gear: { ...s.gear, effects: [...s.gear.effects] }, level: s.level, skills: { ...s.skills }, unlockedSkills: [...s.unlocked], evolutions: { ...s.evolutions } };
}
