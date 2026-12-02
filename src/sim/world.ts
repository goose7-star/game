// Starea completă a unei partide + bucla de simulare (deținut de Atlas).
import { CFG } from './config';
import { makeRng, v, copy, len, dist, norm, sub, scale, add } from './math';
import type {
  ControlMode, DamageSource, EffectId, Enemy, GearEffectId, SkillId, SkillSlot, PlayerLoadout, RuneId, EnemyKind, GameEvent, Hazard, Hero, InputState, ModId, Phase, Pickup, Projectile, RunStats, Spear, Vec,
} from './types';
import { NO_GEAR, DEFAULT_BOT_PREFS, type BotPrefs } from './types';
import { botInput } from './bot';
import { updateHero } from './hero';
import { enterHub, hubInput, interact, updateHub } from './hub';
import { bellArenaGeom, confineGeom, inObstacle, insideGeom, type RoomGeom } from './geom';
import { updateSpear } from './spear';
import { updateSkills, updateSkillEffects } from './skills';
import { updateHazards } from './mods';
import { updateEnemies, makeEnemy } from './enemies';
import { updateDirector, initDirector, debugSkipTo, chooseRune, startExpedition, enemyDamageMul, type DirectorState, type Difficulty } from './director';
import { guardMitigate } from './dungeon/variants';

/** Un jucător din partidă. Identitatea (id) e separată de numele afișat. */
export interface Player {
  id: string;
  /** 0 = gazda / primul jucător; dă culoarea de accent. */
  slot: number;
  name: string;
  hero: Hero;
  spear: Spear;
  mod: ModId;
  /** Jucătorul a ridicat obiectul de modificare și își alege modificarea (doar el; simularea continuă). */
  choosingMod: boolean;
  connected: boolean;
  stats: RunStats;
  /** Ultimul input primit (serverul îl reaplică dacă un pachet întârzie). */
  lastInput: InputState;
  /** Runele active în expediția curentă (permanente + cea aleasă la altar). */
  runes: RuneId[];
  /** Jucătorul își alege runa la Altarul Runelor (doar el). */
  choosingRune: boolean;
  /** Bonus temporar de la altar când ambele rune sunt deja permanente (multiplicator de daune magice). */
  altarBonus: number;
  loadout: PlayerLoadout;
  /** Modul de control ales de jucător (manual / auto-luptă / auto-dungeon). */
  mode: ControlMode;
  /** Ce face automatizarea acum, pentru HUD („Evită unda”, „Așteaptă colegul”). */
  botStatus: string;
  botPrefs: BotPrefs;
  /** Magiile de pe Q și E. */
  skills: Record<SkillSlot, SkillId>;
  /** Magiile descoperite (Nova după Turnător, Furtuna în Criptă). */
  unlockedSkills: SkillId[];
  /** Evoluția activă aleasă în atelier pentru fiecare magie. */
  evolutions: Partial<Record<SkillId, EffectId>>;
  /** Contoare specifice buildului, afișate la final („Ai aprins sulița de 7 ori”). */
  build: Record<string, number>;
  /** Măiestria câștigată în expediția curentă per magie (serverul o adaugă în profil la final). */
  masteryGain: Partial<Record<SkillId, number>>;
}

export function emptyInput(): InputState {
  return { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, meleePressed: false, spearPressed: false, dashPressed: false };
}

function makeHero(pos: Vec): Hero {
  return {
    pos: copy(pos), vel: v(), facing: norm(v(-1, -1)), aim: v(0, 0), radius: CFG.hero.radius,
    hp: CFG.hero.maxHp, maxHp: CFG.hero.maxHp, alive: true,
    dashT: 0, dashCd: 0, dashDir: v(), invuln: 0, meleeCd: 0, meleeSwing: 0, meleeDir: v(-1, 0),
    hurtFlash: 0, speedMul: 1,
  };
}

function makeSpear(pos: Vec): Spear {
  return {
    state: 'held', pos: copy(pos), prev: copy(pos), dir: v(1, 0), remaining: 0,
    surface: 'floor', hitIds: [], hookedId: null, trailAcc: 0, stateT: 0, returnDist: 0,
  };
}

