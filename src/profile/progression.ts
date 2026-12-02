import { EFFECT_NAMES } from '../sim/content/catalog';
// Regulile progresului persistent (Atlas): XP, niveluri, loot personal, echipament, reborn.
// Funcții pure, fără stocare și fără rețea: serverul de partidă le apelează, stocarea (Nexus) doar salvează rezultatul.
// Orice acordare e IDEMPOTENTĂ: o recompensă sau un reborn cu același id nu se aplică de două ori
// (clic repetat, reconectare, reîncărcarea paginii).
import { DEFAULT_BOT_PREFS, NO_GEAR, type BotPrefs, type GearStats, type PlayerLoadout, type RuneId } from '../sim/types';

export const PROGRESSION = {
  /** Nivelul minim pentru reborn (configurabil). */
  rebornLevel: 5,
  /** Câte trepte de reborn are prototipul. */
  maxRebirths: 2,
  /** XP pentru următorul nivel: base + step × (nivel − 1). */
  xpBase: 100,
  xpStep: 60,
  /** XP pentru o expediție câștigată și bonusuri. */
  xpVictory: 140,
  xpPerKill: 4,
  /** Mod de test: multiplicator de XP (activ cu ?xp=fast sau setarea din refugiu). */
  fastXpMul: 12,
  maxLevel: 30,
};

export type ItemSlot = 'talisman' | 'ring';
export type Rarity = 'comun' | 'rar' | 'legendar';

export interface Item {
  /** Id unic al exemplarului (derivat din id-ul recompensei → determinist și fără dubluri). */
  id: string;
  base: string;
  name: string;
  slot: ItemSlot;
  rarity: Rarity;
  /** Bonusurile sunt active doar de la acest nivel (se reactivează după reborn când îl atingi iar). */
  levelReq: number;
  stats: Partial<GearStats>;
  /** Descriere scurtă a efectului observabil. */
  desc: string;
}

export interface Profile {
  version: 1;
  /** Identitatea personajului: separată de numele afișat și de codul partidei. */
  charId: string;
  name: string;
  level: number;
  xp: number;
  rebirths: number;
  /** Victorii contra bossului în ascensiunea curentă (se resetează la reborn). */
  ascensionBossWins: number;
  totalBossWins: number;
  permanentRunes: RuneId[];
  inventory: Item[];
  equipped: Partial<Record<ItemSlot, string>>;
  /** Id-urile recompenselor deja aplicate (idempotență). */
  claimed: string[];
  /** Id-urile cererilor de reborn deja aplicate. */
  rebornRequests: string[];
  botPrefs: BotPrefs;
  fastXp: boolean;
  updatedAt: number;
}

export function newProfile(charId: string, name: string): Profile {
  return {
    version: 1, charId, name, level: 1, xp: 0, rebirths: 0, ascensionBossWins: 0, totalBossWins: 0,
    permanentRunes: [], inventory: [], equipped: {}, claimed: [], rebornRequests: [],
    botPrefs: { ...DEFAULT_BOT_PREFS }, fastXp: false, updatedAt: 0,
  };
}

/** Completează un profil vechi / parțial cu valorile implicite (încărcare robustă). */
export function normalizeProfile(raw: Partial<Profile> & { charId: string }): Profile {
  const base = newProfile(raw.charId, raw.name ?? 'Vânător');
  const p = { ...base, ...raw, botPrefs: { ...base.botPrefs, ...(raw.botPrefs ?? {}) } } as Profile;
  p.inventory = Array.isArray(p.inventory) ? p.inventory : [];
  p.claimed = Array.isArray(p.claimed) ? p.claimed.slice(-500) : [];
  p.rebornRequests = Array.isArray(p.rebornRequests) ? p.rebornRequests.slice(-50) : [];
  p.permanentRunes = (p.permanentRunes ?? []).filter((r): r is RuneId => r === 'chain_bolt' || r === 'explosive_seal');
  return p;
}

