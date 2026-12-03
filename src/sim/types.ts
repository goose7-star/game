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

/** Cele patru magii din Cartea de skilluri. Q și E pot ține oricare două (inclusiv bolt + storm). */
export type SkillId = 'bolt' | 'seal' | 'nova' | 'storm';
export type SkillSlot = 'q' | 'e';

/**
 * Efectele magice (evoluții). O SINGURĂ definiție per efect, indiferent de sursă:
 * evoluția aleasă în atelier, runa temporară de la altar sau runa permanentă păstrată prin reborn.
 * Același efect din două surse se aplică o singură dată (vezi hasEffect în world.ts).
 */
export type EffectId =
  | 'chain_bolt' | 'overcharge'          // Fulger: în lanț / Suprasarcină
  | 'explosive_seal' | 'living_hearth'   // Sigiliu: Jar exploziv / Vatră vie
  | 'frozen_core' | 'polar_wave'         // Nova: Miez înghețat / Undă polară
  | 'storm_eye' | 'storm_front';         // Furtuna: Ochiul furtunii / Front de furtună
/** Compatibilitate: runele vechi sunt efecte. */
export type RuneId = EffectId;

/** Evoluțiile fiecărei magii (în ordinea din carte). */
export const SKILL_EFFECTS: Record<SkillId, [EffectId, EffectId]> = {
  bolt: ['chain_bolt', 'overcharge'],
  seal: ['explosive_seal', 'living_hearth'],
  nova: ['frozen_core', 'polar_wave'],
  storm: ['storm_eye', 'storm_front'],
};

/** Efecte de echipament care leagă arma de magie (o singură definiție, implementată în sim de Riven). */
export type GearEffectId =
  /** Inelul de jar: sulița rechemată prin Sigiliul activ se aprinde și arde țintele de pe restul returului. */
  | 'ember_return'
  /** Inelul de conductor: un retur care lovește 2 inamici diferiți pregătește un salt suplimentar pentru următorul Fulger. */
  | 'charged_return'
  /** Talismanul legăturii: primul inamic ușor tras într-un Sigiliu activ declanșează un puls de încetinire. */
  | 'binding_pull'
  /** Vârf de paratrăsnet (armă): sulița înfiptă contează ca conductor pe o rază mai mare în Furtună. */
  | 'lightning_tip';

/** Bonusurile active ale echipamentului (calculate de profil din obiectele echipate cu cerința de nivel îndeplinită). */
export interface GearStats {
  /** Multiplicator al duratei Sigiliului de jar (1 = normal). */
  sealDurationMul: number;
  /** Multiplicator al timpului de reîncărcare al Fulgerului (1 = normal; 0.7 = cu 30% mai scurt). */
  boltCdMul: number;
  /** Multiplicator al daunelor suliței (aruncare + retur). */
  spearDamageMul: number;
  /** Viață maximă în plus. */
  maxHpBonus: number;
  /** Multiplicator al loviturii scurte. */
  meleeDamageMul: number;
  /** Multiplicator suplimentar doar pentru retur. */
  returnDamageMul: number;
  /** Multiplicator al daunelor magice (toate magiile). */
  spellDamageMul: number;
  /** Multiplicator al reîncărcării tuturor magiilor. */
  spellCdMul: number;
  /** Reducerea daunelor primite (0..0.6). */
  armor: number;
  /** Reducerea duratei efectelor de control asupra eroului (0..0.8). */
  ccResist: number;
  /** Multiplicator al vitezei de deplasare. */
  moveSpeedMul: number;
  /** Multiplicator al reîncărcării eschivei. */
  dashCdMul: number;
  /** Efectele speciale ale pieselor echipate. */
  effects: GearEffectId[];
}

export const NO_GEAR: GearStats = {
  sealDurationMul: 1, boltCdMul: 1, spearDamageMul: 1, maxHpBonus: 0,
  meleeDamageMul: 1, returnDamageMul: 1, spellDamageMul: 1, spellCdMul: 1,
  armor: 0, ccResist: 0, moveSpeedMul: 1, dashCdMul: 1, effects: [],
};