export class World {
  players: Player[] = [];
  /**
   * Jucătorul „curent” în timpul unui pas: codul eroului/suliței folosește w.hero / w.spear / w.mod,
   * iar fiecare inamic e actualizat cu ținta lui drept jucător curent. Așa logica de luptă rămâne una singură.
   */
  cur!: Player;
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  hazards: Hazard[] = [];
  pickups: Pickup[] = [];
  events: GameEvent[] = [];
  phase: Phase = 'tutorial';
  /** Geometria camerei curente (arena clopotului în prototip; camerele de dungeon o înlocuiesc). */
  geom: RoomGeom = bellArenaGeom();
  /** Îngheț scurt la impact („hitstop”). */
  hitstop = 0;
  time = 0;
  stats: RunStats = { time: 0, kills: 0, returnHits: 0, damageTaken: 0 };
  rng: () => number;
  director: DirectorState;
  private nextId = 1;

  constructor(seed = 1234, opts: { mod?: ModId; players?: { id: string; name: string; loadout?: PlayerLoadout }[] } = {}) {
    this.rng = makeRng(seed);
    const list = opts.players && opts.players.length ? opts.players : [{ id: 'p1', name: 'Vânător' }];
    for (const p of list) this.addPlayer(p.id, p.name, (p as { loadout?: PlayerLoadout }).loadout);
    this.cur = this.players[0];
    if (opts.mod) for (const p of this.players) p.mod = opts.mod;
    this.director = initDirector(this);
  }

  /** Adaugă un jucător (sau îl reconectează dacă există deja). */
  addPlayer(id: string, name: string, loadout?: PlayerLoadout): Player {
    const ex = this.players.find(p => p.id === id);
    if (ex) { ex.connected = true; ex.name = name; return ex; }
    const slot = [0, 1, 2, 3].find(s => !this.players.some(p => p.slot === s)) ?? this.players.length;
    const s = CFG.arena.heroSpawn;
    const off = slot === 0 ? { x: 0, y: 0 } : { x: 60 * slot, y: -60 * slot };
    const pos = { x: s.x + off.x, y: s.y + off.y };
    const p: Player = {
      id, slot, name, hero: makeHero(pos), spear: makeSpear(pos), mod: 'none', choosingMod: false, connected: true,
      stats: { time: 0, kills: 0, returnHits: 0, damageTaken: 0 }, lastInput: emptyInput(),
      runes: [...(loadout?.permanentRunes ?? [])], choosingRune: false, altarBonus: 1,
      loadout: loadout ?? { permanentRunes: [], gear: { ...NO_GEAR }, level: 1 },
      mode: 'manual', botStatus: '', botPrefs: { ...DEFAULT_BOT_PREFS },
      skills: { ...(loadout?.skills ?? { q: 'bolt', e: 'seal' }) },
      unlockedSkills: [...new Set<SkillId>(['bolt', 'seal', ...(loadout?.unlockedSkills ?? [])])],
      evolutions: { ...(loadout?.evolutions ?? {}) },
      build: {}, masteryGain: {},
    };
    p.hero.maxHp += p.loadout.gear.maxHpBonus;
    p.hero.hp = p.hero.maxHp;
    this.players.push(p);
    if (!this.cur) this.cur = p;
    this.emit({ type: 'playerJoined', pid: id, pos: copy(pos) });
    return p;
  }

  removePlayer(id: string) {
    const p = this.players.find(q => q.id === id);
    if (!p) return;
    if (p.spear.hookedId !== null) { const e = this.enemyById(p.spear.hookedId); if (e) e.hooked = false; }
    this.players = this.players.filter(q => q !== p);
    if (this.cur === p) this.cur = this.players[0];
  }

  player(id: string) { return this.players.find(p => p.id === id); }

  // Compatibilitate: eroul / sulița / modificarea „curente” (în afara pasului = primul jucător).
  get hero(): Hero { return this.cur.hero; }
  get spear(): Spear { return this.cur.spear; }
  get mod(): ModId { return this.cur.mod; }
  set mod(m: ModId) { this.cur.mod = m; }
  /** Adevărat cât timp vreun jucător își alege modificarea. */
  get choosingMod(): boolean { return this.players.some(p => p.choosingMod); }
  set choosingMod(v: boolean) { for (const p of this.players) p.choosingMod = v; }

