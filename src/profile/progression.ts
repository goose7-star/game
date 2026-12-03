// Regulile progresului persistent (Nexus, preluat de la Atlas): profil v2, XP, niveluri, pradă personală, echipament
// pe 6 sloturi, măiestrie și evoluții, obiectul urmărit (pity), fierăria (bronz), alegeri de recompensă, reborn.
// Funcții pure, fără stocare și fără rețea: serverul de partidă și backend-urile client le apelează, stocarea doar salvează.
// Orice acordare e IDEMPOTENTĂ: o recompensă, o alegere sau un reborn cu același id nu se aplică de două ori
// (clic repetat, reconectare, reîncărcarea paginii).
import { EFFECT_NAMES } from '../sim/content/catalog';
import {
  DEFAULT_BOT_PREFS, SKILL_EFFECTS, type BotPrefs, type EffectId, type GearStats, type PlayerLoadout, type RuneId, type SkillId, type SkillSlot,
} from '../sim/types';
import {
  CHALLENGE_MASTERY, DIFFICULTIES, DIFFICULTY_INFO, DUNGEON_INFO, MASTERY_THRESHOLDS, PITY_N, SKILL_LABEL, buildIndicators,
  type Difficulty,
} from './content';
import {
  ITEM_BASES, ITEM_SLOTS, SLOT_NAMES, baseById, buyPrice, compareItem, describeStats, gearWith, makeItem, sellPrice,
  type Item, type ItemSlot, type Rarity,
} from './gear';

export * from './gear';
export * from './content';

export const PROGRESSION = {
  /** Nivelul minim pentru reborn (configurabil). */
  rebornLevel: 8,
  /** Câte trepte de reborn are prototipul. */
  maxRebirths: 2,
  /** XP pentru următorul nivel: base + step × (nivel − 1). */
  xpBase: 100,
  xpStep: 60,
  /** XP pentru o expediție câștigată și bonusuri. */
  xpVictory: 140,
  xpPerKill: 4,
  /** Mod de test: multiplicator de XP (activ cu ?xp=fast sau setarea din refugiu). */
  fastXpMul: 24,
  maxLevel: 30,
  /** Bronz: victorie / înfrângere + per inamic; veteranii primesc ×1,5. */
  bronzeVictory: 45,
  bronzeDefeat: 8,
  bronzePerKill: 2,
  veteranBronzeMul: 1.5,
};

// ───────────────────────────── profil v2 ─────────────────────────────

export const PROFILE_VERSION = 2 as const;

export interface Unlocks {
  /** Nova de gheață (după prima victorie contra Turnătorului). */
  nova: boolean;
  /** Cripta Ecourilor (după prima victorie contra Turnătorului). */
  crypt: boolean;
  /** dungeonId → dificultatea Veteran deblocată (prima victorie în acel dungeon). */
  veteran: Record<string, boolean>;
  /** dungeonId → ramificația (ruta opțională) deblocată pentru expedițiile următoare. */
  branch: Record<string, boolean>;
}

export interface Pursuit {
  dungeonId: string;
  /** Baza piesei țintă (din tabelul dungeonului). */
  base: string;
  /** Victorii în acest dungeon fără ca piesa să pice (pity); garantată la PITY_N. */
  pity: number;
}

/** O opțiune dintr-o alegere de recompensă: o piesă, măiestrie bonus pentru o magie sau o evoluție deblocată. */
export interface ChoiceOption {
  id: string;
  kind: 'item' | 'mastery' | 'evolution';
  label: string;
  desc: string;
  item?: Item;
  skill?: SkillId;
  effect?: EffectId;
  amount?: number;
}

/** Alegere de recompensă (1 din N); `picked` o face idempotentă: a doua alegere cu același id nu mai schimbă nimic. */
export interface RewardChoice {
  id: string;
  kind: 'gear' | 'magic';
  title: string;
  options: ChoiceOption[];
  picked?: string;
}

export interface TotalStats {
  expeditions: number;
  victories: number;
  defeats: number;
  kills: number;
  /** Secunde jucate în expediții. */
  timePlayed: number;
  /** dungeonId → cel mai bun timp de victorie (s). */
  bestTime: Record<string, number>;
  bronzeEarned: number;
  /** Ultima expediție (pentru ecranul final). */
  lastRun?: { dungeonId: string; difficulty: string; victory: boolean; time: number; kills: number; indicators: string[] };
}

export interface Profile {
  version: 2;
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
  /** Moneda unică: bronz. */
  bronze: number;
  /** Numărătoarea cumpărăturilor (id-uri unice de exemplar). */
  shopSeq: number;
  /** Magiile descoperite (Fulger + Sigiliu implicit). */
  unlockedSkills: SkillId[];
  /** Magiile de pe Q și E. */
  skills: Record<SkillSlot, SkillId>;
  /** Măiestria acumulată per magie. */
  mastery: Partial<Record<SkillId, number>>;
  /** Evoluțiile deblocate per magie (prin măiestrie sau recompense). */
  evolutionsUnlocked: Partial<Record<SkillId, EffectId[]>>;
  /** Evoluția activă aleasă per magie. */
  evolutions: Partial<Record<SkillId, EffectId>>;
  unlocks: Unlocks;
  /** dungeonId → dificultate → victorii. */
  dungeonVictories: Record<string, Partial<Record<Difficulty, number>>>;
  /** Obiectul urmărit (ales la poartă) + pity. */
  pursuit: Pursuit | null;
  /** Alegeri de recompensă (în așteptare sau rezolvate; ultimele 20). */
  choices: RewardChoice[];
  stats: TotalStats;
}

