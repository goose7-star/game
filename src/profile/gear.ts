// Echipamentul (Nexus): bazele pieselor pe cele 6 sloturi, raritate, statistici (GearStats), efecte speciale,
// descrieri generate (declanșator + rezultat), prețuri în bronz și compareItem (ce câștigi / ce pierzi).
// Funcții pure, fără stocare: le folosesc și serverul Node, și backend-urile client, și interfața.
import { CFG } from '../sim/config';
import { GEAR_EFFECTS } from '../sim/content/catalog';
import { NO_GEAR, type GearEffectId, type GearStats } from '../sim/types';

export type ItemSlot = 'weapon' | 'helm' | 'armor' | 'boots' | 'ring' | 'talisman';
export const ITEM_SLOTS: ItemSlot[] = ['weapon', 'helm', 'armor', 'boots', 'ring', 'talisman'];
export const SLOT_NAMES: Record<ItemSlot, string> = {
  weapon: 'Armă', helm: 'Coif', armor: 'Armură', boots: 'Cizme', ring: 'Inel', talisman: 'Talisman',
};
export type Rarity = 'comun' | 'rar' | 'legendar';
export const RARITY_K: Record<Rarity, number> = { comun: 1, rar: 1.35, legendar: 1.75 };
const RARITY_PRICE: Record<Rarity, number> = { comun: 1, rar: 2.2, legendar: 4.5 };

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
  /** Descriere: declanșator + rezultat într-o propoziție (generată din statistici și din GEAR_EFFECTS). */
  desc: string;
}