/** Ce aduce un jucător în partidă din profilul persistent (decis de server la intrare). */
export interface PlayerLoadout {
  /** Runele permanente (deblocate prin reborn) — active din prima cameră. */
  permanentRunes: RuneId[];
  gear: GearStats;
  level: number;
  /** Magiile de pe Q și E (implicit Fulger / Sigiliu). */
  skills?: Record<SkillSlot, SkillId>;
  /** Magiile descoperite. */
  unlockedSkills?: SkillId[];
  /** Evoluția activă aleasă în atelier pentru fiecare magie (doar cele deblocate prin măiestrie). */
  evolutions?: Partial<Record<SkillId, EffectId>>;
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
  /** Nova: rezervată pentru când eroul e înconjurat. */
  novaReserve?: boolean;
  /** Furtuna: „Prioritizează grupurile” sau „Păstrează pentru elite”. */
  storm?: 'groups' | 'elites';
  /** Ramificația aleasă automat (implicit „elite”). */
  branch?: 'elite' | 'challenge';
}

export const DEFAULT_BOT_PREFS: BotPrefs = { target: 'nearest', spell: 'both', rune: 'chain_bolt', mod: 'split_hook', novaReserve: true, storm: 'groups' };

export type Phase =
  | 'tutorial' | 'wave1' | 'wave2' | 'reward' | 'wave3' | 'bossIntro' | 'boss' | 'victory' | 'defeat'
  /** Expediția în curs (camerele 1–3); camera Clopotului folosește 'bossIntro' / 'boss'. Starea camerei e în w.director.dungeon. */
  | 'expedition'
  /** Piața refugiului (locație jucabilă, fără luptă reală). */
  | 'hub';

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
  /** Reîncărcarea Novei de gheață / Furtunii (Riven). */
  novaCd?: number;
  stormCd?: number;
  novaCdMax?: number;
  stormCdMax?: number;
  /** „Retur încărcat”: următorul Fulger primește un salt suplimentar (HUD). */
  boltPrimed?: boolean;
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
  /** „Suliță aprinsă” (ember_return): returul a traversat un Sigiliu activ — vârful arde (randare). */
  ignited?: boolean;
}

export type EnemyKind = 'dummy' | 'grunt' | 'riveter' | 'boss';

/**
 * Varianta unui inamic (Nyx). Se pastreaza kind-ul de baza (bot/randare vechi merg), iar varianta il specializeaza:
 * 'echo' (Ecou, grunt), 'clone' (Ecou mic nascut din despicare), 'bellringer' (Clopotarul spectral, riveter),
 * 'elite' (elita din ramificatie, grunt), 'cantor' (Cantorul orb, boss). ATENTIE: `Enemy.ai` NU ajunge la client (snapshot),
 * de aceea varianta si legaturile sunt oglindite pe campuri de nivel superior (variant, guardId, guardRadius, aura).
 */
