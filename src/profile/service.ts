// Contractul dintre interfață (Iris) și persistență/rețea (Nexus) pentru profil, refugiu și seriile de expediții (Atlas).
// Implementările: serverul Node (autoritar, salvează pe disc), pagina publicată (db per utilizator al claude.ai),
// local (localStorage, solo fără server). Toate operațiile sunt idempotente și validate cu regulile din progression.ts.
import type { BotPrefs, RuneId } from '../sim/types';
import type { ItemSlot, Profile, RebornCheck, Reward } from './progression';

export interface RewardNotice {
  reward: Reward;
  /** false = recompensa era deja aplicată (reconectare / reîncărcare) — nu se mai sărbătorește. */
  applied: boolean;
  levelsGained: number;
}

export interface ProfileService {
  /** Unde se salvează, pentru UI: „server”, „contul claude.ai”, „acest browser”. */
  readonly storageLabel: string;
  /** Profilul curent (null până la prima încărcare). */
  readonly profile: Profile | null;
  load(charId: string, name: string): Promise<Profile>;
  onChange(cb: (p: Profile) => void): () => void;
  /** Ultima recompensă primită după boss (loot personal + XP). */
  onReward(cb: (n: RewardNotice) => void): () => void;

  equip(itemId: string): Promise<Profile>;
  unequip(slot: ItemSlot): Promise<Profile>;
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