export function newProfile(charId: string, name: string): Profile {
  return {
    version: PROFILE_VERSION, charId, name, level: 1, xp: 0, rebirths: 0, ascensionBossWins: 0, totalBossWins: 0,
    permanentRunes: [], inventory: [], equipped: {}, claimed: [], rebornRequests: [],
    botPrefs: { ...DEFAULT_BOT_PREFS }, fastXp: false, updatedAt: 0,
    bronze: 0, shopSeq: 0,
    unlockedSkills: ['bolt', 'seal'], skills: { q: 'bolt', e: 'seal' }, mastery: {}, evolutionsUnlocked: {}, evolutions: {},
    unlocks: { nova: false, crypt: false, veteran: {}, branch: {} },
    dungeonVictories: {}, pursuit: null, choices: [],
    stats: { expeditions: 0, victories: 0, defeats: 0, kills: 0, timePlayed: 0, bestTime: {}, bronzeEarned: 0 },
  };
}

const SKILLS: SkillId[] = ['bolt', 'seal', 'nova', 'storm'];
const isSkill = (s: unknown): s is SkillId => SKILLS.includes(s as SkillId);
const isEffectOf = (skill: SkillId, e: unknown): e is EffectId => (SKILL_EFFECTS[skill] as string[]).includes(e as string);
const obj = <T extends object>(v: unknown, d: T): T => (v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : d);
const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function normalizeItem(raw: Item): Item {
  const b = baseById(raw.base);
  const slot: ItemSlot = b ? b.slot : ITEM_SLOTS.includes(raw.slot) ? raw.slot : 'ring';
  const rarity: Rarity = raw.rarity === 'rar' || raw.rarity === 'legendar' ? raw.rarity : 'comun';
  const stats = obj(raw.stats, {}) as Item['stats'];
  return {
    id: String(raw.id), base: String(raw.base ?? ''), name: String(raw.name ?? b?.name ?? 'Piesă'), slot, rarity,
    levelReq: Math.max(1, Math.round(numOr(raw.levelReq, b?.levelReq ?? 1))), stats,
    desc: typeof raw.desc === 'string' && raw.desc ? raw.desc : describeStats(stats),
  };
}

/**
 * Completează un profil vechi / parțial cu valorile implicite (încărcare robustă) și migrează v1 → v2:
 * obiectele vechi (ring / talisman) rămân, echipamentul se distribuie în sloturile potrivite, inventarul și progresul
 * se păstrează; cine învinsese deja Turnătorul primește deblocările (Nova, Cripta, Veteran, ramificația) cu victoriile numărate.
 */
export function normalizeProfile(raw: Partial<Profile> & { charId: string }): Profile {
  const base = newProfile(raw.charId, raw.name ?? 'Vânător');
  const wasV1 = (raw as { version?: number }).version !== 2;
  const p = { ...base, ...raw, version: PROFILE_VERSION, botPrefs: { ...base.botPrefs, ...obj(raw.botPrefs, {}) } } as Profile;
  p.inventory = (Array.isArray(p.inventory) ? p.inventory : []).filter(i => i && typeof i === 'object' && i.id).map(normalizeItem);
  p.claimed = Array.isArray(p.claimed) ? p.claimed.slice(-500) : [];
  p.rebornRequests = Array.isArray(p.rebornRequests) ? p.rebornRequests.slice(-50) : [];
  p.permanentRunes = (p.permanentRunes ?? []).filter((r): r is RuneId => r === 'chain_bolt' || r === 'explosive_seal');
  // Echipamentul: fiecare piesă echipată merge în slotul ei real; referințele rupte dispar.
  const eq: Partial<Record<ItemSlot, string>> = {};
  for (const id of Object.values(obj(raw.equipped, {}) as Record<string, string>)) {
    const it = p.inventory.find(i => i.id === id);
    if (it && !eq[it.slot]) eq[it.slot] = it.id;
  }
  p.equipped = eq;
  p.bronze = Math.max(0, Math.round(numOr(p.bronze, 0)));
  p.shopSeq = Math.max(0, Math.round(numOr(p.shopSeq, 0)));
  p.unlockedSkills = [...new Set<SkillId>(['bolt', 'seal', ...(Array.isArray(p.unlockedSkills) ? p.unlockedSkills.filter(isSkill) : [])])];
  const sk = obj(p.skills, base.skills);
  p.skills = { q: isSkill(sk.q) && p.unlockedSkills.includes(sk.q) ? sk.q : 'bolt', e: isSkill(sk.e) && p.unlockedSkills.includes(sk.e) ? sk.e : 'seal' };
  if (p.skills.q === p.skills.e) p.skills = { q: 'bolt', e: 'seal' };
  p.mastery = {};
  for (const [k, v] of Object.entries(obj(raw.mastery, {}))) if (isSkill(k)) p.mastery[k] = Math.max(0, numOr(v, 0));
  p.evolutionsUnlocked = {};
  for (const [k, v] of Object.entries(obj(raw.evolutionsUnlocked, {}))) {
    if (isSkill(k) && Array.isArray(v)) p.evolutionsUnlocked[k] = [...new Set((v as unknown[]).filter((e): e is EffectId => isEffectOf(k, e)))];
  }
  p.evolutions = {};
  for (const [k, v] of Object.entries(obj(raw.evolutions, {}))) {
    if (isSkill(k) && isEffectOf(k, v) && (p.evolutionsUnlocked[k] ?? []).includes(v)) p.evolutions[k] = v;
  }
  const un = obj(raw.unlocks, base.unlocks);
  p.unlocks = { nova: !!un.nova, crypt: !!un.crypt, veteran: { ...obj(un.veteran, {}) }, branch: { ...obj(un.branch, {}) } };
  p.dungeonVictories = obj(raw.dungeonVictories, {});
  p.stats = { ...base.stats, ...obj(raw.stats, {}), bestTime: { ...obj(obj(raw.stats, base.stats).bestTime, {}) } };
  p.choices = (Array.isArray(p.choices) ? p.choices : []).filter(c => c && c.id && Array.isArray(c.options)).slice(-20);
  const pu = raw.pursuit;
  p.pursuit = pu && typeof pu === 'object' && DUNGEON_INFO[pu.dungeonId]?.table.includes(pu.base) ? { dungeonId: pu.dungeonId, base: pu.base, pity: Math.max(0, Math.round(numOr(pu.pity, 0))) } : null;
  if (wasV1 && p.totalBossWins > 0) {
    // Salvare veche: cine a învins deja Turnătorul are deblocările lui.
    p.unlocks.nova = true; p.unlocks.crypt = true;
    p.unlocks.veteran.foundry = true; p.unlocks.branch.foundry = true;
    if (!p.unlockedSkills.includes('nova')) p.unlockedSkills.push('nova');
    const dv = (p.dungeonVictories.foundry ??= {});
    dv.normal = Math.max(dv.normal ?? 0, p.totalBossWins);
    p.stats.victories = Math.max(p.stats.victories, p.totalBossWins);
    p.stats.expeditions = Math.max(p.stats.expeditions, p.totalBossWins);
  }
  syncEvolutions(p);
  return p;
}

