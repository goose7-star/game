// Contractul local al ferestrelor 2D din piață (Iris, instanța B). Tipurile sunt AICI, ca interfața să nu depindă de
// forma finală a profilului: Nexus scrie un adaptor `WindowsBackend` peste ProfileService / progression.ts.
// Textele magiilor și efectelor vin DOAR din catalogul unic (src/sim/content/catalog.ts).
import type { EffectId, GearEffectId, GearStats, SkillId, SkillSlot } from '../sim/types';

export type GearSlot = 'weapon' | 'helm' | 'armor' | 'boots' | 'ring' | 'talisman';
export const GEAR_SLOTS: GearSlot[] = ['weapon', 'helm', 'armor', 'boots', 'ring', 'talisman'];
export const SLOT_NAME: Record<GearSlot, string> = { weapon: 'Armă', helm: 'Coif', armor: 'Armură', boots: 'Bocanci', ring: 'Inel', talisman: 'Talisman' };
export type UiRarity = 'comun' | 'rar' | 'legendar';

export interface UiItem {
  id: string;
  /** Baza (pentru obiectul urmărit și pentru stocul fierarului). */
  base: string;
  name: string;
  slot: GearSlot;
  rarity: UiRarity;
  levelReq: number;
  /** Descriere scurtă (dacă nu are efect special). */
  desc: string;
  stats: Partial<GearStats>;
  /** Efectul special (declanșator + rezultat vine din GEAR_EFFECTS). */
  effect?: GearEffectId;
}

export interface UiMastery { points: number; /** Pragurile primei și celei de-a doua evoluții. */ thresholds: [number, number] }

export type DungeonId = 'foundry' | 'crypt';
export type Difficulty = 'normal' | 'veteran';

export interface UiDungeonState {
  unlocked: boolean;
  /** Victorii în acest dungeon (Veteran se deblochează la prima). */
  wins: number;
}

export interface UiPursuit { base: string | null; progress: number; need: number }

export interface UiChoice {
  id: string;
  title: string;
  options: [UiItem, UiItem];
}

/** Alegere magică în așteptare (după provocarea ramificației): +măiestrie sau deblocarea unei evoluții. */
export interface UiMagicChoice { id: string; title: string; options: { id: string; label: string; desc: string }[] }
/** Preferințele automatizării expuse în fereastra porții. */
export interface UiPrefs { branch: 'elite' | 'challenge'; novaReserve: boolean; storm: 'groups' | 'elites' }

export interface UiProfile {
  name: string;
  level: number;
  xp: number;
  xpNext: number;
  bronze: number;
  rebirths: number;
  maxRebirths: number;
  ascensionBossWins: number;
  totalBossWins: number;
  inventory: UiItem[];
  equipped: Partial<Record<GearSlot, string>>;
  skills: Record<SkillSlot, SkillId>;
  unlockedSkills: SkillId[];
  evolutions: Partial<Record<SkillId, EffectId>>;
  mastery: Record<SkillId, UiMastery>;
  permanentRunes: EffectId[];
  /** Runa de la altar în expediția curentă (nu există în piață). */
  altarRune?: EffectId | null;
  dungeons: Record<DungeonId, UiDungeonState>;
  pursuit: UiPursuit;
  /** Alegere 1-din-2 în așteptare (după primul Turnător). */
  pendingChoice?: UiChoice | null;
  /** Alegerea magică în așteptare (claimChoice(id, optionId)). */
  pendingMagic?: UiMagicChoice | null;
  /** Evoluții deblocate prin alegeri (în plus față de pragurile de măiestrie). */
  evolutionsUnlocked?: Partial<Record<SkillId, EffectId[]>>;
  prefs?: UiPrefs;
  /** Ultima setare a expediției (pentru preselectare). */
  lastRun?: { dungeon: DungeonId; difficulty: Difficulty; count: number };
}