export const xpToNext = (level: number) => PROGRESSION.xpBase + PROGRESSION.xpStep * (level - 1);

// ───────────────────────────── Obiecte ─────────────────────────────

interface ItemBase { base: string; name: string; slot: ItemSlot; levelReq: number; stats: (k: number) => Partial<GearStats>; desc: (k: number) => string }

/** Bazele obiectelor. k = puterea după raritate (1 / 1.35 / 1.75). */
export const ITEM_BASES: ItemBase[] = [
  {
    base: 'soot_talisman', name: 'Talisman de funingine', slot: 'talisman', levelReq: 1,
    stats: k => ({ sealDurationMul: round2(1 + 0.4 * k) }),
    desc: k => `Sigiliul de jar durează cu ${Math.round(40 * k)}% mai mult.`,
  },
  {
    base: 'spark_talisman', name: 'Talisman al scânteii', slot: 'talisman', levelReq: 2,
    stats: k => ({ boltCdMul: round2(Math.max(0.4, 1 - 0.3 * k)) }),
    desc: k => `Fulgerul se reîncarcă cu ${Math.round(Math.min(60, 30 * k))}% mai repede.`,
  },
  {
    base: 'hot_ring', name: 'Inel de bronz încins', slot: 'ring', levelReq: 3,
    stats: k => ({ spearDamageMul: round2(1 + 0.2 * k) }),
    desc: k => `Sulița lovește cu ${Math.round(20 * k)}% mai tare.`,
  },
  {
    base: 'chain_ring', name: 'Verigă de zale', slot: 'ring', levelReq: 2,
    stats: k => ({ maxHpBonus: Math.round(25 * k) }),
    desc: k => `+${Math.round(25 * k)} viață maximă.`,
  },
];

const RARITY_K: Record<Rarity, number> = { comun: 1, rar: 1.35, legendar: 1.75 };

function round2(x: number) { return Math.round(x * 100) / 100; }

/** Hash determinist (FNV-1a) → [0,1): același id de recompensă dă mereu același obiect. */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 100000) / 100000;
}

export function makeItem(baseId: string, rarity: Rarity, id: string, levelBump = 0): Item {
  const b = ITEM_BASES.find(x => x.base === baseId) ?? ITEM_BASES[0];
  const k = RARITY_K[rarity];
  return {
    id, base: b.base, name: b.name, slot: b.slot, rarity, levelReq: b.levelReq + levelBump,
    stats: b.stats(k), desc: b.desc(k),
  };
}

/**
 * Lootul personal după boss: un obiect determinist din id-ul recompensei.
 * Prima victorie a unui personaj îi dă garantat un talisman (ca să existe imediat o alegere cu efect).
 */
export function rollLoot(rewardId: string, profile: Profile): Item[] {
  const r1 = hash01(rewardId + ':base'), r2 = hash01(rewardId + ':rar');
  const hasTalisman = profile.inventory.some(i => i.slot === 'talisman');
  let base = ITEM_BASES[Math.floor(r1 * ITEM_BASES.length)].base;
  if (!hasTalisman) base = r1 < 0.5 ? 'soot_talisman' : 'spark_talisman';
  const rarity: Rarity = r2 < 0.12 ? 'legendar' : r2 < 0.45 ? 'rar' : 'comun';
  const bump = rarity === 'legendar' ? 2 : rarity === 'rar' ? 1 : 0;
  const item = makeItem(base, rarity, rewardId + ':0', bump);
  // Lootul trebuie să se poată simți imediat: primul talisman e activ de la nivelul 1, iar restul
  // cer cel mult nivelul următor celui actual (îl atingi de obicei chiar din XP-ul acestei victorii).
  item.levelReq = hasTalisman ? Math.min(item.levelReq, profile.level + 1) : 1;
  const items = [item];
  // A doua victorie: dacă jucătorul are un singur tip de talisman, îl primește și pe celălalt (comparație).
  const bases = new Set(profile.inventory.map(i => i.base));
  if (profile.totalBossWins === 1 && bases.size > 0 && !(bases.has('soot_talisman') && bases.has('spark_talisman'))) {
    const second = makeItem(bases.has('soot_talisman') ? 'spark_talisman' : 'soot_talisman', 'comun', rewardId + ':1');
    second.levelReq = Math.min(second.levelReq, profile.level + 1);
    items.push(second);
  }
  return items;
}