export const xpToNext = (level: number) => PROGRESSION.xpBase + PROGRESSION.xpStep * (level - 1);

/** Personajul a încheiat cel puțin o expediție (după prima expediție intrarea în partidă duce în piață). */
export const hasPlayed = (p: Pick<Profile, 'stats' | 'totalBossWins'>) => p.stats.expeditions > 0 || p.totalBossWins > 0;

// ───────────────────────────── măiestrie și evoluții ─────────────────────────────

/** Evoluțiile deblocate de măiestrie: la 150 prima (din carte), la 400 a doua. Deblocarea e automată, în ordinea din carte. */
export function syncEvolutions(p: Profile): EffectId[] {
  const gained: EffectId[] = [];
  for (const skill of SKILLS) {
    if (!p.unlockedSkills.includes(skill)) continue;
    const m = p.mastery[skill] ?? 0;
    MASTERY_THRESHOLDS.forEach((need, i) => {
      if (m < need) return;
      const e = SKILL_EFFECTS[skill][i];
      const list = (p.evolutionsUnlocked[skill] ??= []);
      if (!list.includes(e)) { list.push(e); gained.push(e); if (!p.evolutions[skill]) p.evolutions[skill] = e; }
    });
  }
  return gained;
}

/** Progresul măiestriei unei magii: cât are, următorul prag și câte evoluții sunt deblocate. */
export function masteryInfo(p: Profile, skill: SkillId) {
  const m = p.mastery[skill] ?? 0;
  const unlocked = p.evolutionsUnlocked[skill] ?? [];
  const next = MASTERY_THRESHOLDS.find(t => m < t) ?? null;
  return { mastery: m, next, unlocked, nextEffect: next === null ? null : SKILL_EFFECTS[skill][MASTERY_THRESHOLDS.indexOf(next as (typeof MASTERY_THRESHOLDS)[number])] ?? null, name: SKILL_LABEL[skill] };
}

// ───────────────────────────── pradă ─────────────────────────────

/** Hash determinist (FNV-1a) → [0,1): același id de recompensă dă mereu același obiect. */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 100000) / 100000;
}

/** Ce s-a întâmplat în expediție (decis de server, din World): intrarea recompensei. */
export interface RunSummary {
  dungeonId: string;
  difficulty: Difficulty;
  /** Expediția a folosit ramificația deblocată. */
  branch: boolean;
  victory: boolean;
  kills: number;
  /** Secunde de joc. */
  time: number;
  /** Contoarele de build (p.build). */
  build: Record<string, number>;
  /** Măiestria câștigată per magie (p.masteryGain). */
  mastery: Partial<Record<SkillId, number>>;
  /** Magiile descoperite în expediție (Furtuna în Criptă). */
  skills: SkillId[];
  /** Ramificații terminate: elită / provocare. */
  branchDone: ('elite' | 'challenge')[];
  damageTaken: number;
}

export function defaultRun(kills = 0, victory = false): RunSummary {
  return { dungeonId: 'foundry', difficulty: 'normal', branch: false, victory, kills, time: 0, build: {}, mastery: {}, skills: [], branchDone: [], damageTaken: 0 };
}

/** Validează un RunSummary primit de la un client / transport (valori limitate). */
export function sanitizeRun(raw: unknown): RunSummary {
  const r = obj(raw, {} as Partial<RunSummary>);
  const d = defaultRun();
  const dungeonId = typeof r.dungeonId === 'string' && DUNGEON_INFO[r.dungeonId] ? r.dungeonId : d.dungeonId;
  const build: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(r.build, {})).slice(0, 24)) if (/^[a-zA-Z0-9_]{1,32}$/.test(k)) build[k] = Math.max(0, Math.min(9999, Math.round(numOr(v, 0))));
  const mastery: RunSummary['mastery'] = {};
  for (const [k, v] of Object.entries(obj(r.mastery, {}))) if (isSkill(k)) mastery[k] = Math.max(0, Math.min(400, Math.round(numOr(v, 0))));
  return {
    dungeonId, difficulty: r.difficulty === 'veteran' ? 'veteran' : 'normal', branch: !!r.branch, victory: !!r.victory,
    kills: Math.max(0, Math.min(999, Math.round(numOr(r.kills, 0)))), time: Math.max(0, Math.min(36000, numOr(r.time, 0))),
    build, mastery, skills: (Array.isArray(r.skills) ? r.skills : []).filter(isSkill),
    branchDone: (Array.isArray(r.branchDone) ? r.branchDone : []).filter((k): k is 'elite' | 'challenge' => k === 'elite' || k === 'challenge'),
    damageTaken: Math.max(0, Math.min(99999, Math.round(numOr(r.damageTaken, 0)))),
  };
}

/** Piesa clamp-ată pe nivelul jucătorului (pradă: trebuie să se poată simți imediat, cerința nu depășește nivelul+1). */
function lootItem(profile: Profile, baseId: string, rarity: Rarity, id: string): Item {
  const bump = rarity === 'legendar' ? 2 : rarity === 'rar' ? 1 : 0;
  const it = makeItem(baseId, rarity, id, bump);
  it.levelReq = Math.max(1, Math.min(it.levelReq, profile.level + 1));
  return it;
}

function pickFrom(table: string[], key: string) { return table[Math.floor(hash01(key) * table.length) % table.length]; }