  /** Eroul viu cel mai apropiat de un punct (ținta inamicilor). */
  nearestPlayer(pos: Vec): Player {
    let best = this.players[0], bd = Infinity;
    for (const p of this.players) {
      if (!p.hero.alive) continue;
      const d = dist(p.hero.pos, pos);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  id() { return this.nextId++; }

  /**
   * Efectul e activ pentru jucător? Surse: evoluția din atelier, runa de la altar / permanentă (p.runes),
   * efectele echipamentului. Fiecare efect are o singură definiție și se aplică o singură dată.
   */
  hasEffect(p: Player, id: EffectId | GearEffectId): boolean {
    if ((p.loadout.gear.effects ?? []).includes(id as GearEffectId)) return true;
    if (p.runes.includes(id as EffectId)) return true;
    return Object.values(p.evolutions).includes(id as EffectId);
  }

  /** Lista efectelor active (fără dubluri), cu sursa fiecăruia — pentru HUD și atelier. */
  activeEffects(p: Player): { id: EffectId | GearEffectId; sources: ('atelier' | 'altar' | 'reborn' | 'echipament')[] }[] {
    const m = new Map<EffectId | GearEffectId, Set<'atelier' | 'altar' | 'reborn' | 'echipament'>>();
    const add = (id: EffectId | GearEffectId, src: 'atelier' | 'altar' | 'reborn' | 'echipament') => {
      if (!m.has(id)) m.set(id, new Set()); m.get(id)!.add(src);
    };
    for (const e of Object.values(p.evolutions)) if (e) add(e, 'atelier');
    for (const r of p.runes) add(r, p.loadout.permanentRunes.includes(r) ? 'reborn' : 'altar');
    for (const g of p.loadout.gear.effects ?? []) add(g, 'echipament');
    return [...m].map(([id, s]) => ({ id, sources: [...s] }));
  }

  /**
   * Măiestrie pentru magiile ECHIPATE ale jucătorilor vii (întâlnire sau obiectiv finalizat cu magia pe Q/E).
   * Curtea de antrenament din piață nu dă măiestrie.
   */
  awardMastery(amount: number, pid?: string) {
    if (this.phase === 'hub') return;
    for (const p of this.players) {
      if (pid && p.id !== pid) continue;
      if (!p.connected) continue;
      for (const sk of new Set([p.skills.q, p.skills.e])) p.masteryGain[sk] = (p.masteryGain[sk] ?? 0) + amount;
    }
  }

  /** Aplică imediat un loadout nou (echipament schimbat în timpul expediției sau în piață). */
  applyLoadout(pid: string, lo: PlayerLoadout) {
    const p = this.player(pid);
    if (!p) return;
    const frac = p.hero.maxHp > 0 ? p.hero.hp / p.hero.maxHp : 1;
    p.loadout = lo;
    p.hero.maxHp = CFG.hero.maxHp + (lo.gear.maxHpBonus ?? 0);
    p.hero.hp = Math.max(1, Math.round(p.hero.maxHp * frac));
    if (lo.skills) p.skills = { ...lo.skills };
    if (lo.unlockedSkills) p.unlockedSkills = [...new Set<SkillId>([...p.unlockedSkills, ...lo.unlockedSkills])];
    if (lo.evolutions) p.evolutions = { ...lo.evolutions };
    for (const r of lo.permanentRunes) if (!p.runes.includes(r)) p.runes.push(r);
  }

  /** Incrementează un contor de build pentru jucătorul curent (sau cel dat). */
  countBuild(key: string, n = 1, p: Player = this.cur) { p.build[key] = (p.build[key] ?? 0) + n; }

  /** Echipează o magie descoperită pe Q sau E (în refugiu, la atelier sau în camera de descoperire). */
  equipSkill(pid: string, slot: SkillSlot, skill: SkillId): boolean {
    const p = this.player(pid);
    if (!p || !p.unlockedSkills.includes(skill) || (slot !== 'q' && slot !== 'e')) return false;
    const other: SkillSlot = slot === 'q' ? 'e' : 'q';
    if (p.skills[other] === skill) p.skills[other] = p.skills[slot]; // schimbă locurile
    p.skills[slot] = skill;
    this.emit({ type: 'skillEquipped', pid, slot, skill });
    return true;
  }

  /** Descoperă o magie în timpul expediției (Furtuna în Criptă) — disponibilă imediat. */
  unlockSkill(pid: string, skill: SkillId) {
    const p = this.player(pid);
    if (!p || p.unlockedSkills.includes(skill)) return;
    p.unlockedSkills.push(skill);
    this.emit({ type: 'skillUnlocked', pid, skill });
  }

  emit(e: GameEvent) {
    if (e.pid === undefined && this.cur) e.pid = this.cur.id;
    this.events.push(e);
  }

  /** Golește evenimentele (le consumă randarea/sunetul). */
  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  get over() { return this.phase === 'victory' || this.phase === 'defeat'; }

  spawnEnemy(kind: EnemyKind, pos: Vec): Enemy {
    const e = makeEnemy(this, kind, pos);
    this.enemies.push(e);
    this.emit({ type: 'spawn', pos: copy(pos), kind, enemyId: e.id });
    return e;
  }

  enemyById(id: number) { return this.enemies.find(e => e.id === id); }

  /** Starea expediției (cameră, obiectiv, poartă, navigare) — citită de HUD și de automatizare. */
  get dungeon() { return this.director.dungeon; }

  /** Schimbă modul de control al unui jucător (fiecare își alege propriul mod). */
  setMode(pid: string, mode: ControlMode, takeover = false) {
    const p = this.player(pid);
    if (!p || p.mode === mode) return;
    p.mode = mode;
    p.botStatus = takeover ? 'Control manual preluat' : '';
    this.emit({ type: 'modeChanged', pid, mode, takeover });
  }

  /** Alegerea runei la altar — doar pentru jucătorul dat. */
  chooseRune(pid: string, rune: RuneId) { return chooseRune(this, pid, rune); }

  /** Intră în piața refugiului (după expediție sau la începutul sesiunii). */
  enterHub() { enterHub(this); }

  /** Interacțiune prin clic cu un loc din piață (serverul verifică distanța). */
  interact(pid: string, npc: string) { return interact(this, pid, npc); }

  /** Pornește o expediție (Nyx): dungeon 'foundry' | 'crypt', dificultate, ramificație (după prima victorie). */
  startExpedition(dungeonId: string, difficulty: Difficulty = 'normal', opts: { branch?: boolean } = {}) { startExpedition(this, dungeonId, difficulty, opts); }

  /** Doar pentru testare: sare direct la o fază a partidei. */
  debugSkipTo(phase: string) { debugSkipTo(this, phase); }

  /** Alegerea modificării suliței — doar pentru jucătorul dat (implicit primul). */
  chooseMod(mod: ModId, playerId?: string) {
    const p = playerId ? this.player(playerId) : this.players.find(q => q.choosingMod) ?? this.players[0];
    if (!p || !p.choosingMod) return;
    p.mod = mod;
    p.choosingMod = false;
    this.emit({ type: 'modChosen', mod, pid: p.id });
  }

  /**
   * Un pas de simulare. `inputs` e fie input-ul primului jucător (solo / teste), fie un dicționar id → input.
   * Jucătorii fără input nou își păstrează direcția de mers și ținta, dar nu repetă acțiunile pe front.
   */
  step(dt: number, inputs: InputState | Record<string, InputState>) {
    dt = Math.min(dt, 1 / 30);
    currentWorld = this;
    const map: Record<string, InputState> = isInput(inputs) ? { [this.players[0]?.id]: inputs } : inputs;
    for (const p of this.players) {
      const inp = map[p.id];
      if (inp) p.lastInput = inp;
      else p.lastInput = { ...p.lastInput, meleePressed: false, spearPressed: false, dashPressed: false, skill1Pressed: false, skill2Pressed: false };
      if (!p.connected) p.lastInput = { ...emptyInput(), aim: p.lastInput.aim };
      // Preluarea controlului: în auto-dungeon, o tastă de deplasare apăsată de om trece imediat pe manual
      // (înainte de hitstop, ca schimbarea să se vadă în același cadru).
      if (p.mode === 'auto_dungeon' && inp?.manual && (inp.move.x !== 0 || inp.move.y !== 0)) this.setMode(p.id, 'manual', true);
    }
    if (this.over) return;
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      // Acțiunile pe front nu se pierd în timpul hitstop-ului: rămân în input pentru pasul următor.
      return;
    }
    this.time += dt;
    this.stats.time = this.time;

    for (const p of this.players) {
      this.cur = p;
      p.stats.time = this.time;
      // La deconectare automatizarea se suspendă: eroul stă pe loc până revine jucătorul.
      let inp = p.mode === 'manual' || !p.connected ? p.lastInput : botInput(this, p, p.lastInput, dt);
      if (p.mode === 'manual') p.botStatus = '';
      if (p.choosingMod) inp = { ...emptyInput(), aim: inp.aim };
      if (this.phase === 'hub') inp = hubInput(this, p, inp);
      updateHero(this, inp, dt);
      updateSpear(this, inp, dt);
      updateSkills(this, inp, dt);
      p.lastInput = { ...p.lastInput, meleePressed: false, spearPressed: false, dashPressed: false, skill1Pressed: false, skill2Pressed: false };
    }
    this.cur = this.players[0];
    updateEnemies(this, dt);
    this.cur = this.players[0];
    updateProjectiles(this, dt);
    updateHazards(this, dt);
    updateSkillEffects(this, dt);
    this.cur = this.players[0];
    updatePickups(this, dt);
    resolveCollisions(this);
    if (this.phase === 'hub') updateHub(this, dt); else updateDirector(this, dt);

    this.enemies = this.enemies.filter(e => e.alive);
    if (this.players.every(p => !p.hero.alive) && this.phase !== 'defeat') {
      this.phase = 'defeat';
      this.emit({ type: 'phase', phase: 'defeat' });
    }
  }
}

function isInput(x: unknown): x is InputState {
  return !!x && typeof x === 'object' && 'move' in (x as object) && 'aim' in (x as object);
}

/** Ține un punct în camera curentă și în afara obstacolelor. Returnează true dacă a atins peretele. */
export function confine(p: Vec, r: number, w?: World): boolean {
  return confineGeom((w ?? currentWorld)?.geom ?? bellArenaGeom(), p, r);
}

/** Lumea activă (setată la fiecare pas) — pentru apelurile vechi confine(p, r) fără World. */
let currentWorld: World | null = null;

function updateProjectiles(w: World, dt: number) {
  for (const p of w.projectiles) {
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    p.life -= dt;
    if (!insideGeom(w.geom, p.pos) || inObstacle(w.geom, p.pos)) p.life = 0;
    for (const pl of w.players) {
      const h = pl.hero;
      if (p.life <= 0 || !h.alive || dist(p.pos, h.pos) >= p.radius + h.radius) continue;
      w.cur = pl;
      // În timpul eschivei nitul trece prin erou.
      if (damageHero(w, p.damage, 'rivet', p.pos)) p.life = 0;
    }
  }
  w.cur = w.players[0];
  w.projectiles = w.projectiles.filter(p => p.life > 0);
}

function updatePickups(w: World, dt: number) {
  for (const p of w.pickups) {
    p.t += dt;
    // Cel mai apropiat erou viu „atrage” globul; un drop personal (gear) îl ridică doar proprietarul.
    const pl = p.kind === 'gear' && p.owner ? (w.player(p.owner) ?? w.nearestPlayer(p.pos)) : w.nearestPlayer(p.pos);
    const h = pl.hero;
    const d = dist(p.pos, h.pos);
    if (p.kind === 'heal' && d < 120 && p.t > 0.4 && h.alive) {
      const pull = norm(sub(h.pos, p.pos));
      p.pos = add(p.pos, scale(pull, Math.min(d, 380 * dt)));
    }
    if (h.alive && d < h.radius + 18 && p.t > 0.3) {
      if (p.kind === 'heal') {
        h.hp = Math.min(h.maxHp, h.hp + 18);
      } else if (p.kind === 'relic') {
        // Fiecare jucător își alege propria modificare.
        for (const q of w.players) if (q.mod === 'none') q.choosingMod = true;
      }
      p.t = -999;
      w.emit({ type: 'pickup', pos: copy(p.pos), kind: p.kind, pid: pl.id });
    }
  }
  w.pickups = w.pickups.filter(p => p.t > -1);
}

function resolveCollisions(w: World) {
  const live = w.enemies.filter(e => e.alive && !e.hooked);
  // Separare între inamici.
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
      const d = Math.hypot(dx, dy), min = a.radius + b.radius;
      if (d < min && d > 1e-3) {
        const push = (min - d) / 2;
        const wa = a.kind === 'boss' ? 0.1 : 1, wb = b.kind === 'boss' ? 0.1 : 1;
        a.pos.x -= (dx / d) * push * wa; a.pos.y -= (dy / d) * push * wa;
        b.pos.x += (dx / d) * push * wb; b.pos.y += (dy / d) * push * wb;
      }
    }
  }
  // Eroii nu trec prin inamici (în afara eschivei).
  for (const pl of w.players) {
  const h = pl.hero;
  if (h.dashT <= 0 && h.alive) {
    for (const e of live) {
      if (e.kind === 'dummy') continue;
      const d = dist(h.pos, e.pos), min = h.radius + e.radius;
      if (d < min && d > 1e-3) {
        const n = scale(sub(h.pos, e.pos), 1 / d);
        const push = min - d;
        const share = e.kind === 'boss' ? 1 : 0.6;
        h.pos.x += n.x * push * share; h.pos.y += n.y * push * share;
        e.pos.x -= n.x * push * (1 - share); e.pos.y -= n.y * push * (1 - share);
      }
    }
  }
  confine(h.pos, h.radius, w);
  }
  for (const e of w.enemies) if (!e.hooked) confine(e.pos, e.radius, w);
}