export interface UiCompareLine { label: string; before: string; after: string; dir: 'up' | 'down' | 'same' }
export interface UiShopOffer { item: UiItem; price: number }
export interface UiResult { ok: boolean; error?: string }
export interface UiRebornInfo { ok: boolean; reasons: string[]; runeChoices: EffectId[]; preview: string[] }
export interface UiLootEntry { base: string; name: string; slot: GearSlot; rarity: UiRarity; note?: string }

export interface ExpeditionRequest { dungeon: DungeonId; difficulty: Difficulty; count: number; pursuit: string | null; auto: boolean }

/** Ce trebuie să ofere Nexus ferestrelor. Toate metodele de scriere sunt idempotente și validate în servicii. */
export interface WindowsBackend {
  readonly storageLabel: string;
  /** Profilul în forma de afișare (null până la încărcare). */
  view(): UiProfile | null;
  onChange(cb: () => void): () => void;
  /** TODO(Nexus): compareItem(profile,item). Dacă lipsește, fereastra calculează diferențele din item.stats. */
  compare?(item: UiItem): UiCompareLine[];
  equip(itemId: string): Promise<UiResult>;
  unequip(slot: GearSlot): Promise<UiResult>;
  /** Fierăria: piesele de bază de pe tejghea. */
  shopStock(): UiShopOffer[];
  sellPrice(item: UiItem): number;
  buy(base: string): Promise<UiResult>;
  sell(itemId: string): Promise<UiResult>;
  setSkills(q: SkillId, e: SkillId): Promise<UiResult>;
  setEvolution(skill: SkillId, effect: EffectId | null): Promise<UiResult>;
  setPursuit(base: string | null): Promise<UiResult>;
  /** Lootul disponibil într-un dungeon (inclusiv obiectele definitorii). */
  dungeonLoot(d: DungeonId, diff: Difficulty): UiLootEntry[];
  /** Înregistrează cererea; pornirea efectivă a partidei o face GameScene prin `onStartExpedition`. */
  startExpedition(req: ExpeditionRequest): Promise<UiResult>;
  claimChoice(choiceId: string, itemId: string): Promise<UiResult>;
  /** Preferințele automatizării (ramificație, rezerva Novei, Furtuna). */
  setPrefs?(prefs: Partial<UiPrefs>): Promise<UiResult>;
  rebornCheck(): UiRebornInfo | null;
  reborn(rune: EffectId | null, requestId: string): Promise<{ applied: boolean; error?: string }>;
}

/** Date statice ale dungeonurilor (afișare). TODO(Nexus/Atlas): mutate în catalog când există acolo. */
export interface DungeonInfo {
  id: DungeonId;
  name: string;
  blurb: string;
  mechanic: string;
  lockedText: string;
  veteran: { change: string; reward: string };
  normal: { change: string; reward: string };
}

export const DUNGEONS: Record<DungeonId, DungeonInfo> = {
  foundry: {
    id: 'foundry', name: 'Turnătoria',
    blurb: 'Trei camere de zidărie înnegrită și o cameră a Clopotului: Turnătorul.',
    mechanic: 'Jeturi de foc din cuptoare, cioburi care cad din clopotul crăpat și un ciocan care rămâne înfipt.',
    lockedText: '',
    normal: { change: 'Dificultate de bază.', reward: 'Recompensă de bază: XP, bronz și o piesă din prada Turnătorului.' },
    veteran: { change: 'Inamici cu mai multă viață și telegraph-uri mai scurte.', reward: 'Mai mult bronz și XP, cu șansă mai mare la obiecte rare.' },
  },
  crypt: {
    id: 'crypt', name: 'Cripta Ecourilor',
    blurb: 'Galerii de piatră rece unde clopotul bate din adâncuri.',
    mechanic: 'Camera celor trei conductoare: aici se descoperă Furtuna celor Trei Fulgere.',
    lockedText: 'Se deblochează după prima victorie contra Turnătorului.',
    normal: { change: 'Dificultate de bază.', reward: 'Recompensă de bază: XP, bronz și piese de armură.' },
    veteran: { change: 'Inamici mai rezistenți; conductoarele se reîncarcă mai repede.', reward: 'Mai mult bronz și XP, cu șansă mai mare la obiecte rare.' },
  },
};