export type EnemyVariant = 'echo' | 'clone' | 'bellringer' | 'elite' | 'cantor';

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
  /** Încetinire (Nova, puls de legătură): fracțiunea de viteză pierdută (0.5 = jumătate) și timpul rămas (s). Vezi enemySpeedMul în skills. */
  slow?: number;
  slowT?: number;
  /** Date suplimentare libere pentru AI (doar pe server). */
  ai: Record<string, number>;
  /** Varianta (vezi EnemyVariant) — vizibila si pe client. */
  variant?: EnemyVariant;
  /** Aliat legat de un Clopotar: id-ul clopotarului (legatura se deseneaza de la acest inamic la el). Lipseste cand nu e legat. */
  guardId?: number;
  /** Doar pe Clopotar: raza in care leaga aliatii (px). */
  guardRadius?: number;
  /** Raza auriei unui inamic de elita (px); 0/lipsa = fara aura. */
  aura?: number;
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
  | { kind: 'seal'; pos: Vec; radius: number; life: number; maxLife: number; owner: string; explosive: boolean; dmgMul: number; tickCd: number; ext: number;
      /** Vatră vie (a proprietarului) / deja folosită; Legătura sigiliului deja declanșată. */
      hearth?: boolean; hearthUsed?: boolean; bound?: boolean }
  | { kind: 'wave'; center: Vec; r: number; thickness: number; speed: number; maxR: number; damage: number; hitHero: boolean; hitPids?: string[] }
  /**
   * Jet de foc al cuptoarelor (Nyx): dreptunghi from `origin` pe `dir`. Ciclu: idle → warn (telegraph, `t`/`warn` = progres)
   * → fire (rănește eroii din dreptunghi) → idle. `r`/`maxR` există doar pentru filtrul din mods.ts (nu se folosesc).
   */
  | { kind: 'firejet'; origin: Vec; dir: Vec; length: number; width: number; state: 'idle' | 'warn' | 'fire'; t: number; warn: number; fire: number; damage: number; r: number; maxR: number }
  /** Ciob care cade din clopotul crăpat (Nyx): cerc semnalizat (warn, progres t/warn), apoi impact (rănește), apoi ruină scurtă. */
  | { kind: 'shard'; pos: Vec; radius: number; state: 'warn' | 'impact'; t: number; warn: number; damage: number; r: number; maxR: number }
  /**
   * ECOU (Cantorul orb, Nyx): repeta traseul unei lovituri dupa o intarziere. `path`: linie = [de la, la] (latime `width`),
   * cerc = [centru] (raza `radius`). Ciclu: 'mark' (fantoma, `t`/`delay` = progres) -> 'strike' (`strike` secunde, ranește) ->
   * daca `n < repeats`: din nou 'mark' (`gap`) -> 'strike'. `extra` = ecoul suplimentar din Veteran (traverseaza o ruta de retragere).
   * Randarea il coloreaza distinct de triunghiul Furtunii.
   */
  | { kind: 'echo'; shape: 'line' | 'circle'; path: Vec[]; width: number; radius: number; delay: number; gap: number; strike: number; t: number; state: 'mark' | 'strike'; n: number; repeats: number; damage: number; hit: string[]; extra?: boolean; /** Veteran: calea libera de retragere (polilinie). */ avoid?: Vec[] }
  /** Sector incins (Turnatorul Veteran): arc de cerc in jurul clopotului. warn (semnalizat) -> hot (ranește la tick) -> dispare. `avoid` = cale de evitare vizibila. */
  | { kind: 'hot_sector'; center: Vec; rIn: number; rOut: number; a0: number; a1: number; state: 'warn' | 'hot'; t: number; warn: number; life: number; damage: number; tickCd: number; avoid: Vec[] }
  /** Placa din provocarea de pozitionare: idle -> warn (se aprinde in curand) -> lit (ranește) -> idle. */
  | { kind: 'plate'; pos: Vec; radius: number; state: 'idle' | 'warn' | 'lit'; t: number; damage: number }
  /** Nova de gheață (Riven): inel care pornește din erou (`center`) și crește până la maxR; fiecare inamic e lovit o dată. */
  | { kind: 'nova'; center: Vec; r: number; maxR: number; speed: number; owner: string; dmgMul: number; frozen: boolean; hitIds: number[] }
  /**
   * Furtuna celor Trei Fulgere (Riven). stage: 'charge' (contur vizibil, t < delay) → 'arc' (arcul trece rod0→rod1→rod2→rod0,
   * `edge` = laturi închise 0..3) → 'done' (scoasă). spearReady = sulița proprietarului e înfiptă corect acum (vârful se aprinde);
   * centerActive = centrul a fost lovit la descărcare (centerPos = poziția suliței).
   */
  | { kind: 'storm'; center: Vec; rods: [Vec, Vec, Vec]; t: number; delay: number; stage: 'charge' | 'arc' | 'done'; edge: number;
      spearOwner: string; owner: string; spearReady: boolean; centerActive?: boolean; centerPos?: Vec; dmgMul: number;
      eye: boolean; front: boolean; tip: boolean; eyeDone?: boolean; frontDone?: boolean; hitIds: number[] };