/** Aplică daune unui inamic. Toate sursele trec pe aici ca regulile să fie unitare. */
export function damageEnemy(w: World, e: Enemy, amount: number, source: DamageSource, knockDir?: Vec, knock = 0) {
  if (!e.alive) return;
  if (e.returnOnly && source !== 'return') {
    w.emit({ type: 'immune', pos: copy(e.pos), enemyId: e.id });
    return;
  }
  amount = guardMitigate(w, e, amount, source); // scutul Clopotarului (Nyx): reduce daunele frontale ale aliaților legați
  let dmg = amount;
  const heavy = e.vulnerable || source === 'return';
  if (e.vulnerable) dmg *= 1.5;
  dmg = Math.round(dmg);
  e.hp -= dmg;
  e.hitFlash = 0.12;
  if (knockDir && knock > 0) {
    const k = e.kind === 'boss' ? knock * 0.12 : knock;
    e.knock.x += knockDir.x * k; e.knock.y += knockDir.y * k;
  }
  if (source === 'return') { w.stats.returnHits++; w.cur.stats.returnHits++; }
  const killed = e.hp <= 0;
  w.emit({ type: 'hit', pos: copy(e.pos), amount: dmg, source, enemyId: e.id, heavy, killed });
  if (source !== 'ember') w.hitstop = Math.max(w.hitstop, heavy ? CFG.hitstop.heavy : CFG.hitstop.light);
  if (killed) {
    e.alive = false;
    e.hp = 0;
    if (e.kind !== 'dummy') { w.stats.kills++; w.cur.stats.kills++; }
    // Măiestrie: fiecare inamic învins cu magiile echipate (elita / bossul valorează mai mult).
    if (e.kind !== 'dummy' && w.phase !== 'hub') {
      for (const sk of new Set([w.cur.skills.q, w.cur.skills.e])) {
        w.cur.masteryGain[sk] = (w.cur.masteryGain[sk] ?? 0) + (e.kind === 'boss' ? 25 : e.ai.elite ? 6 : 1);
      }
    }
    w.emit({ type: 'kill', pos: copy(e.pos), kind: e.kind, enemyId: e.id });
    for (const pl of w.players) if (pl.spear.hookedId === e.id) { pl.spear.hookedId = null; pl.hero.speedMul = 1; }
    // Recompensă mică: globuri de viață din Zgură, uneori.
    if ((e.kind === 'grunt' && w.rng() < 0.22) || (e.kind === 'riveter' && w.rng() < 0.45)) {
      w.pickups.push({ id: w.id(), kind: 'heal', pos: copy(e.pos), t: 0 });
      w.emit({ type: 'drop', pos: copy(e.pos), kind: 'heal' });
    }
  }
}

/** Aplică daune eroului. Returnează true dacă lovitura a intrat (nu era invulnerabil). */
export function damageHero(w: World, amount: number, source: DamageSource, from: Vec): boolean {
  const h = w.hero;
  if (!h.alive || h.invuln > 0) return false;
  // Armura (echipament) reduce daunele primite.
  const armor = Math.min(0.6, Math.max(0, w.cur.loadout?.gear.armor ?? 0));
  amount = Math.max(1, Math.round(amount * enemyDamageMul(w) * (1 - armor))); // Veteran: daune inamici ×1.3
  h.hp -= amount;
  h.invuln = CFG.hero.hurtInvuln;
  h.hurtFlash = 0.25;
  w.stats.damageTaken += amount;
  w.cur.stats.damageTaken += amount;
  const kb = norm(sub(h.pos, from));
  h.vel.x += kb.x * 260; h.vel.y += kb.y * 260;
  w.emit({ type: 'heroHurt', pos: copy(h.pos), amount, source });
  if (h.hp <= 0) {
    h.hp = 0;
    h.alive = false;
  }
  return true;
}