/**
 * Alege o bază din tabel evitând repetiția fără câștig: întâi piese pe care jucătorul NU le are încă,
 * apoi pe cele pe care le are doar la raritate mai mică; abia la final orice bază (determinist din cheie).
 */
function pickFresh(profile: Profile, table: string[], key: string): string {
  const owned = new Set(profile.inventory.map(i => i.base));
  const fresh = table.filter(b => !owned.has(b));
  if (fresh.length) return pickFrom(fresh, key);
  const best = new Map<string, number>();
  const rank = { comun: 0, rar: 1, legendar: 2 } as Record<string, number>;
  for (const i of profile.inventory) best.set(i.base, Math.max(best.get(i.base) ?? 0, rank[i.rarity] ?? 0));
  const upgradable = table.filter(b => (best.get(b) ?? 0) < 2);
  return pickFrom(upgradable.length ? upgradable : table, key);
}

/** Raritatea nu scade sub ce are deja jucătorul pe acea bază (o dublură e măcar o îmbunătățire). */
function rarityAtLeastOwned(profile: Profile, base: string, r: Rarity): Rarity {
  const rank: Rarity[] = ['comun', 'rar', 'legendar'];
  const have = profile.inventory.filter(i => i.base === base).reduce((m, i) => Math.max(m, rank.indexOf(i.rarity)), -1);
  return have >= 0 && rank.indexOf(r) <= have ? rank[Math.min(2, have + 1)] : r;
}
function rollRarity(key: string, minRar = false): Rarity {
  const r = hash01(key);
  const base: Rarity = r < 0.1 ? 'legendar' : r < 0.42 ? 'rar' : 'comun';
  return minRar && base === 'comun' ? 'rar' : base;
}

/** Prada personală după boss (compat: un singur obiect determinist). */
export function rollLoot(rewardId: string, profile: Profile): Item[] {
  const t = DUNGEON_INFO.foundry.table;
  return [lootItem(profile, pickFrom(t, rewardId + ':base'), rollRarity(rewardId + ':rar'), rewardId + ':0')];
}

// ───────────────────────────── recompense ─────────────────────────────

export interface Reward {
  /** Unic per (partidă, expediție, personaj). */
  id: string;
  xp: number;
  items: Item[];
  bossWin: boolean;
  /** Bronz câștigat. */
  bronze: number;
  /** Măiestria adăugată per magie. */
  mastery: Partial<Record<SkillId, number>>;
  /** Alegeri noi (1 din N) care așteaptă jucătorul: claimChoice(rewardId, optionId). */
  choices: RewardChoice[];
  /** Ce s-a deblocat: 'nova' | 'crypt' | 'veteran:<dungeon>' | 'branch:<dungeon>' | 'skill:<id>'. */
  unlocks: string[];
  skills: SkillId[];
  /** Obiectul urmărit: progresul după această victorie. */
  pursuit?: { dungeonId: string; base: string; name: string; pity: number; needed: number; hit: boolean; guaranteed: boolean };
  /** Indicatorii de build pentru ecranul final („Ai aprins sulița de 7 ori”). */
  indicators: string[];
  run: { dungeonId: string; difficulty: Difficulty; branch: boolean; victory: boolean; time: number; kills: number; damageTaken: number };
}

