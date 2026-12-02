// Conținutul progresului (Nexus): dungeonurile cunoscute de profil (tabele de pradă, deblocări), dificultăți,
// praguri de măiestrie, etichetele indicatorilor de build pentru ecranul final.
import type { SkillId } from '../sim/types';

export type Difficulty = 'normal' | 'veteran';
export const DIFFICULTIES: Difficulty[] = ['normal', 'veteran'];

/** Măiestria necesară pentru evoluțiile unei magii: prima la 60, a doua la 160 (deblocare automată, în ordinea din carte). */
export const MASTERY_THRESHOLDS = [60, 160] as const;
/** Câte victorii fără piesa urmărită garantează piesa (pity). */
export const PITY_N = 3;
/** Măiestria bonus a recompensei „challenge” (alegere magică). */
export const CHALLENGE_MASTERY = 50;

export interface DungeonInfo {
  id: string;
  name: string;
  /** Ce trebuie deblocat în profil ca să intri (null = mereu). */
  requires: 'crypt' | null;
  /** Piesele care pot pica aici (și dintre care se alege obiectul urmărit). */
  table: string[];
  /** Piesa garantată la prima victorie în acest dungeon (opțional). */
  firstWinBase?: string;
  blurb: string;
}

export const DUNGEON_INFO: Record<string, DungeonInfo> = {
  foundry: {
    id: 'foundry', name: 'Turnătoria Clopotului', requires: null,
    table: ['boar_spear', 'javelin', 'hook_spear', 'spark_spear', 'iron_helm', 'scale_coat', 'runner_boots', 'hot_ring', 'chain_ring', 'soot_talisman', 'spark_talisman', 'quick_talisman'],
    blurb: 'Patru camere și Turnătorul. Aici găsești armele și armurile de bază.',
  },
  crypt: {
    id: 'crypt', name: 'Cripta Ecourilor', requires: 'crypt',
    table: ['echo_boots', 'echo_cap', 'rod_spear'],
    firstWinBase: 'rod_spear',
    blurb: 'Piese complementare: cizme, coif și o suliță electrică. Aici descoperi Furtuna celor Trei Fulgere.',
  },
};
export const DUNGEON_IDS = Object.keys(DUNGEON_INFO);

export interface DifficultyInfo {
  id: Difficulty;
  name: string;
  /** Modificarea față de normal (afișată la poartă). */
  modifier: string;
  /** Recompensa suplimentară (afișată la poartă). */
  reward: string;
}
export const DIFFICULTY_INFO: Record<Difficulty, DifficultyInfo> = {
  normal: { id: 'normal', name: 'Normal', modifier: 'Fără modificări.', reward: 'Pradă obișnuită.' },
  veteran: {
    id: 'veteran', name: 'Veteran',
    modifier: 'Inamici mai rezistenți și mai agresivi.',
    reward: 'Bronz ×1,5 și piesa din pradă este cel puțin rară.',
  },
};

/** Etichetele indicatorilor de build (cheile p.build din simulare) → propoziția de pe ecranul final. `{n}` = contorul. */
export const BUILD_LABELS: Record<string, string> = {
  ember_return: 'Ai aprins sulița de {n} ori',
  spear_ignited: 'Ai aprins sulița de {n} ori',
  storm_center: 'Ai activat centrul furtunii de {n} ori',
  storm_cast: 'Ai chemat Furtuna de {n} ori',
  charged_return: 'Ai pregătit un Fulger încărcat de {n} ori',
  binding_pull: 'Ai declanșat legătura sigiliului de {n} ori',
  bolt_chain: 'Fulgerul a sărit între inamici de {n} ori',
  seal_explode: 'Ai detonat Sigiliul de {n} ori',
  nova_freeze: 'Ai înghețat grupuri cu Nova de {n} ori',
  hook_pull: 'Ai tras inamici cu Cârligul de {n} ori',
};

export const SKILL_LABEL: Record<SkillId, string> = { bolt: 'Fulger', seal: 'Sigiliu de jar', nova: 'Nova de gheață', storm: 'Furtuna celor Trei Fulgere' };

/** Cifrele din p.build → propoziții (cele cunoscute; cheile necunoscute apar ca „cheie: n”). */
export function buildIndicators(build: Record<string, number> | undefined, max = 6): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(build ?? {})) {
    if (!(v > 0)) continue;
    out.push((BUILD_LABELS[k] ?? `${k.replace(/_/g, ' ')}: {n}`).replace('{n}', String(Math.round(v))));
    if (out.length >= max) break;
  }
  return out;
}