export interface ItemBase {
  base: string;
  name: string;
  slot: ItemSlot;
  levelReq: number;
  /** Statisticile pentru puterea k (după raritate: 1 / 1,35 / 1,75). */
  stats: (k: number) => Partial<GearStats>;
  /** Prețul de bază (bronz) al exemplarului comun. */
  price: number;
  /** Se vinde la fierărie (piesele definitorii vin doar ca pradă). */
  shop: boolean;
  /** Variantă a armei: ce stil favorizează (afișat în fierărie). */
  tag?: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const up = (v: number, k: number) => r2(1 + v * k);
const down = (v: number, k: number, floor = 0.4) => r2(Math.max(floor, 1 - v * k));
const pct = (x: number) => Math.round(x * 100);

/** Bazele obiectelor. */
export const ITEM_BASES: ItemBase[] = [
  // ── Arme: familia suliței ──
  { base: 'iron_spear', name: 'Suliță de fier', slot: 'weapon', levelReq: 1, price: 40, shop: true, tag: 'echilibrată',
    stats: k => ({ spearDamageMul: up(0.12, k), meleeDamageMul: up(0.1, k) }) },
  { base: 'boar_spear', name: 'Suliță de vânătoare', slot: 'weapon', levelReq: 2, price: 90, shop: true, tag: 'lovitură apropiată',
    stats: k => ({ meleeDamageMul: up(0.3, k) }) },
  { base: 'javelin', name: 'Javelină lungă', slot: 'weapon', levelReq: 2, price: 90, shop: true, tag: 'aruncare',
    stats: k => ({ spearDamageMul: up(0.25, k) }) },
  { base: 'hook_spear', name: 'Suliță cu cârlig', slot: 'weapon', levelReq: 3, price: 120, shop: true, tag: 'retur',
    stats: k => ({ returnDamageMul: up(0.3, k) }) },
  { base: 'spark_spear', name: 'Suliță scânteietoare', slot: 'weapon', levelReq: 3, price: 130, shop: true, tag: 'elementală',
    stats: k => ({ spellDamageMul: up(0.15, k) }) },
  { base: 'rod_spear', name: 'Suliță-paratrăsnet', slot: 'weapon', levelReq: 4, price: 260, shop: false, tag: 'electrică',
    stats: k => ({ spellDamageMul: up(0.1, k), effects: ['lightning_tip'] as GearEffectId[] }) },
  // ── Coifuri: armură + rezistență la control ──
  { base: 'leather_cap', name: 'Coif de piele', slot: 'helm', levelReq: 1, price: 40, shop: true,
    stats: k => ({ armor: r2(0.03 * k), ccResist: r2(0.12 * k) }) },
  { base: 'iron_helm', name: 'Coif de fier', slot: 'helm', levelReq: 3, price: 95, shop: true,
    stats: k => ({ armor: r2(0.05 * k), ccResist: r2(0.2 * k) }) },
  { base: 'echo_cap', name: 'Coif al ecourilor', slot: 'helm', levelReq: 4, price: 210, shop: false,
    stats: k => ({ armor: r2(0.06 * k), ccResist: r2(0.28 * k) }) },
  // ── Armuri: viață + armură ──
  { base: 'quilted_vest', name: 'Vestă matlasată', slot: 'armor', levelReq: 1, price: 50, shop: true,
    stats: k => ({ maxHpBonus: Math.round(20 * k), armor: r2(0.04 * k) }) },
  { base: 'scale_coat', name: 'Zale de solzi', slot: 'armor', levelReq: 3, price: 120, shop: true,
    stats: k => ({ maxHpBonus: Math.round(32 * k), armor: r2(0.08 * k) }) },
  { base: 'bell_plate', name: 'Platoșă de clopot', slot: 'armor', levelReq: 5, price: 240, shop: false,
    stats: k => ({ maxHpBonus: Math.round(45 * k), armor: r2(0.1 * k) }) },
  // ── Cizme: viteză + eschivă ──
  { base: 'worn_boots', name: 'Cizme uzate', slot: 'boots', levelReq: 1, price: 40, shop: true,
    stats: k => ({ moveSpeedMul: up(0.05, k), dashCdMul: down(0.08, k) }) },
  { base: 'runner_boots', name: 'Cizme de alergător', slot: 'boots', levelReq: 3, price: 100, shop: true,
    stats: k => ({ moveSpeedMul: up(0.08, k), dashCdMul: down(0.12, k) }) },
  { base: 'echo_boots', name: 'Cizme ale ecourilor', slot: 'boots', levelReq: 4, price: 220, shop: false,
    stats: k => ({ moveSpeedMul: up(0.1, k), dashCdMul: down(0.16, k) }) },
  // ── Inele: interacțiuni armă–magie ──
  { base: 'ember_ring', name: 'Inel de jar', slot: 'ring', levelReq: 2, price: 220, shop: false,
    stats: () => ({ effects: ['ember_return'] as GearEffectId[] }) },
  { base: 'conductor_ring', name: 'Inel de conductor', slot: 'ring', levelReq: 2, price: 220, shop: false,
    stats: () => ({ effects: ['charged_return'] as GearEffectId[] }) },
  { base: 'hot_ring', name: 'Inel de bronz încins', slot: 'ring', levelReq: 3, price: 80, shop: true,
    stats: k => ({ spearDamageMul: up(0.2, k) }) },
  { base: 'chain_ring', name: 'Verigă de zale', slot: 'ring', levelReq: 2, price: 70, shop: true,
    stats: k => ({ maxHpBonus: Math.round(25 * k) }) },
  // ── Talismane: modificatori de magie ──
  { base: 'soot_talisman', name: 'Talisman de funingine', slot: 'talisman', levelReq: 1, price: 70, shop: true,
    stats: k => ({ sealDurationMul: up(0.4, k) }) },
  { base: 'spark_talisman', name: 'Talisman al scânteii', slot: 'talisman', levelReq: 2, price: 80, shop: true,
    stats: k => ({ boltCdMul: down(0.3, k) }) },
  { base: 'quick_talisman', name: 'Talisman al grabei', slot: 'talisman', levelReq: 3, price: 130, shop: true,
    stats: k => ({ spellCdMul: down(0.1, k, 0.5) }) },
  { base: 'binding_talisman', name: 'Talismanul legăturii', slot: 'talisman', levelReq: 2, price: 230, shop: false,
    stats: k => ({ sealDurationMul: up(0.1, k), effects: ['binding_pull'] as GearEffectId[] }) },
];

export const baseById = (id: string) => ITEM_BASES.find(b => b.base === id);

/** Propoziția (declanșator + rezultat) generată din statistici și efecte; folosește GEAR_EFFECTS din catalog. */
export function describeStats(s: Partial<GearStats>): string {
  const out: string[] = [];
  const m = (v: number | undefined) => (v === undefined ? 0 : v);
  if (m(s.sealDurationMul) > 1) out.push(`Sigiliul de jar durează cu ${pct(s.sealDurationMul! - 1)}% mai mult.`);
  if (m(s.boltCdMul) && s.boltCdMul! < 1) out.push(`Fulgerul se reîncarcă cu ${pct(1 - s.boltCdMul!)}% mai repede.`);
  if (m(s.spellCdMul) && s.spellCdMul! < 1) out.push(`Toate magiile se reîncarcă cu ${pct(1 - s.spellCdMul!)}% mai repede.`);
  if (m(s.spearDamageMul) > 1) out.push(`Sulița lovește cu ${pct(s.spearDamageMul! - 1)}% mai tare.`);
  if (m(s.meleeDamageMul) > 1) out.push(`Lovitura apropiată face cu ${pct(s.meleeDamageMul! - 1)}% mai multe daune.`);
  if (m(s.returnDamageMul) > 1) out.push(`Returul suliței face cu ${pct(s.returnDamageMul! - 1)}% mai multe daune.`);
  if (m(s.spellDamageMul) > 1) out.push(`Magiile fac cu ${pct(s.spellDamageMul! - 1)}% mai multe daune.`);
  if (m(s.maxHpBonus) > 0) out.push(`+${s.maxHpBonus} viață maximă.`);
  if (m(s.armor) > 0) out.push(`Primești cu ${pct(s.armor!)}% mai puține daune.`);
  if (m(s.ccResist) > 0) out.push(`Efectele de control asupra ta durează cu ${pct(s.ccResist!)}% mai puțin.`);
  if (m(s.moveSpeedMul) > 1) out.push(`Te miști cu ${pct(s.moveSpeedMul! - 1)}% mai repede.`);
  if (m(s.dashCdMul) && s.dashCdMul! < 1) out.push(`Eschiva se reîncarcă cu ${pct(1 - s.dashCdMul!)}% mai repede.`);
  for (const e of s.effects ?? []) out.push(GEAR_EFFECTS[e].desc);
  return out.join(' ');
}

export function makeItem(baseId: string, rarity: Rarity, id: string, levelBump = 0): Item {
  const b = baseById(baseId) ?? ITEM_BASES[0];
  const stats = b.stats(RARITY_K[rarity]);
  return { id, base: b.base, name: b.name, slot: b.slot, rarity, levelReq: b.levelReq + levelBump, stats, desc: describeStats(stats) };
}

/** Prețul de cumpărare (bronz) al unui exemplar comun al bazei. */
export const buyPrice = (baseId: string) => baseById(baseId)?.price ?? 0;
/** Prețul de vânzare (bronz) al unui exemplar: 40% din valoarea lui. */
export function sellPrice(it: Item): number {
  const b = baseById(it.base);
  return Math.max(1, Math.floor((b?.price ?? 30) * RARITY_PRICE[it.rarity] * 0.4));
}

/** Bonusurile ACTIVE: doar obiectele echipate cu cerința de nivel îndeplinită (cu nivelul `level`). */
export function gearStatsOf(items: (Item | undefined)[], level: number): GearStats {
  const g: GearStats = { ...NO_GEAR, effects: [] };
  for (const it of items) {
    if (!it || it.levelReq > level) continue;
    const s = it.stats;
    if (s.sealDurationMul) g.sealDurationMul *= s.sealDurationMul;
    if (s.boltCdMul) g.boltCdMul *= s.boltCdMul;
    if (s.spearDamageMul) g.spearDamageMul *= s.spearDamageMul;
    if (s.maxHpBonus) g.maxHpBonus += s.maxHpBonus;
    if (s.meleeDamageMul) g.meleeDamageMul *= s.meleeDamageMul;
    if (s.returnDamageMul) g.returnDamageMul *= s.returnDamageMul;
    if (s.spellDamageMul) g.spellDamageMul *= s.spellDamageMul;
    if (s.spellCdMul) g.spellCdMul *= s.spellCdMul;
    if (s.armor) g.armor += s.armor;
    if (s.ccResist) g.ccResist += s.ccResist;
    if (s.moveSpeedMul) g.moveSpeedMul *= s.moveSpeedMul;
    if (s.dashCdMul) g.dashCdMul *= s.dashCdMul;
    for (const e of s.effects ?? []) if (!g.effects.includes(e)) g.effects.push(e);
  }
  g.armor = Math.min(0.6, g.armor);
  g.ccResist = Math.min(0.8, g.ccResist);
  return g;
}

// ───────────────────────────── compararea unei piese ─────────────────────────────

export interface ItemDiff {
  key: string;
  label: string;
  unit: 's' | '%' | 'hp' | 'dmg' | '';
  before: number;
  after: number;
  /** true = mai bine (câștigi), false = mai rău (pierzi). */
  gain: boolean;
  /** Text gata de afișat, ex. „Fulger: reîncărcare 3,5 s → 2,45 s”. */
  text: string;
}

export interface ItemComparison {
  /** Piesa purtată acum în același slot (sau null). */
  replaces: Item | null;
  /** Piesa nu e activă la nivelul curent (cerința de nivel): diferențele de mai jos sunt cele DE LA nivelul cerut. */
  inactiveUntil: number | null;
  gains: ItemDiff[];
  losses: ItemDiff[];
  /** Efecte speciale câștigate / pierdute (nume + descriere). */
  effectsGained: { id: GearEffectId; name: string; desc: string }[];
  effectsLost: { id: GearEffectId; name: string; desc: string }[];
  /** Rezumat într-o listă de rânduri „+ …” / „− …” (pentru UI simplu). */
  lines: string[];
}

interface Row { key: string; label: string; unit: ItemDiff['unit']; lowerIsBetter?: boolean; v: (g: GearStats) => number }

const C = CFG;
const ROWS: Row[] = [
  { key: 'melee', label: 'Lovitura apropiată: daune', unit: 'dmg', v: g => C.hero.melee.damage[0] * g.meleeDamageMul },
  { key: 'throw', label: 'Aruncarea suliței: daune', unit: 'dmg', v: g => C.spear.throwDamage * g.spearDamageMul },
  { key: 'return', label: 'Returul suliței: daune', unit: 'dmg', v: g => C.spear.returnDamage * g.spearDamageMul * g.returnDamageMul },
  { key: 'bolt_dmg', label: 'Fulger: daune', unit: 'dmg', v: g => C.skills.bolt.damage * g.spellDamageMul },
  { key: 'bolt_cd', label: 'Fulger: reîncărcare', unit: 's', lowerIsBetter: true, v: g => C.skills.bolt.cd * g.boltCdMul * g.spellCdMul },
  { key: 'seal_dur', label: 'Sigiliu: durată', unit: 's', v: g => C.skills.seal.duration * g.sealDurationMul },
  { key: 'seal_cd', label: 'Sigiliu: reîncărcare', unit: 's', lowerIsBetter: true, v: g => C.skills.seal.cd * g.spellCdMul },
  { key: 'hp', label: 'Viață maximă', unit: 'hp', v: g => C.hero.maxHp + g.maxHpBonus },
  { key: 'armor', label: 'Daune primite reduse', unit: '%', v: g => g.armor * 100 },
  { key: 'cc', label: 'Durata controlului asupra ta redusă', unit: '%', v: g => g.ccResist * 100 },
  { key: 'speed', label: 'Viteză de mers', unit: '%', v: g => g.moveSpeedMul * 100 },
  { key: 'dash', label: 'Eschivă: reîncărcare', unit: 's', lowerIsBetter: true, v: g => C.hero.dashCd * g.dashCdMul },
];

const fmtNum = (x: number, unit: ItemDiff['unit']) => {
  const s = unit === 's' ? x.toFixed(2).replace(/0$/, '').replace(/\.$/, '') : unit === 'hp' ? String(Math.round(x)) : unit === '%' ? String(Math.round(x * 10) / 10) : String(Math.round(x * 10) / 10);
  return s.replace('.', ',') + (unit === 's' ? ' s' : unit === '%' ? '%' : '');
};
export { fmtNum as formatStat };

/** Echipamentul profilului (slot → obiect) pentru calcule, cu un obiect înlocuit într-un slot. */
export function gearWith(inventory: Item[], equipped: Partial<Record<ItemSlot, string>>, level: number, swap?: Item): GearStats {
  const slots = { ...equipped };
  if (swap) slots[swap.slot] = swap.id;
  const items = ITEM_SLOTS.map(s => (swap && swap.slot === s ? swap : inventory.find(i => i.id === slots[s])));
  return gearStatsOf(items, level);
}

/**
 * Ce câștigi / ce pierzi dacă echipezi `item` în locul piesei purtate în slotul lui. Valorile sunt cele reale din luptă
 * (secunde, procente, daune din CFG × multiplicatori). Dacă piesa cere un nivel mai mare, compararea se face la acel nivel.
 */
export function compareItem(p: { level: number; inventory: Item[]; equipped: Partial<Record<ItemSlot, string>> }, item: Item): ItemComparison {
  const cur = p.inventory.find(i => i.id === p.equipped[item.slot]) ?? null;
  const level = Math.max(p.level, item.levelReq);
  const before = gearWith(p.inventory, p.equipped, level);
  const after = gearWith(p.inventory, p.equipped, level, item);
  const gains: ItemDiff[] = [], losses: ItemDiff[] = [];
  for (const r of ROWS) {
    const b = r.v(before), a = r.v(after);
    if (Math.abs(a - b) < 1e-6) continue;
    const gain = r.lowerIsBetter ? a < b : a > b;
    const d: ItemDiff = { key: r.key, label: r.label, unit: r.unit, before: b, after: a, gain, text: `${r.label}: ${fmtNum(b, r.unit)} → ${fmtNum(a, r.unit)}` };
    (gain ? gains : losses).push(d);
  }
  const fx = (ids: GearEffectId[]) => ids.map(id => ({ id, ...GEAR_EFFECTS[id] }));
  const effectsGained = fx(after.effects.filter(e => !before.effects.includes(e)));
  const effectsLost = fx(before.effects.filter(e => !after.effects.includes(e)));
  const lines = [
    ...gains.map(d => `+ ${d.text}`), ...effectsGained.map(e => `+ ${e.name}: ${e.desc}`),
    ...losses.map(d => `− ${d.text}`), ...effectsLost.map(e => `− ${e.name}: ${e.desc}`),
  ];
  return { replaces: cur, inactiveUntil: item.levelReq > p.level ? item.levelReq : null, gains, losses, effectsGained, effectsLost, lines };
}