/** 'gear' = piesă de echipament personală (doar `owner` o ridică; serverul de partidă o acordă în profil). */
export type PickupKind = 'heal' | 'relic' | 'gear';
export interface Pickup { id: number; kind: PickupKind; pos: Vec; t: number; /** pid-ul jucătorului pentru care e dropul (kind 'gear'). */ owner?: string }

export type DamageSource = 'melee' | 'throw' | 'return' | 'ember' | 'enemy' | 'wave' | 'slam' | 'rivet' | 'bolt' | 'seal' | 'fire' | 'shard' | 'nova' | 'storm' | 'echo' | 'hot' | 'plate' | 'beam';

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
  | { type: 'skillEquipped'; slot: SkillSlot; skill: SkillId }
  | { type: 'skillUnlocked'; skill: SkillId }
  /** Interacțiune cu un loc din piață (clic sau E lângă NPC) — clientul deschide fereastra. */
  | { type: 'interact'; npc: string }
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
  | { type: 'runeChosen'; rune: RuneId }
  // ── Expediție, etapa 2 (Nyx) ──
  /** Un ecou a fost lasat pe podea (fantoma apare) / a lovit (dupa intarziere). */
  | { type: 'echoMark'; pos: Vec; shape: 'line' | 'circle' }
  | { type: 'echoStrike'; pos: Vec; shape: 'line' | 'circle' }
  /** Descarcare demonstrativa prin cele trei conductoare (Camera Conductoarelor): `points` = cele trei varfuri. */
  | { type: 'conductorDischarge'; points: Vec[] }
  /** Legatura unui aliat cu Clopotarul s-a rupt (tras din raza / clopotar mort). */
  | { type: 'guardBreak'; pos: Vec; enemyId: number }
  /** Ramificatia incheiata (elita invinsa / provocarea de pozitionare trecuta): serverul da recompensa. */
  | { type: 'branchDone'; kind: 'elite' | 'challenge'; pos: Vec }
  /** Grupul a ales o iesire a ramificatiei. */
  | { type: 'branchChosen'; kind: 'elite' | 'challenge' }
  /** Bossul expeditiei a cazut: serverul da recompensa (in plus fata de phase 'victory'). */
  | { type: 'expeditionComplete'; dungeonId: string; difficulty: 'normal' | 'veteran'; branch?: 'elite' | 'challenge' }
  // ── Magii noi și efecte de echipament (Riven) ──
  /** Suprasarcină: încărcătură adăugată (charge 1..2) sau descărcare (burst=true, daune ×3). */
  | { type: 'overcharge'; pos: Vec; enemyId: number; charge: number; burst: boolean }
  /** Vatră vie: sigiliul prelungit de o tragere reușită. */
  | { type: 'hearthExtend'; pos: Vec; add: number }
  | { type: 'nova'; pos: Vec; radius: number; frozen: boolean }
  /** Inamic înghețat de Miezul înghețat. */
  | { type: 'freeze'; pos: Vec; enemyId: number; duration: number }
  | { type: 'stormPlace'; pos: Vec; rods: Vec[]; delay: number }
  | { type: 'stormArc'; from: Vec; to: Vec }
  | { type: 'stormCenter'; pos: Vec; second: boolean }
  | { type: 'stormFront'; from: Vec; to: Vec; enemyId: number }
  /** Suliță aprinsă (ember_return). */
  | { type: 'spearIgnite'; pos: Vec }
  /** Retur încărcat: Fulger pregătit (consumed=false) / folosit (consumed=true). */
  | { type: 'boltPrimed'; pos: Vec; consumed: boolean }
  /** Legătura sigiliului: puls de încetinire în cercul sigiliului. */
  | { type: 'bindingPulse'; pos: Vec; radius: number });

export interface RunStats {
  time: number;
  kills: number;
  returnHits: number;
  damageTaken: number;
}