// ───────────────────────────── Recompense ─────────────────────────────

export interface Reward {
  /** Unic per (partidă, expediție, personaj). */
  id: string;
  xp: number;
  items: Item[];
  bossWin: boolean;
}

/** Construită de server la victorie, pentru fiecare jucător (loot personal). */
export function buildReward(rewardId: string, profile: Profile, kills: number, victory: boolean): Reward {
  const mul = profile.fastXp ? PROGRESSION.fastXpMul : 1;
  const xp = Math.round(((victory ? PROGRESSION.xpVictory : 30) + kills * PROGRESSION.xpPerKill) * mul);
  return { id: rewardId, xp, items: victory ? rollLoot(rewardId, profile) : [], bossWin: victory };
}

export interface ApplyResult { profile: Profile; applied: boolean; levelsGained: number }

/** Aplică o recompensă. A doua aplicare cu același id nu schimbă nimic. */
export function applyReward(p0: Profile, r: Reward): ApplyResult {
  if (p0.claimed.includes(r.id)) return { profile: p0, applied: false, levelsGained: 0 };
  const p: Profile = structuredClone(p0);
  p.claimed = [...p.claimed, r.id].slice(-500);
  const startLevel = p.level;
  p.xp += r.xp;
  while (p.level < PROGRESSION.maxLevel && p.xp >= xpToNext(p.level)) { p.xp -= xpToNext(p.level); p.level++; }
  if (p.level >= PROGRESSION.maxLevel) p.xp = Math.min(p.xp, xpToNext(p.level) - 1);
  for (const it of r.items) if (!p.inventory.some(i => i.id === it.id)) p.inventory.push(it);
  if (r.bossWin) { p.ascensionBossWins++; p.totalBossWins++; }
  // Primul obiect dintr-un slot gol se echipează singur (satisfacție imediată); restul se compară în refugiu.
  for (const it of r.items) if (!p.equipped[it.slot]) p.equipped[it.slot] = it.id;
  p.updatedAt = Date.now();
  return { profile: p, applied: true, levelsGained: p.level - startLevel };
}

// ───────────────────────────── Echipament ─────────────────────────────

export function equip(p0: Profile, itemId: string): Profile {
  const it = p0.inventory.find(i => i.id === itemId);
  if (!it) return p0;
  const p = structuredClone(p0);
  p.equipped[it.slot] = it.id;
  p.updatedAt = Date.now();
  return p;
}

export function unequip(p0: Profile, slot: ItemSlot): Profile {
  const p = structuredClone(p0);
  delete p.equipped[slot];
  p.updatedAt = Date.now();
  return p;
}

/** Bonusurile ACTIVE: doar obiectele echipate cu cerința de nivel îndeplinită. */
export function gearStats(p: Profile): GearStats {
  const g: GearStats = { ...NO_GEAR };
  for (const id of Object.values(p.equipped)) {
    const it = p.inventory.find(i => i.id === id);
    if (!it || it.levelReq > p.level) continue;
    if (it.stats.sealDurationMul) g.sealDurationMul *= it.stats.sealDurationMul;
    if (it.stats.boltCdMul) g.boltCdMul *= it.stats.boltCdMul;
    if (it.stats.spearDamageMul) g.spearDamageMul *= it.stats.spearDamageMul;
    if (it.stats.maxHpBonus) g.maxHpBonus += it.stats.maxHpBonus;
  }
  return g;
}

export function itemActive(p: Profile, it: Item) { return it.levelReq <= p.level; }

