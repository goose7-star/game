// Interfețe comune ale simulării (deținut de Atlas).
// Regula de bază: nimic din src/sim nu importă Phaser sau DOM. Randarea citește această stare
// și consumă world.events; simularea nu știe cum arată nimic.

export interface Vec { x: number; y: number }

/** Input-ul unui cadru, deja tradus în coordonate de lume. Acțiunile *Pressed sunt pe front (consumate de step). */
export interface InputState {
  /** Direcția de deplasare în coordonate de LUME (normalizată sau zero), deja convertită din WASD raportat la ecran. */
  move: Vec;
  /** Punctul de pe podea indicat de cursor, în coordonate de lume. */
  aim: Vec;
  meleePressed: boolean;
  /** Clic dreapta: aruncă sulița dacă e în mână, altfel o recheamă. */
  spearPressed: boolean;
  dashPressed: boolean;
  /** Q — prima magie (Fulger). */
  skill1Pressed?: boolean;
  /** E — a doua magie (Sigiliu de jar). */
  skill2Pressed?: boolean;
  /** Input-ul vine de la un jucător uman (nu de la automatizare) — folosit pentru preluarea controlului. */
  manual?: boolean;
}

export type ModId = 'none' | 'split_hook' | 'ember_chain';

/** Runele magice: „Fulger în lanț” (sare la un inamic apropiat) și „Jar exploziv” (sigiliul explodează la expirare). */
export type RuneId = 'chain_bolt' | 'explosive_seal';

/** Bonusurile active ale echipamentului (calculate de profil din obiectele echipate cu cerința de nivel îndeplinită). */
export interface GearStats {
  /** Multiplicator al duratei Sigiliului de jar (1 = normal). */
  sealDurationMul: number;
  /** Multiplicator al timpului de reîncărcare al Fulgerului (1 = normal; 0.7 = cu 30% mai scurt). */
  boltCdMul: number;
  /** Multiplicator al daunelor suliței. */
  spearDamageMul: number;
  /** Viață maximă în plus. */
  maxHpBonus: number;
}

export const NO_GEAR: GearStats = { sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0 };

/** Ce aduce un jucător în partidă din profilul persistent (decis de server la intrare). */
export interface PlayerLoadout {
  /** Runele permanente (deblocate prin reborn) — active din prima cameră. */
  permanentRunes: RuneId[];
  gear: GearStats;
  level: number;
}

export type ControlMode = 'manual' | 'auto_combat' | 'auto_dungeon';

/** Preferințele automatizării, configurate în refugiu și salvate în profil. */
export interface BotPrefs {
  /** Prioritatea țintelor. */
  target: 'nearest' | 'weakest' | 'ranged';
  /** Magia preferată (cea folosită prima / mai des). */
  spell: 'bolt' | 'seal' | 'both';
  /** Runa aleasă automat la altar. */
  rune: RuneId;
  /** Modificarea suliței aleasă automat la relicvă. */
  mod: 'split_hook' | 'ember_chain';
}

export const DEFAULT_BOT_PREFS: BotPrefs = { target: 'nearest', spell: 'both', rune: 'chain_bolt', mod: 'split_hook' };

export type Phase =
  | 'tutorial' | 'wave1' | 'wave2' | 'reward' | 'wave3' | 'bossIntro' | 'boss' | 'victory' | 'defeat'
  /** Expediția în curs (camerele 1–3); camera Clopotului folosește 'bossIntro' / 'boss'. Starea camerei e în w.director.dungeon. */
  | 'expedition';

export interface Hero {
  pos: Vec;
  vel: Vec;
  /** Direcția de privire (spre cursor). */
  facing: Vec;
  aim: Vec;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** Timp rămas din eschiva activă (s). */
  dashT: number;
  dashCd: number;
  dashDir: Vec;
  /** Invulnerabilitate rămasă (s) — din eschivă sau după o lovitură primită. */
  invuln: number;
  meleeCd: number;
  /** Timp rămas din animația loviturii scurte (s) — pentru randare. */
  meleeSwing: number;
  meleeDir: Vec;
  hurtFlash: number;
  /** Încetinire temporară (de ex. când trage un inamic agățat). 1 = normal. */
  speedMul: number;
  /** Pasul curent din combo-ul loviturii scurte (0, 1, 2 = lovitura finală) — pentru randare (Riven). */
  combo?: number;
  /** Fereastra rămasă în care următoarea lovitură continuă combo-ul (s). */
  comboT?: number;
  /** Buffer de input: lovitură / eschivă apăsate puțin înainte de finalul cooldown-ului (s rămase). */
  meleeBuf?: number;
  dashBuf?: number;
  /** Reîncărcarea Fulgerului (Q) / Sigiliului (E), în secunde rămase; *Max = valoarea de la ultima folosire (pentru HUD). */
  boltCd?: number;
  sealCd?: number;
  boltCdMax?: number;
  sealCdMax?: number;
}