// ───────────────────────── Statistici de obiecte ─────────────────────────

interface StatDef { key: keyof GearStats; label: string; kind: 'mul' | 'add' | 'pct'; lowerBetter?: boolean }
const STAT_DEFS: StatDef[] = [
  { key: 'spearDamageMul', label: 'Daune suliță', kind: 'mul' },
  { key: 'returnDamageMul', label: 'Daune la retur', kind: 'mul' },
  { key: 'meleeDamageMul', label: 'Daune lovitură scurtă', kind: 'mul' },
  { key: 'spellDamageMul', label: 'Daune magii', kind: 'mul' },
  { key: 'sealDurationMul', label: 'Durată Sigiliu', kind: 'mul' },
  { key: 'boltCdMul', label: 'Reîncărcare Fulger', kind: 'mul', lowerBetter: true },
  { key: 'spellCdMul', label: 'Reîncărcare magii', kind: 'mul', lowerBetter: true },
  { key: 'dashCdMul', label: 'Reîncărcare eschivă', kind: 'mul', lowerBetter: true },
  { key: 'moveSpeedMul', label: 'Viteză de mers', kind: 'mul' },
  { key: 'maxHpBonus', label: 'Viață maximă', kind: 'add' },
  { key: 'armor', label: 'Reducerea daunelor', kind: 'pct' },
  { key: 'ccResist', label: 'Rezistență la control', kind: 'pct' },
];

const fmtStat = (d: StatDef, v: number) => d.kind === 'mul' ? `${Math.round(v * 100)}%` : d.kind === 'pct' ? `${Math.round(v * 100)}%` : `${v >= 0 ? '+' : ''}${Math.round(v)}`;
const baseVal = (d: StatDef) => d.kind === 'mul' ? 1 : 0;

/** Rândurile de bonus ale unui obiect, în text (ex. „Daune suliță +20%”). */
export function statLines(it: UiItem): string[] {
  const out: string[] = [];
  for (const d of STAT_DEFS) {
    const v = it.stats[d.key] as number | undefined;
    if (v === undefined || v === baseVal(d)) continue;
    if (d.kind === 'mul') { const pc = Math.round((v - 1) * 100); out.push(`${d.label} ${pc >= 0 ? '+' : '−'}${Math.abs(pc)}%`); }
    else if (d.kind === 'pct') out.push(`${d.label} ${Math.round(v * 100)}%`);
    else out.push(`${d.label} ${v >= 0 ? '+' : ''}${Math.round(v)}`);
  }
  return out;
}

/** Diferențele între piesa purtată și cea aleasă (în lipsa lui compareItem din backend). Inactiv = fără efect acum. */
export function defaultCompare(p: UiProfile, it: UiItem): UiCompareLine[] {
  const worn = p.inventory.find(i => i.id === p.equipped[it.slot]);
  const act = (x: UiItem | undefined) => (x && x.levelReq <= p.level ? x : undefined);
  const a = act(worn), b = act(it);
  const out: UiCompareLine[] = [];
  for (const d of STAT_DEFS) {
    const va = (a?.stats[d.key] as number | undefined) ?? baseVal(d);
    const vb = (b?.stats[d.key] as number | undefined) ?? baseVal(d);
    if (va === baseVal(d) && vb === baseVal(d)) continue;
    const better = d.lowerBetter ? vb < va : vb > va;
    out.push({ label: d.label, before: fmtStat(d, va), after: fmtStat(d, vb), dir: vb === va ? 'same' : better ? 'up' : 'down' });
  }
  return out;
}