/** Ce aduce personajul în partidă (decis de server la intrare). */
export function loadoutOf(p: Profile): PlayerLoadout {
  return { permanentRunes: [...p.permanentRunes], gear: gearStats(p), level: p.level };
}

// ───────────────────────────── Reborn ─────────────────────────────

export const RUNE_NAMES: Record<RuneId, string> = EFFECT_NAMES;

export interface RebornCheck {
  ok: boolean;
  reasons: string[];
  /** Runele dintre care se poate alege la acest reborn. */
  runeChoices: RuneId[];
  /** Exact ce se întâmplă cu personajul (afișat înainte de confirmare). */
  preview: string[];
}

export function rebornCheck(p: Profile): RebornCheck {
  const reasons: string[] = [];
  if (p.rebirths >= PROGRESSION.maxRebirths) reasons.push(`Ai atins treapta maximă de reborn (${PROGRESSION.maxRebirths}) a prototipului.`);
  if (p.level < PROGRESSION.rebornLevel) reasons.push(`Ai nevoie de nivelul ${PROGRESSION.rebornLevel} (ești la ${p.level}).`);
  if (p.ascensionBossWins < 1) reasons.push('Trebuie să-l învingi pe Turnător în ascensiunea curentă.');
  const all: RuneId[] = ['chain_bolt', 'explosive_seal'];
  const runeChoices = all.filter(r => !p.permanentRunes.includes(r));
  const inactiveAfter = Object.values(p.equipped)
    .map(id => p.inventory.find(i => i.id === id))
    .filter((i): i is Item => !!i && i.levelReq > 1);
  const preview = [
    `Revii la nivelul 1, cu XP-ul resetat (acum: nivel ${p.level}, ${p.xp} XP).`,
    `Primești +1 reborn (vei avea ${p.rebirths + 1}).`,
    'Îți păstrezi tot echipamentul și inventarul.',
    inactiveAfter.length
      ? `Bonusurile se reactivează când atingi iar nivelul cerut: ${inactiveAfter.map(i => `${i.name} (nivel ${i.levelReq})`).join(', ')}.`
      : 'Toate obiectele echipate rămân active (cer nivelul 1).',
    p.rebirths === 0
      ? 'Alegi o rună magică PERMANENTĂ: Fulger în lanț sau Jar exploziv.'
      : `Deblochezi permanent și cealaltă rună: ${runeChoices.map(r => RUNE_NAMES[r]).join(', ') || '—'}. Altarul îți va oferi apoi o binecuvântare temporară.`,
    'Pentru următoarea ascensiune trebuie să-l învingi din nou pe Turnător.',
  ];
  return { ok: reasons.length === 0, reasons, runeChoices, preview };
}

export interface RebornResult { profile: Profile; applied: boolean; error?: string }

/**
 * Reborn voluntar, cu confirmare. `requestId` e generat de client o dată per confirmare:
 * dacă cererea ajunge de două ori (dublu clic, reconectare), a doua nu mai face nimic.
 */
export function reborn(p0: Profile, rune: RuneId | null, requestId: string): RebornResult {
  if (p0.rebornRequests.includes(requestId)) return { profile: p0, applied: false };
  const chk = rebornCheck(p0);
  if (!chk.ok) return { profile: p0, applied: false, error: chk.reasons.join(' ') };
  let pick = rune && chk.runeChoices.includes(rune) ? rune : null;
  if (!pick && chk.runeChoices.length === 1) pick = chk.runeChoices[0];
  if (!pick) return { profile: p0, applied: false, error: 'Alege o rună permanentă.' };
  const p = structuredClone(p0);
  p.level = 1;
  p.xp = 0;
  p.rebirths += 1;
  p.ascensionBossWins = 0;
  p.permanentRunes = [...p.permanentRunes, pick];
  p.rebornRequests = [...p.rebornRequests, requestId].slice(-50);
  p.updatedAt = Date.now();
  return { profile: p, applied: true };
}