export type SpearState = 'held' | 'flying' | 'embedded' | 'returning';
export type SpearSurface = 'floor' | 'wall' | 'bell';

export interface Spear {
  state: SpearState;
  pos: Vec;
  /** Poziția din cadrul anterior — segmentul prev→pos e traseul real parcurs în cadru. */
  prev: Vec;
  /** Direcția de mișcare curentă (normalizată). */
  dir: Vec;
  /** Distanța rămasă până la înfigere (zbor). */
  remaining: number;
  surface: SpearSurface;
  /** Inamicii loviți în faza curentă (zbor sau retur) — fiecare o singură dată pe fază. */
  hitIds: number[];
  /** Inamicul agățat de „Cârlig despicat” (id) sau null. */
  hookedId: number | null;
  /** Distanță acumulată pentru plasarea jarului pe traseu. */
  trailAcc: number;
  /** Timp de la ultima schimbare de stare (s) — pentru animații. */
  stateT: number;
  /** Lungimea traseului de retur parcurs (pentru statistici/efecte). */
  returnDist: number;
  /** „Cârlig despicat” a agățat deja un inamic în returul curent (un singur cârlig pe retur). */
  hookUsed?: boolean;
}

export type EnemyKind = 'dummy' | 'grunt' | 'riveter' | 'boss';

export type Telegraph =
  /** Linie de tragere (Nituitor). locked = direcția nu mai urmărește eroul. */
  | { kind: 'line'; from: Vec; dir: Vec; length: number; width: number; progress: number; locked: boolean }
  /** Dreptunghi frontal (lovitura grea a Turnătorului). */
  | { kind: 'rect'; origin: Vec; dir: Vec; length: number; width: number; progress: number }
  /** Cerc de impact (de ex. lovitura unui Zgură). */
  | { kind: 'circle'; center: Vec; radius: number; progress: number }
  /** Inel care va porni din clopot (lovirea clopotului). */
  | { kind: 'ring'; center: Vec; radius: number; progress: number };

export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: Vec;
  vel: Vec;
  facing: Vec;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** Poate fi tras de „Cârlig despicat”. */
  light: boolean;
  /** Mașina de stări AI — valori libere, definite de Nyx. */
  state: string;
  stateT: number;
  telegraph: Telegraph | null;
  /** Fereastră de contraatac: primește daune mărite și randarea o arată. */
  vulnerable: boolean;
  stun: number;
  hitFlash: number;
  /** Împingere aplicată de lovituri, amortizată în timp. */
  knock: Vec;
  /** Agățat de suliță (poziția e controlată de suliță). */
  hooked: boolean;
  /** Cooldown pentru daunele de jar. */
  emberCd: number;
  /** Ținta nu primește daune decât de la sulița care se întoarce (manechinele din tutorial). */
  returnOnly: boolean;
  /** Date suplimentare libere pentru AI. */
  ai: Record<string, number>;
}

export interface Projectile {
  id: number;
  pos: Vec;
  vel: Vec;
  radius: number;
  damage: number;
  life: number;
}

export type Hazard =
  /** Dâră de jar lăsată de „Jar pe lanț”. Rănește inamicii. */
  | { kind: 'ember'; pos: Vec; radius: number; life: number; maxLife: number; owner?: string }
  /** Unda circulară a clopotului. Rănește eroul când banda trece peste el. */
  /** Sigiliu de jar (E): zonă de foc la sol. Rănește orice inamic; `owner` e jucătorul care l-a pus. */
  | { kind: 'seal'; pos: Vec; radius: number; life: number; maxLife: number; owner: string; explosive: boolean; dmgMul: number; tickCd: number; ext: number }
  | { kind: 'wave'; center: Vec; r: number; thickness: number; speed: number; maxR: number; damage: number; hitHero: boolean; hitPids?: string[] }
  /**
   * Jet de foc al cuptoarelor (Nyx): dreptunghi from `origin` pe `dir`. Ciclu: idle → warn (telegraph, `t`/`warn` = progres)
   * → fire (rănește eroii din dreptunghi) → idle. `r`/`maxR` există doar pentru filtrul din mods.ts (nu se folosesc).
   */
  | { kind: 'firejet'; origin: Vec; dir: Vec; length: number; width: number; state: 'idle' | 'warn' | 'fire'; t: number; warn: number; fire: number; damage: number; r: number; maxR: number }
  /** Ciob care cade din clopotul crăpat (Nyx): cerc semnalizat (warn, progres t/warn), apoi impact (rănește), apoi ruină scurtă. */
  | { kind: 'shard'; pos: Vec; radius: number; state: 'warn' | 'impact'; t: number; warn: number; damage: number; r: number; maxR: number };