/** Compat: buildReward(id, profile, kills, victory) sau buildReward(id, profile, run: RunSummary). */
export function buildReward(rewardId: string, profile: Profile, runOrKills: RunSummary | number, victoryArg = false): Reward {
  const run = typeof runOrKills === 'number' ? defaultRun(runOrKills, victoryArg) : runOrKills;
  const victory = run.victory;
  const info = DUNGEON_INFO[run.dungeonId] ?? DUNGEON_INFO.foundry;
  const veteran = run.difficulty === 'veteran';
  const mul = profile.fastXp ? PROGRESSION.fastXpMul : 1;
  const xp = Math.round(((victory ? PROGRESSION.xpVictory : 30) + run.kills * PROGRESSION.xpPerKill) * mul);
  let bronze = (victory ? PROGRESSION.bronzeVictory : PROGRESSION.bronzeDefeat) + run.kills * PROGRESSION.bronzePerKill;
  if (veteran && victory) bronze = Math.round(bronze * PROGRESSION.veteranBronzeMul);

  const items: Item[] = [];
  const choices: RewardChoice[] = [];
  const unlocks: string[] = [];
  const winsHere = totalWins(profile, run.dungeonId);
  const firstBossWin = victory && profile.totalBossWins === 0;
  const firstWinHere = victory && winsHere === 0;

  if (victory) {
    if (firstBossWin) {
      // Prima victorie contra Turnătorului: 1 din 2 piese care schimbă comportamentul unei abilități.
      const second = hash01(rewardId + ':pair') < 0.5 ? 'conductor_ring' : 'binding_talisman';
      choices.push({
        id: rewardId + ':first', kind: 'gear', title: 'Alege o piesă care schimbă o magie',
        options: ['ember_ring', second].map(b => {
          const it = lootItem(profile, b, 'rar', `${rewardId}:first:${b}`);
          return { id: it.id, kind: 'item' as const, label: it.name, desc: it.desc, item: it };
        }),
      });
    } else {
      // Pradă obișnuită din tabelul dungeonului (în Criptă, prima victorie dă garantat piesa ei specială).
      const table = info.table;
      const key = rewardId + ':drop';
      const base = firstWinHere && info.firstWinBase ? info.firstWinBase : pickFresh(profile, table, key);
      items.push(lootItem(profile, base, rarityAtLeastOwned(profile, base, rollRarity(key + ':rar', veteran)), rewardId + ':0'));
    }
  }
  if (run.branchDone.includes('elite')) {
    // Ramificația elită: o piesă de echipament garantată (cel puțin rară).
    { const eb = pickFresh(profile, info.table, rewardId + ':elite'); items.push(lootItem(profile, eb, rarityAtLeastOwned(profile, eb, rollRarity(rewardId + ':elite:rar', true)), rewardId + ':elite')); }
  }
  // Obiectul urmărit: fiecare victorie în dungeonul lui fără piesa țintă adaugă progres; garantată după PITY_N.
  let pursuit: Reward['pursuit'];
  if (profile.pursuit && profile.pursuit.dungeonId === run.dungeonId && victory) {
    const target = profile.pursuit.base;
    const hit = items.some(i => i.base === target);
    let pity = hit ? 0 : profile.pursuit.pity + 1;
    let guaranteed = false;
    if (!hit && pity >= PITY_N) {
      items.push(lootItem(profile, target, rollRarity(rewardId + ':pity:rar', veteran), rewardId + ':pity'));
      pity = 0; guaranteed = true;
    }
    pursuit = { dungeonId: run.dungeonId, base: target, name: baseById(target)?.name ?? target, pity, needed: PITY_N, hit: hit || guaranteed, guaranteed };
  }
  // Provocarea: recompensă magică (măiestrie bonus pentru o magie aleasă sau o evoluție deblocată).
  if (run.branchDone.includes('challenge')) {
    const opts: ChoiceOption[] = [];
    const equippedSkills = [...new Set([profile.skills.q, profile.skills.e])];
    for (const sk of [...equippedSkills, ...profile.unlockedSkills.filter(s => !equippedSkills.includes(s))].slice(0, 3)) {
      opts.push({ id: `mastery:${sk}`, kind: 'mastery', skill: sk, amount: CHALLENGE_MASTERY, label: `Măiestrie: ${SKILL_LABEL[sk]}`, desc: `+${CHALLENGE_MASTERY} măiestrie pentru ${SKILL_LABEL[sk]}.` });
    }
    for (const sk of equippedSkills) {
      const e = SKILL_EFFECTS[sk].find(x => !(profile.evolutionsUnlocked[sk] ?? []).includes(x));
      if (e) { opts.push({ id: `evo:${e}`, kind: 'evolution', skill: sk, effect: e, label: `Evoluție: ${EFFECT_NAMES[e]}`, desc: `Deblochezi evoluția „${EFFECT_NAMES[e]}” pentru ${SKILL_LABEL[sk]}.` }); break; }
    }
    choices.push({ id: rewardId + ':challenge', kind: 'magic', title: 'Recompensa provocării: alege o binecuvântare magică', options: opts.slice(0, 4) });
  }
  if (firstBossWin) {
    unlocks.push('nova', 'crypt');
    unlocks.push('branch:' + run.dungeonId);
  }
  if (firstWinHere) unlocks.push('veteran:' + run.dungeonId);
  for (const s of run.skills) if (!profile.unlockedSkills.includes(s) && s !== 'nova') unlocks.push('skill:' + s);

  const mastery: Reward['mastery'] = {};
  for (const [k, v] of Object.entries(run.mastery)) if (isSkill(k) && v! > 0) mastery[k] = Math.round(v!);
  return {
    id: rewardId, xp, items, bossWin: victory, bronze, mastery, choices, unlocks, skills: run.skills.filter(s => s !== 'nova'),
    pursuit, indicators: buildIndicators(run.build),
    run: { dungeonId: run.dungeonId, difficulty: run.difficulty, branch: run.branch, victory, time: run.time, kills: run.kills, damageTaken: run.damageTaken },
  };
}

export const totalWins = (p: Pick<Profile, 'dungeonVictories'>, dungeonId: string) =>
  Object.values(p.dungeonVictories[dungeonId] ?? {}).reduce((a: number, b) => a + (b ?? 0), 0);

export interface ApplyResult { profile: Profile; applied: boolean; levelsGained: number; newEvolutions: EffectId[] }

const noop = (p: Profile): ApplyResult => ({ profile: p, applied: false, levelsGained: 0, newEvolutions: [] });

/** Aplică o recompensă. A doua aplicare cu același id nu schimbă nimic. */
export function applyReward(p0: Profile, r: Reward): ApplyResult {
  if (p0.claimed.includes(r.id)) return noop(p0);
  const p: Profile = structuredClone(p0);
  p.claimed = [...p.claimed, r.id].slice(-500);
  const startLevel = p.level;
  p.xp += r.xp;
  while (p.level < PROGRESSION.maxLevel && p.xp >= xpToNext(p.level)) { p.xp -= xpToNext(p.level); p.level++; }
  if (p.level >= PROGRESSION.maxLevel) p.xp = Math.min(p.xp, xpToNext(p.level) - 1);
  for (const it of r.items) if (!p.inventory.some(i => i.id === it.id)) p.inventory.push(it);
  p.bronze += r.bronze ?? 0;
  const run = r.run;
  if (r.bossWin) { p.ascensionBossWins++; p.totalBossWins++; }
  // Primul obiect dintr-un slot gol se echipează singur (satisfacție imediată); restul se compară în refugiu / fierărie.
  for (const it of r.items) if (!p.equipped[it.slot]) p.equipped[it.slot] = it.id;
  // Deblocări.
  for (const u of r.unlocks ?? []) {
    if (u === 'nova') { p.unlocks.nova = true; if (!p.unlockedSkills.includes('nova')) p.unlockedSkills.push('nova'); }
    else if (u === 'crypt') p.unlocks.crypt = true;
    else if (u.startsWith('veteran:')) p.unlocks.veteran[u.slice(8)] = true;
    else if (u.startsWith('branch:')) p.unlocks.branch[u.slice(7)] = true;
  }
  for (const s of r.skills ?? []) if (isSkill(s) && !p.unlockedSkills.includes(s)) p.unlockedSkills.push(s);
  // Victorii, statistici, măiestrie.
  if (run) {
    if (r.bossWin) {
      const dv = (p.dungeonVictories[run.dungeonId] ??= {});
      dv[run.difficulty] = (dv[run.difficulty] ?? 0) + 1;
      const best = p.stats.bestTime[run.dungeonId];
      if (run.time > 0 && (best === undefined || run.time < best)) p.stats.bestTime[run.dungeonId] = Math.round(run.time);
    }
    p.stats.expeditions++;
    if (r.bossWin) p.stats.victories++; else p.stats.defeats++;
    p.stats.kills += run.kills;
    p.stats.timePlayed += Math.round(run.time);
    p.stats.bronzeEarned += r.bronze ?? 0;
    p.stats.lastRun = { dungeonId: run.dungeonId, difficulty: run.difficulty, victory: r.bossWin, time: Math.round(run.time), kills: run.kills, indicators: r.indicators ?? [] };
  }
  for (const [k, v] of Object.entries(r.mastery ?? {})) if (isSkill(k) && p.unlockedSkills.includes(k)) p.mastery[k] = (p.mastery[k] ?? 0) + (v ?? 0);
  // Alegeri noi.
  for (const c of r.choices ?? []) if (!p.choices.some(x => x.id === c.id)) p.choices.push(structuredClone(c));
  p.choices = p.choices.slice(-20);
  // Obiectul urmărit.
  if (r.pursuit && p.pursuit && p.pursuit.dungeonId === r.pursuit.dungeonId && p.pursuit.base === r.pursuit.base) p.pursuit.pity = r.pursuit.pity;
  const newEvolutions = syncEvolutions(p);
  p.updatedAt = Date.now();
  return { profile: p, applied: true, levelsGained: p.level - startLevel, newEvolutions };
}

