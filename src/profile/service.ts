// Contractul dintre interfață (Iris B) și persistență/rețea (Nexus) pentru profil, piață, fierărie, atelier, poartă și altar.
// Implementările: serverul Node (autoritar, salvează pe disc), pagina publicată (db per utilizator al claude.ai),
// local (localStorage, solo fără server). Toate operațiile sunt idempotente și validate cu aceleași funcții
// (src/profile/ops.ts + progression.ts) indiferent de backend.
//
// ───────────────────────────── GHID PENTRU UI ─────────────────────────────
// Citire: `svc.profile` (Profile v2) + `svc.onChange(cb)`. Nu muta niciodată profilul direct; apelează operațiile de mai jos.
// Toate operațiile noi întorc `Promise<OpOutcome>`: NU aruncă la refuz (sell pe piesă echipată, bronz insuficient, …);
// verifică `outcome.applied` și afișează `outcome.error` (text în română, gata de afișat). `equip`/`unequip` (vechi) întorc profilul.
//
//  Fereastra personajului      equip(itemId) / unequip(slot) / setSkills({q,e}) / setEvolution(skill, effect|null)
//                              compareItem(profile, item) din progression.ts → câștiguri / pierderi cu valori reale
//                              (funcționează și în timpul expediției: echipamentul se aplică LIVE jucătorului din partidă)
//  Fierăria (npc 'smith')      shopList() din progression.ts (piese de bază + preț în bronz) · buy(baseId) · sell(itemId)
//                              (piesa echipată e protejată → error) · profile.bronze = moneda unică
//  Atelierul (npc 'runes')     profile.unlockedSkills, profile.mastery[skill], masteryInfo(profile, skill) (prag următor),
//                              profile.evolutionsUnlocked[skill], profile.evolutions[skill] (activă) · setSkills · setEvolution
//                              Evoluțiile se deblochează AUTOMAT (60 măiestrie → prima din carte, 160 → a doua); poți alege
//                              care e activă dintre cele deblocate. Alegerile magice (provocare) → claimChoice.
//  Poarta (npc 'gate')         gateInfo(profile) din progression.ts: dungeonuri, dificultăți (Veteran: modificare + recompensă),
//                              ramificație, tabel de pradă · setPursuit(dungeonId, base|null) (obiectul urmărit + pity)
//                              · startExpedition(dungeonId, difficulty, seriesN?) → pornește expediția (act către server)
//  Altarul (npc 'reborn')      rebornCheck() (preview + runeCombos) · reborn(rune, requestId)
//  Alegeri de recompensă       profile.choices (pendingChoices(profile)) · claimChoice(rewardId, optionId) — idempotent
//  Ecranul final               onReward(cb): RewardNotice.reward are xp, bronze, items, choices, mastery, unlocks, pursuit,
//                              indicators („Ai aprins sulița de 7 ori”), run {dungeonId, difficulty, time, kills, victory}
//  Interacțiuni din piață      evenimentul `interact` (pid local) → scena apelează handlerele din `window.__game.onInteract(cb)`
//                              și emite `window` CustomEvent('cdf:interact', {detail:{npc}}); npc ∈ smith | runes | gate | reborn.

import type { BotPrefs, EffectId, RuneId, SkillId, SkillSlot } from '../sim/types';
import type { Difficulty } from './content';
import type { Item, ItemSlot, Profile, RebornCheck, Reward } from './progression';

export interface RewardNotice {
  reward: Reward;
  /** false = recompensa era deja aplicată (reconectare / reîncărcare) — nu se mai sărbătorește. */
  applied: boolean;
  levelsGained: number;
  /** Evoluții deblocate de această recompensă (măiestrie): de sărbătorit în atelier / pe ecranul final. */
  newEvolutions?: EffectId[];
}

/** Rezultatul unei operații de profil. `applied=false` + `error` = refuz (text în română); fără `error` = nimic de făcut (deja aplicată). */
export interface OpOutcome {
  profile: Profile;
  applied: boolean;
  error?: string;
  /** buy: piesa cumpărată. */
  item?: Item;
}

export interface ExpeditionRequest { ok: boolean; error?: string }

export interface ProfileService {
  /** Unde se salvează, pentru UI: „server”, „contul claude.ai”, „acest browser”. */
  readonly storageLabel: string;
  /** Profilul curent (null până la prima încărcare). */
  readonly profile: Profile | null;
  load(charId: string, name: string): Promise<Profile>;
  onChange(cb: (p: Profile) => void): () => void;
  /** Ultima recompensă primită după boss (loot personal + XP + bronz + măiestrie + indicatori). */
  onReward(cb: (n: RewardNotice) => void): () => void;

  // ── echipament ──
  equip(itemId: string): Promise<Profile>;
  unequip(slot: ItemSlot): Promise<Profile>;
  /** Fierăria: cumpără o piesă de bază (comun) cu bronz. */
  buy(baseId: string): Promise<OpOutcome>;
  /** Fierăria: vinde o piesă din inventar. Piesele echipate sunt refuzate. */
  sell(itemId: string): Promise<OpOutcome>;

  // ── magii ──
  /** Magiile de pe Q și E (doar descoperite; q ≠ e). Se aplică live în partidă. */
  setSkills(skills: Partial<Record<SkillSlot, SkillId>>): Promise<OpOutcome>;
  /** Evoluția activă a unei magii (doar dintre cele deblocate); null o oprește. */
  setEvolution(skill: SkillId, effect: EffectId | null): Promise<OpOutcome>;
  /** Alege 1 din N dintr-o recompensă (piesă / măiestrie / evoluție). Idempotent: repetarea aceleiași alegeri nu face nimic. */
  claimChoice(rewardId: string, optionId: string): Promise<OpOutcome>;

  // ── poarta ──
  /** Obiectul urmărit (piesă țintă din tabelul dungeonului); null îl șterge. Pity: garantat după 3 victorii fără el. */
  setPursuit(dungeonId: string, base: string | null): Promise<OpOutcome>;
  /** Pornește o expediție (din piață sau de pe ecranul de pradă). Validată local și apoi de server. seriesN > 1 = serie Auto. */
  startExpedition(dungeonId: string, difficulty: Difficulty, seriesN?: number): Promise<ExpeditionRequest>;

  setPrefs(prefs: Partial<BotPrefs>): Promise<Profile>;
  setName(name: string): Promise<Profile>;
  /** Modul de test cu XP accelerat. */
  setFastXp(on: boolean): Promise<Profile>;
  rebornCheck(): RebornCheck | null;
  /** `requestId` se generează o dată per confirmare; repetarea lui nu dublează rebornul. */
  reborn(rune: RuneId | null, requestId: string): Promise<{ profile: Profile; applied: boolean; error?: string }>;
}

/** Seria de expediții consecutive (starea partidei, decisă de server, vizibilă ambilor jucători). */
export interface SeriesState {
  /** Câte expediții are seria (1 = fără serie). */
  total: number;
  /** Expediția curentă, de la 1. */
  index: number;
  /** pid → a acceptat seria (în duo trebuie amândoi). */
  accepted: Record<string, boolean>;
  /** Seria rulează (toți au acceptat). */
  active: boolean;
  /** Cineva a cerut „Oprește după această expediție”. */
  stopAfterCurrent: boolean;
  stoppedBy?: string;
  /** De ce s-a încheiat: 'completed' | 'stopped' | 'defeat' | undefined (în curs). */
  ended?: 'completed' | 'stopped' | 'defeat';
  /** Secunde până la pornirea expediției următoare (pauza de pradă), sau 0. */
  nextIn: number;
}