export type PickupKind = 'heal' | 'relic';
export interface Pickup { id: number; kind: PickupKind; pos: Vec; t: number }

export type DamageSource = 'melee' | 'throw' | 'return' | 'ember' | 'enemy' | 'wave' | 'slam' | 'rivet' | 'bolt' | 'seal' | 'fire' | 'shard';

export type GameEvent = ({ pid?: string }) & (
  | { type: 'hit'; pos: Vec; amount: number; source: DamageSource; enemyId: number; heavy: boolean; killed: boolean }
  | { type: 'immune'; pos: Vec; enemyId: number }
  | { type: 'heroHurt'; pos: Vec; amount: number; source: DamageSource }
  | { type: 'kill'; pos: Vec; kind: EnemyKind; enemyId: number }
  | { type: 'melee'; pos: Vec; dir: Vec; withSpear: boolean; combo?: number; finisher?: boolean }
  | { type: 'dash'; pos: Vec; dir: Vec }
  | { type: 'spearThrow'; pos: Vec; dir: Vec }
  | { type: 'spearEmbed'; pos: Vec; surface: SpearSurface }
  | { type: 'spearRecall'; pos: Vec }
  | { type: 'spearCatch'; pos: Vec }
  | { type: 'hook'; pos: Vec; enemyId: number }
  | { type: 'hookRelease'; pos: Vec; enemyId: number }
  /** „Cârlig despicat” pe o țintă grea (boss): nu o poate trage, o sfâșie (daune bonus pe retur). */
  | { type: 'hookTear'; pos: Vec; enemyId: number; amount: number }
  | { type: 'emberDrop'; pos: Vec }
  | { type: 'telegraph'; pos: Vec; kind: Telegraph['kind']; enemyId: number }
  | { type: 'rivetFire'; pos: Vec; dir: Vec }
  | { type: 'bossSlam'; pos: Vec; dir: Vec }
  | { type: 'bellToll'; pos: Vec; strong: boolean }
  | { type: 'spawn'; pos: Vec; kind: EnemyKind; enemyId: number }
  | { type: 'pickup'; pos: Vec; kind: PickupKind }
  | { type: 'drop'; pos: Vec; kind: PickupKind }
  | { type: 'phase'; phase: Phase }
  | { type: 'modChosen'; mod: ModId }
  | { type: 'message'; text: string; duration: number }
  /** Fulger (Q). chain=true: salt către un alt inamic (rună „Fulger în lanț”). */
  | { type: 'bolt'; from: Vec; to: Vec; chain: boolean }
  | { type: 'sealPlace'; pos: Vec; radius: number; duration: number; explosive: boolean }
  | { type: 'sealExpire'; pos: Vec }
  | { type: 'sealExplode'; pos: Vec; radius: number }
  /** Inamic tras de Cârlig printr-un sigiliu: se aprinde (daune bonus + ardere). */
  | { type: 'ignite'; pos: Vec; enemyId: number }
  | { type: 'playerJoined'; pos: Vec }
  | { type: 'modeChanged'; mode: ControlMode; takeover: boolean }
  // ── Expediție (Nyx) ──
  /** Obiectivul camerei îndeplinit: poarta se deschide. */
  | { type: 'gateOpen'; roomId: string; pos: Vec }
  /** Echipa a intrat într-o cameră nouă. */
  | { type: 'roomEnter'; roomId: string; name: string; index: number }
  /** Clopotul a crăpat (Turnătorul la 50% viață): geometria camerei s-a schimbat. */
  | { type: 'bellCrack'; pos: Vec }
  /** Un erou căzut a fost ridicat de coleg (pid = cel ridicat, by = cel care l-a ridicat). */
  | { type: 'revive'; pos: Vec; by: string }
  /** Un jet de foc s-a aprins (pentru sunet). */
  | { type: 'fireJet'; pos: Vec; dir: Vec }
  /** Un ciob a lovit podeaua. */
  | { type: 'shardImpact'; pos: Vec; radius: number }
  /** Jucătorul (pid) și-a ales o rună la altar. */
  | { type: 'runeChosen'; rune: RuneId });

export interface RunStats {
  time: number;
  kills: number;
  returnHits: number;
  damageTaken: number;
}