/** Acordare directă a unei piese (ex. prima piesă din expediție), idempotentă pe `grantId`. */
export function grantItem(p0: Profile, grantId: string, baseId: string, rarity: Rarity = 'comun'): { profile: Profile; applied: boolean; item?: Item } {
  if (p0.claimed.includes(grantId)) return { profile: p0, applied: false, item: p0.inventory.find(i => i.id === grantId) };
  const p = structuredClone(p0);
  p.claimed = [...p.claimed, grantId].slice(-500);
  const it = makeItem(baseId, rarity, grantId);
  it.levelReq = Math.max(1, Math.min(it.levelReq, p.level));
  p.inventory.push(it);
  p.updatedAt = Date.now();
  return { profile: p, applied: true, item: it };
}

/** Prima piesă simplă (în prima expediție, după Sala Lanțurilor): suliță de fier, activă de la nivelul 1. */
export const FIRST_DROP_BASE = 'iron_spear';
export const firstDropId = (charId: string) => `first:${charId}`;

// ───────────────────────────── alegeri de recompensă ─────────────────────────────

export interface OpResult { profile: Profile; applied: boolean; error?: string }
const fail = (p: Profile, error: string): OpResult => ({ profile: p, applied: false, error });

/** Alege opțiunea `optionId` din alegerea `rewardId`. Idempotent: aceeași alegere repetată nu face nimic; alta, după prima, e refuzată. */
export function claimChoice(p0: Profile, rewardId: string, optionId: string): OpResult & { newEvolutions: EffectId[] } {
  const ch = p0.choices.find(c => c.id === rewardId);
  const res = (o: OpResult) => ({ ...o, newEvolutions: [] as EffectId[] });
  if (!ch) return res(fail(p0, 'Alegerea nu există.'));
  if (ch.picked) return res(ch.picked === optionId ? { profile: p0, applied: false } : fail(p0, 'Ai ales deja din această recompensă.'));
  const opt = ch.options.find(o => o.id === optionId);
  if (!opt) return res(fail(p0, 'Opțiune necunoscută.'));
  const p = structuredClone(p0);
  const c = p.choices.find(x => x.id === rewardId)!;
  c.picked = opt.id;
  if (opt.kind === 'item' && opt.item) {
    if (!p.inventory.some(i => i.id === opt.item!.id)) p.inventory.push(structuredClone(opt.item));
  } else if (opt.kind === 'mastery' && opt.skill) {
    p.mastery[opt.skill] = (p.mastery[opt.skill] ?? 0) + (opt.amount ?? 0);
  } else if (opt.kind === 'evolution' && opt.skill && opt.effect) {
    const list = (p.evolutionsUnlocked[opt.skill] ??= []);
    if (!list.includes(opt.effect)) list.push(opt.effect);
    if (!p.evolutions[opt.skill]) p.evolutions[opt.skill] = opt.effect;
  }
  const newEvolutions = syncEvolutions(p);
  if (opt.kind === 'evolution' && opt.effect) newEvolutions.push(opt.effect);
  p.updatedAt = Date.now();
  return { profile: p, applied: true, newEvolutions };
}

/** Alegerile încă nefăcute. */
export const pendingChoices = (p: Profile) => p.choices.filter(c => !c.picked);

// ───────────────────────────── echipament, fierărie ─────────────────────────────

export function equip(p0: Profile, itemId: string): Profile {
  const it = p0.inventory.find(i => i.id === itemId);
  if (!it || p0.equipped[it.slot] === it.id) return p0;
  const p = structuredClone(p0);
  p.equipped[it.slot] = it.id;
  p.updatedAt = Date.now();
  return p;
}

export function unequip(p0: Profile, slot: ItemSlot): Profile {
  if (!p0.equipped[slot]) return p0;
  const p = structuredClone(p0);
  delete p.equipped[slot];
  p.updatedAt = Date.now();
  return p;
}

/** Bonusurile ACTIVE: doar obiectele echipate cu cerința de nivel îndeplinită. */
export function gearStats(p: Pick<Profile, 'inventory' | 'equipped' | 'level'>): GearStats {
  return gearWith(p.inventory, p.equipped, p.level);
}

export function itemActive(p: Pick<Profile, 'level'>, it: Item) { return it.levelReq <= p.level; }

/** Piesele de bază din fierărie (comune), cu preț în bronz. */
export function shopList() {
  return ITEM_BASES.filter(b => b.shop).map(b => ({ base: b.base, name: b.name, slot: b.slot, levelReq: b.levelReq, price: b.price, tag: b.tag ?? '', desc: describeStats(b.stats(1)) }));
}

/** Cumpără o piesă de bază (comun) cu bronz. */
export function buy(p0: Profile, baseId: string): OpResult & { item?: Item } {
  const b = baseById(baseId);
  if (!b || !b.shop) return fail(p0, 'Piesa nu se vinde la fierărie.');
  if (p0.bronze < b.price) return fail(p0, `Nu ai destul bronz (${p0.bronze} din ${b.price}).`);
  const p = structuredClone(p0);
  p.bronze -= b.price;
  p.shopSeq += 1;
  const it = makeItem(b.base, 'comun', `shop:${p.charId}:${p.shopSeq}`);
  p.inventory.push(it);
  p.updatedAt = Date.now();
  return { profile: p, applied: true, item: it };
}

/** Vinde o piesă din inventar. Piesele echipate sunt protejate (refuz). */
export function sell(p0: Profile, itemId: string): OpResult & { gained?: number } {
  const it = p0.inventory.find(i => i.id === itemId);
  if (!it) return fail(p0, 'Nu ai această piesă.');
  if (p0.equipped[it.slot] === it.id) return fail(p0, 'Piesa e echipată: scoate-o întâi, apoi o poți vinde.');
  const gained = sellPrice(it);
  const p = structuredClone(p0);
  p.inventory = p.inventory.filter(i => i.id !== itemId);
  p.bronze += gained;
  p.updatedAt = Date.now();
  return { profile: p, applied: true, gained };
}

export { buyPrice, sellPrice, compareItem };

// ───────────────────────────── magii și evoluții ─────────────────────────────

export function setSkills(p0: Profile, sk: Partial<Record<SkillSlot, SkillId>>): OpResult {
  const q = sk.q ?? p0.skills.q, e = sk.e ?? p0.skills.e;
  if (!isSkill(q) || !isSkill(e) || !p0.unlockedSkills.includes(q) || !p0.unlockedSkills.includes(e)) return fail(p0, 'Magie nedescoperită.');
  if (q === e) return fail(p0, 'Q și E nu pot avea aceeași magie.');
  if (q === p0.skills.q && e === p0.skills.e) return { profile: p0, applied: false };
  const p = structuredClone(p0);
  p.skills = { q, e };
  p.updatedAt = Date.now();
  return { profile: p, applied: true };
}

/** Alege evoluția activă a unei magii (doar dintre cele deblocate); null o oprește. */
export function setEvolution(p0: Profile, skill: SkillId, effect: EffectId | null): OpResult {
  if (!isSkill(skill)) return fail(p0, 'Magie necunoscută.');
  if (effect === null) {
    if (!p0.evolutions[skill]) return { profile: p0, applied: false };
  } else {
    if (!isEffectOf(skill, effect)) return fail(p0, 'Evoluția nu aparține acestei magii.');
    if (!(p0.evolutionsUnlocked[skill] ?? []).includes(effect)) return fail(p0, 'Evoluție încă nedeblocată (cere măiestrie).');
    if (p0.evolutions[skill] === effect) return { profile: p0, applied: false };
  }
  const p = structuredClone(p0);
  if (effect === null) delete p.evolutions[skill]; else p.evolutions[skill] = effect;
  p.updatedAt = Date.now();
  return { profile: p, applied: true };
}

/** Descoperirea unei magii în expediție (ex. Furtuna în Criptă): persistată imediat. */
export function unlockSkill(p0: Profile, skill: SkillId): OpResult {
  if (!isSkill(skill) || p0.unlockedSkills.includes(skill)) return { profile: p0, applied: false };
  const p = structuredClone(p0);
  p.unlockedSkills.push(skill);
  if (skill === 'nova') p.unlocks.nova = true;
  p.updatedAt = Date.now();
  return { profile: p, applied: true };
}

// ───────────────────────────── poarta: obiect urmărit, pornire ─────────────────────────────

/** Alege (sau șterge) obiectul urmărit. Schimbarea piesei resetează progresul; aceeași piesă îl păstrează. */
export function setPursuit(p0: Profile, dungeonId: string, base: string | null): OpResult {
  if (base === null) {
    if (!p0.pursuit) return { profile: p0, applied: false };
    const p = structuredClone(p0); p.pursuit = null; p.updatedAt = Date.now();
    return { profile: p, applied: true };
  }
  const info = DUNGEON_INFO[dungeonId];
  if (!info || !info.table.includes(base)) return fail(p0, 'Piesa nu poate pica în acest dungeon.');
  if (p0.pursuit && p0.pursuit.dungeonId === dungeonId && p0.pursuit.base === base) return { profile: p0, applied: false };
  const p = structuredClone(p0);
  p.pursuit = { dungeonId, base, pity: 0 };
  p.updatedAt = Date.now();
  return { profile: p, applied: true };
}

export interface StartCheck { ok: boolean; error?: string; dungeonId: string; difficulty: Difficulty; branch: boolean }

/** Poate personajul porni această expediție? (dungeon deblocat, dificultate deblocată; ramificația se folosește dacă e deblocată). */
export function canStart(p: Pick<Profile, 'unlocks'>, dungeonId: string, difficulty: string): StartCheck {
  const diff: Difficulty = difficulty === 'veteran' ? 'veteran' : 'normal';
  const out = { dungeonId, difficulty: diff, branch: !!p.unlocks.branch[dungeonId] };
  const info = DUNGEON_INFO[dungeonId];
  if (!info) return { ...out, ok: false, error: 'Dungeon necunoscut.' };
  if (info.requires && !p.unlocks[info.requires]) return { ...out, ok: false, error: `${info.name} nu e deblocată încă.` };
  if (diff === 'veteran' && !p.unlocks.veteran[dungeonId]) return { ...out, ok: false, error: `Veteran se deblochează după prima victorie în ${info.name}.` };
  return { ...out, ok: true };
}

export interface GateEntry {
  id: string;
  name: string;
  blurb: string;
  unlocked: boolean;
  lockedReason?: string;
  difficulties: { id: Difficulty; name: string; unlocked: boolean; modifier: string; reward: string; victories: number }[];
  branch: { unlocked: boolean; text: string };
  /** Piesele care pot pica (obiectul urmărit se alege dintre ele). */
  loot: { base: string; name: string; slot: ItemSlot; desc: string }[];
  pursuit: Reward['pursuit'] | null;
}

/** Tot ce afișează fereastra porții: dungeonuri, dificultăți (cu modificarea și recompensa), ramificație, tabel de pradă, urmărit. */
export function gateInfo(p: Profile): GateEntry[] {
  return Object.values(DUNGEON_INFO).map(d => {
    const ok = canStart(p, d.id, 'normal');
    const pu = p.pursuit && p.pursuit.dungeonId === d.id ? p.pursuit : null;
    return {
      id: d.id, name: d.name, blurb: d.blurb, unlocked: ok.ok, lockedReason: ok.ok ? undefined : ok.error,
      difficulties: DIFFICULTIES.map(df => ({
        id: df, name: DIFFICULTY_INFO[df].name, unlocked: canStart(p, d.id, df).ok,
        modifier: DIFFICULTY_INFO[df].modifier, reward: DIFFICULTY_INFO[df].reward, victories: p.dungeonVictories[d.id]?.[df] ?? 0,
      })),
      branch: { unlocked: !!p.unlocks.branch[d.id], text: p.unlocks.branch[d.id] ? 'Ramificația opțională (elită sau provocare) e deschisă în această expediție.' : 'Se deschide după prima victorie contra Turnătorului.' },
      loot: d.table.map(b => { const base = baseById(b)!; return { base: b, name: base.name, slot: base.slot, desc: describeStats(base.stats(1)) }; }),
      pursuit: pu ? { dungeonId: d.id, base: pu.base, name: baseById(pu.base)?.name ?? pu.base, pity: pu.pity, needed: PITY_N, hit: false, guaranteed: false } : null,
    };
  });
}

// ───────────────────────────── loadout ─────────────────────────────

/** Ce aduce personajul în partidă (decis de server la intrare și la fiecare schimbare, live). */
export function loadoutOf(p: Profile): PlayerLoadout {
  const evolutions: Partial<Record<SkillId, EffectId>> = {};
  for (const [k, v] of Object.entries(p.evolutions)) if (isSkill(k) && v && (p.evolutionsUnlocked[k] ?? []).includes(v)) evolutions[k] = v;
  return {
    permanentRunes: [...p.permanentRunes], gear: gearStats(p), level: p.level,
    skills: { ...p.skills }, unlockedSkills: [...p.unlockedSkills], evolutions,
  };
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
  /** Pentru fiecare rună posibilă: combinația cu evoluția activă din atelier („Fulger în lanț permanent + Suprasarcină din atelier”). */
  runeCombos: { rune: RuneId; text: string }[];
}

const RUNE_SKILL: Record<RuneId, SkillId> = { chain_bolt: 'bolt', explosive_seal: 'seal', overcharge: 'bolt', living_hearth: 'seal', frozen_core: 'nova', polar_wave: 'nova', storm_eye: 'storm', storm_front: 'storm' };

function comboText(p: Profile, rune: RuneId): string {
  const sk = RUNE_SKILL[rune];
  const evo = p.evolutions[sk];
  const base = `${RUNE_NAMES[rune]} permanent`;
  if (!evo) return `${base} — ${SKILL_LABEL[sk]} nu are încă o evoluție activă din atelier; le poți combina după ce o alegi.`;
  if (evo === rune) return `${base} — aceeași evoluție e deja activă din atelier: se aplică o singură dată, deci poți alege în atelier cealaltă evoluție a ${SKILL_LABEL[sk]}.`;
  return `${base} + ${RUNE_NAMES[evo]} din atelier — ambele efecte se aplică împreună pe ${SKILL_LABEL[sk]}.`;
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
  const mastery = SKILLS.filter(s => (p.mastery[s] ?? 0) > 0).map(s => `${SKILL_LABEL[s]} ${Math.round(p.mastery[s]!)}`);
  const preview = [
    `Revii la nivelul 1, cu XP-ul resetat (acum: nivel ${p.level}, ${p.xp} XP).`,
    `Primești +1 reborn (vei avea ${p.rebirths + 1}).`,
    `Îți păstrezi magiile descoperite (${p.unlockedSkills.map(s => SKILL_LABEL[s]).join(', ')}) și evoluțiile deblocate.`,
    mastery.length ? `Îți păstrezi măiestria: ${mastery.join(', ')}.` : 'Îți păstrezi măiestria (acum încă 0).',
    'Îți păstrezi tot echipamentul, inventarul și bronzul; cerințele de nivel se aplică din nou tuturor pieselor.',
    inactiveAfter.length
      ? `Bonusurile se reactivează când atingi iar nivelul cerut: ${inactiveAfter.map(i => `${i.name} (nivel ${i.levelReq})`).join(', ')}.`
      : 'Toate obiectele echipate rămân active (cer nivelul 1).',
    p.rebirths === 0
      ? 'Alegi o rună magică PERMANENTĂ: Fulger în lanț sau Jar exploziv — activă din prima cameră, în toate expedițiile.'
      : `Deblochezi permanent și cealaltă rună: ${runeChoices.map(r => RUNE_NAMES[r]).join(', ') || '—'}. Altarul îți va oferi apoi o binecuvântare temporară.`,
    ...runeChoices.map(r => `Combinație: ${comboText(p, r)}`),
    'Pentru următoarea ascensiune trebuie să-l învingi din nou pe Turnător.',
  ];
  return { ok: reasons.length === 0, reasons, runeChoices, preview, runeCombos: runeChoices.map(r => ({ rune: r, text: comboText(p, r) })) };
}

export interface RebornResult { profile: Profile; applied: boolean; error?: string }

/**
 * Reborn voluntar, cu confirmare. `requestId` e generat de client o dată per confirmare:
 * dacă cererea ajunge de două ori (dublu clic, reconectare), a doua nu mai face nimic.
 * Păstrează magiile descoperite, măiestria, evoluțiile, echipamentul, bronzul, deblocările; resetează nivelul și XP-ul.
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

export { SLOT_NAMES };
export type { Difficulty };
