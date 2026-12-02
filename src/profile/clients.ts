// Implementările ProfileService (Nexus), alese după transport:
//   server  — serverul Node e autoritar: operațiile merg prin WebSocket (mesaje `profile`), profilul e pe disc
//             (server/data/profiles/<charId>.json); recompensele vin deja aplicate (notice).
//   db      — pagina publicată pe claude.ai: documentul privat `data/users/<user.id()>/profile` din capability `db`.
//             Cheia e DOAR contul (user.id()); documentul conține charId-ul, deci pe alt browser / dispozitiv, cu același
//             cont, jucătorul își regăsește personajul.
//   local   — localStorage (solo fără server sau când db/user lipsesc): salvat doar în acest browser.
// La db și local regulile (progression.ts) se aplică în browser cu aceleași funcții pure; recompensele sunt acordate de
// serverul de partidă (id stabil) și aplicate aici idempotent; rebornul e refuzat cât timp ești într-o expediție.
import type { BotPrefs, EffectId, RuneId, SkillId, SkillSlot } from '../sim/types';
import type { S2C } from '../net/protocol';
import type { ClientTransport } from '../net/transport';
import {
  applyReward, buildReward, canStart, grantItem, newProfile, normalizeProfile, reborn, rebornCheck, sanitizeRun, unlockSkill,
  type Difficulty, type ItemSlot, type OpResult, type Profile, type RebornCheck, type Rarity,
} from './progression';
import { applyOp } from './ops';
import type { ExpeditionRequest, OpOutcome, ProfileService, RewardNotice } from './service';
import { sanitizePrefs, summaryOf, type ProfileSummary } from './summary';

/** Ce mai are nevoie sesiunea de la un ProfileService (pe lângă contract). */
export interface ProfileSink extends ProfileService {
  /** 'server' = Node autoritar; 'client' = profilul stă la client (db / localStorage / memorie). */
  readonly authority: 'server' | 'client';
  /** Mesajele de profil / recompensă primite pe conexiunea de joc. */
  ingest(msg: S2C): void;
  /** Rezumatul trimis gazdei (loadout + prefs). */
  summary(): ProfileSummary | null;
  /** Spune serviciului dacă jucătorul e într-o expediție în curs (rebornul e refuzat atunci). */
  setBusyCheck(fn: () => boolean): void;
  /** Sesiunea îi dă serviciului calea către server pentru startExpedition (act `startExpedition`). */
  setLauncher(fn: ((dungeonId: string, difficulty: Difficulty, seriesN: number) => void) | null): void;
}

type Listener<T> = (x: T) => void;

abstract class BaseService implements ProfileSink {
  abstract readonly storageLabel: string;
  abstract readonly authority: 'server' | 'client';
  profile: Profile | null = null;
  protected changeFns = new Set<Listener<Profile>>();
  protected rewardFns = new Set<Listener<RewardNotice>>();
  /** Recompensele deja anunțate în această pagină (o recompensă retrimisă nu se anunță a doua oară). */
  protected announced = new Set<string>();
  protected busy: () => boolean = () => false;
  protected launcher: ((dungeonId: string, difficulty: Difficulty, seriesN: number) => void) | null = null;

  onChange(cb: Listener<Profile>) { this.changeFns.add(cb); return () => { this.changeFns.delete(cb); }; }
  onReward(cb: Listener<RewardNotice>) { this.rewardFns.add(cb); return () => { this.rewardFns.delete(cb); }; }
  setBusyCheck(fn: () => boolean) { this.busy = fn; }
  setLauncher(fn: ((dungeonId: string, difficulty: Difficulty, seriesN: number) => void) | null) { this.launcher = fn; }

  /** Validare locală (aceeași canStart ca pe server) + cererea către server; serverul validează încă o dată. */
  async startExpedition(dungeonId: string, difficulty: Difficulty, seriesN = 1): Promise<ExpeditionRequest> {
    if (!this.profile) return { ok: false, error: 'Profilul nu e încărcat.' };
    const chk = canStart(this.profile, dungeonId, difficulty);
    if (!chk.ok) return { ok: false, error: chk.error };
    if (!this.launcher) return { ok: false, error: 'Nu ești într-o partidă.' };
    this.launcher(dungeonId, difficulty, Math.max(1, Math.min(10, Math.round(seriesN))));
    return { ok: true };
  }

  protected outcome(r: OpResult, extra: Partial<OpOutcome> = {}): OpOutcome {
    const item = r.applied ? extra.item : undefined;
    return { profile: r.profile, applied: r.applied && !r.error, ...(r.error ? { error: r.error } : {}), ...(item ? { item } : {}) };
  }

  /** Piesa cumpărată de ultima operație `buy` (id determinist). */
  protected boughtItem(p: Profile) { return p.inventory.find(i => i.id === `shop:${p.charId}:${p.shopSeq}`); }
  summary() { return this.profile ? summaryOf(this.profile) : null; }
  rebornCheck(): RebornCheck | null { return this.profile ? rebornCheck(this.profile) : null; }

  protected setProfile(p: Profile) {
    this.profile = p;
    for (const f of [...this.changeFns]) { try { f(p); } catch (e) { console.error(e); } }
  }

  protected announce(n: RewardNotice) {
    if (this.announced.has(n.reward.id)) return;
    this.announced.add(n.reward.id);
    for (const f of [...this.rewardFns]) { try { f(n); } catch (e) { console.error(e); } }
  }

  abstract load(charId: string, name: string): Promise<Profile>;
  abstract ingest(msg: S2C): void;
  abstract equip(itemId: string): Promise<Profile>;
  abstract unequip(slot: ItemSlot): Promise<Profile>;
  abstract buy(baseId: string): Promise<OpOutcome>;
  abstract sell(itemId: string): Promise<OpOutcome>;
  abstract setSkills(skills: Partial<Record<SkillSlot, SkillId>>): Promise<OpOutcome>;
  abstract setEvolution(skill: SkillId, effect: EffectId | null): Promise<OpOutcome>;
  abstract claimChoice(rewardId: string, optionId: string): Promise<OpOutcome>;
  abstract setPursuit(dungeonId: string, base: string | null): Promise<OpOutcome>;
  abstract setPrefs(prefs: Partial<BotPrefs>): Promise<Profile>;
  abstract setName(name: string): Promise<Profile>;
  abstract setFastXp(on: boolean): Promise<Profile>;
  abstract reborn(rune: RuneId | null, requestId: string): Promise<{ profile: Profile; applied: boolean; error?: string }>;
}

// ───────────────────────────── profil la client (db / localStorage / memorie) ─────────────────────────────

/** Unde se citește / scrie profilul la client. */
export interface ProfileBackend {
  label: string;
  /** Profilul salvat (sau null). `charId` = identitatea locală, folosită doar dacă backend-ul are câte unul per personaj. */
  read(charId: string): Promise<unknown>;
  write(p: Profile): Promise<void>;
}

export class ClientProfileService extends BaseService {
  readonly authority = 'client' as const;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private backend: ProfileBackend) { super(); }

  get storageLabel() { return this.backend.label; }

  /** Operațiile se execută pe rând (o recompensă și un clic de echipare nu se pot suprascrie reciproc). */
  private queue<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.chain.then(fn, fn);
    this.chain = r.catch(() => {});
    return r;
  }

  load(charId: string, name: string): Promise<Profile> {
    return this.queue(async () => {
      let raw: unknown = null;
      try { raw = await this.backend.read(charId); } catch (e) { console.warn('profil: citire eșuată', e); }
      let p: Profile;
      if (raw && typeof raw === 'object' && typeof (raw as Profile).charId === 'string') p = normalizeProfile(raw as Profile);
      else {
        p = newProfile(charId, (name || 'Vânător').slice(0, 20));
        p.updatedAt = Date.now();
        await this.save(p);
      }
      this.setProfile(p);
      return p;
    });
  }

  private async save(p: Profile) {
    try { await this.backend.write(p); } catch (e) { console.warn('profil: salvare eșuată', e); }
  }

  private mutate(fn: (p: Profile) => Profile): Promise<Profile> {
    return this.queue(async () => {
      const p0 = this.profile;
      if (!p0) throw new Error('Profilul nu e încărcat.');
      const p = fn(p0);
      if (p !== p0) { await this.save(p); this.setProfile(p); }
      return this.profile!;
    });
  }

  /** Operație de profil validată cu aceeași funcție ca pe serverul Node (ops.ts). */
  private async runOp(op: string, args: Record<string, unknown>): Promise<OpOutcome> {
    let res: OpResult = { profile: this.profile!, applied: false, error: 'Profilul nu e încărcat.' };
    await this.mutate(p => { res = applyOp(p, op, args); return res.profile; });
    const profile = this.profile ?? res.profile;
    return this.outcome({ ...res, profile }, op === 'buy' ? { item: this.boughtItem(profile) } : {});
  }

  async equip(itemId: string) { return (await this.runOp('equip', { itemId })).profile; }
  async unequip(slot: ItemSlot) { return (await this.runOp('unequip', { slot })).profile; }
  buy(baseId: string) { return this.runOp('buy', { baseId }); }
  sell(itemId: string) { return this.runOp('sell', { itemId }); }
  setSkills(skills: Partial<Record<SkillSlot, SkillId>>) { return this.runOp('skills', { skills }); }
  setEvolution(skill: SkillId, effect: EffectId | null) { return this.runOp('evolution', { skill, effect }); }
  claimChoice(rewardId: string, optionId: string) { return this.runOp('choice', { rewardId, optionId }); }
  setPursuit(dungeonId: string, base: string | null) { return this.runOp('pursuit', { dungeonId, base }); }
  setPrefs(prefs: Partial<BotPrefs>) { return this.mutate(p => ({ ...structuredClone(p), botPrefs: sanitizePrefs({ ...p.botPrefs, ...prefs }, p.botPrefs), updatedAt: Date.now() })); }
  setName(name: string) { return this.mutate(p => (p.name === name ? p : { ...structuredClone(p), name: name.slice(0, 20), updatedAt: Date.now() })); }
  setFastXp(on: boolean) { return this.mutate(p => (p.fastXp === on ? p : { ...structuredClone(p), fastXp: on, updatedAt: Date.now() })); }

  reborn(rune: RuneId | null, requestId: string) {
    return this.queue(async () => {
      const p0 = this.profile;
      if (!p0) return { profile: newProfile('?', '?'), applied: false, error: 'Profilul nu e încărcat.' };
      if (p0.rebornRequests.includes(requestId)) return { profile: p0, applied: false };
      if (this.busy()) return { profile: p0, applied: false, error: 'Rebornul se face doar în refugiu, nu în timpul unei expediții.' };
      const r = reborn(p0, rune, requestId);
      if (r.applied) { await this.save(r.profile); this.setProfile(r.profile); }
      return r;
    });
  }

  /**
   * Mesajele serverului de partidă (profil la client): recompensa expediției (construită și aplicată aici, idempotent prin
   * `claimed`), piesa personală din expediție (`grant`) și notele de profil (magie descoperită / echipată în partidă).
   */
  ingest(msg: S2C) {
    if (msg.t === 'grant') {
      void this.mutate(p => grantItem(p, msg.id, msg.base, msg.rarity as Rarity).profile).catch(() => {});
      return;
    }
    if (msg.t === 'pnote') {
      if (msg.k === 'unlock' && msg.skill) void this.mutate(p => unlockSkill(p, msg.skill as SkillId).profile).catch(() => {});
      else if (msg.k === 'skills' && msg.skills) void this.mutate(p => applyOp(p, 'skills', { skills: msg.skills }).profile).catch(() => {});
      return;
    }
    if (msg.t !== 'reward') return;
    void this.queue(async () => {
      const p0 = this.profile;
      if (!p0) return;
      const run = sanitizeRun({ ...(msg.run ?? {}), kills: msg.run?.kills ?? msg.kills, victory: msg.victory });
      if (p0.claimed.includes(msg.id)) {
        // Deja aplicată (reconectare / reîncărcare): se anunță fără sărbătorire, doar dacă pagina n-a văzut-o încă.
        this.announce({ reward: buildReward(msg.id, p0, run), applied: false, levelsGained: 0 });
        return;
      }
      const reward = buildReward(msg.id, p0, run);
      const res = applyReward(p0, reward);
      await this.save(res.profile);
      this.setProfile(res.profile);
      this.announce({ reward, applied: res.applied, levelsGained: res.levelsGained, newEvolutions: res.newEvolutions });
    });
  }
}

/** localStorage: câte o cheie per personaj (salvat doar în acest browser). */
export function localBackend(label = 'doar acest browser'): ProfileBackend {
  const key = (id: string) => 'cdf_profile_' + id;
  const mem = new Map<string, string>();
  return {
    label,
    read: async charId => {
      let s: string | null = null;
      try { s = localStorage.getItem(key(charId)); } catch { s = mem.get(key(charId)) ?? null; }
      return s ? JSON.parse(s) : null;
    },
    write: async p => {
      const s = JSON.stringify(p);
      try { localStorage.setItem(key(p.charId), s); } catch { mem.set(key(p.charId), s); }
    },
  };
}

/** Doar în memorie (teste / fundalul ecranului de titlu). */
export function memoryBackend(label = 'temporar (nesalvat)'): ProfileBackend {
  const m = new Map<string, string>();
  return {
    label,
    read: async charId => { const s = m.get(charId); return s ? JSON.parse(s) : null; },
    write: async p => { m.set(p.charId, JSON.stringify(p)); },
  };
}

/** Forma (tolerantă) a capability-ului `db`: fie get/set pe cale, fie doc(cale).get/set. */
export interface DbLike {
  get?(path: string): Promise<unknown>;
  set?(path: string, value: unknown): Promise<unknown>;
  doc?(path: string): { get(): Promise<unknown>; set(value: unknown): Promise<unknown> };
}

const unwrap = (r: unknown): unknown => {
  if (!r || typeof r !== 'object') return r ?? null;
  const o = r as Record<string, unknown>;
  if ('charId' in o) return o;
  // API-ul real claude.ai (db.d.ts): DocumentSnapshot { exists, data(): Record | undefined }.
  if (typeof o.data === 'function') return o.exists === false ? null : unwrap((o.data as () => unknown)());
  for (const k of ['data', 'value', 'doc']) if (o[k] && typeof o[k] === 'object') return unwrap(o[k]);
  return null;
};

/** db-ul claude.ai: documentul privat `data/users/<userId>/profile`, cheia = DOAR contul (conține charId-ul). */
export function dbBackend(db: DbLike, userId: string, label = 'contul claude.ai'): ProfileBackend {
  const path = `data/users/${userId}/profile`;
  return {
    label,
    read: async () => unwrap(db.doc ? await db.doc(path).get() : await db.get!(path)),
    write: async p => { if (db.doc) await db.doc(path).set(p); else await db.set!(path, p); },
  };
}

// ───────────────────────────── profil pe serverul Node ─────────────────────────────

type Reply = { p: Profile | null; applied?: boolean; error?: string };

export class ServerProfileService extends BaseService {
  readonly authority = 'server' as const;
  readonly storageLabel = 'server';
  private t: ClientTransport | null = null;
  private connecting: Promise<ClientTransport> | null = null;
  private rq = 0;
  private waits = new Map<number, (r: Reply) => void>();
  private ident: { charId: string; name: string } | null = null;

  constructor(private connect: () => Promise<ClientTransport>) { super(); }

  private async conn(): Promise<ClientTransport> {
    if (this.t) return this.t;
    this.connecting ??= this.connect().then(t => {
      t.onMessage = m => this.ingest(m);
      t.onClose = () => { if (this.t === t) this.t = null; for (const w of this.waits.values()) w({ p: null, error: 'Legătura cu serverul s-a pierdut.' }); this.waits.clear(); };
      this.t = t;
      this.connecting = null;
      if (this.ident) t.send({ t: 'profile', op: 'load', ...this.ident });
      return t;
    }, e => { this.connecting = null; throw e; });
    return this.connecting;
  }

  private async call(op: string, args: Record<string, unknown>): Promise<Reply> {
    const t = await this.conn();
    const rq = ++this.rq;
    return new Promise<Reply>(resolve => {
      const timer = setTimeout(() => { this.waits.delete(rq); resolve({ p: null, error: 'Serverul nu a răspuns.' }); }, 8000);
      this.waits.set(rq, r => { clearTimeout(timer); resolve(r); });
      t.send({ t: 'profile', op, rq, ...args });
    });
  }

  private async op(op: string, args: Record<string, unknown>): Promise<Profile> {
    const r = await this.call(op, args);
    if (!r.p) throw new Error(r.error || 'Profilul nu e disponibil.');
    return r.p;
  }

  async load(charId: string, name: string): Promise<Profile> {
    this.ident = { charId, name };
    return this.op('load', { charId, name });
  }

  ingest(msg: S2C) {
    if (msg.t === 'profile') {
      if (msg.p && (!this.profile || msg.p.charId === this.profile.charId || msg.rq !== undefined)) this.setProfile(normalizeProfile(msg.p));
      if (msg.rq !== undefined) { const w = this.waits.get(msg.rq); this.waits.delete(msg.rq); w?.({ p: msg.p, applied: msg.applied, error: msg.error }); }
    } else if (msg.t === 'reward' && msg.notice) {
      if (msg.p) this.setProfile(normalizeProfile(msg.p));
      this.announce(msg.notice);
    }
  }

  /** Operație de profil: serverul o validează și o salvează; refuzul vine în `error`, fără excepție. */
  private async runOp(op: string, args: Record<string, unknown>): Promise<OpOutcome> {
    const r = await this.call(op, args);
    if (!r.p && !r.error) throw new Error('Profilul nu e disponibil.');
    const profile = r.p ? normalizeProfile(r.p) : this.profile!;
    return this.outcome({ profile, applied: !!r.applied, ...(r.error ? { error: r.error } : {}) }, op === 'buy' ? { item: this.boughtItem(profile) } : {});
  }

  async equip(itemId: string) { return (await this.runOp('equip', { itemId })).profile; }
  async unequip(slot: ItemSlot) { return (await this.runOp('unequip', { slot })).profile; }
  buy(baseId: string) { return this.runOp('buy', { baseId }); }
  sell(itemId: string) { return this.runOp('sell', { itemId }); }
  setSkills(skills: Partial<Record<SkillSlot, SkillId>>) { return this.runOp('skills', { skills }); }
  setEvolution(skill: SkillId, effect: EffectId | null) { return this.runOp('evolution', { skill, effect }); }
  claimChoice(rewardId: string, optionId: string) { return this.runOp('choice', { rewardId, optionId }); }
  setPursuit(dungeonId: string, base: string | null) { return this.runOp('pursuit', { dungeonId, base }); }
  setPrefs(prefs: Partial<BotPrefs>) { return this.op('prefs', { prefs: { ...(this.profile?.botPrefs ?? {}), ...prefs } }); }
  setName(name: string) { return this.op('name', { name }); }
  setFastXp(on: boolean) { return this.op('fastXp', { on }); }

  async reborn(rune: RuneId | null, requestId: string) {
    const r = await this.call('reborn', { rune, requestId });
    const profile = r.p ?? this.profile!;
    return { profile, applied: !!r.applied && !r.error, ...(r.error ? { error: r.error } : {}) };
  }

  close() { this.t?.close(); this.t = null; }
}

// ───────────────────────────── alegerea implementării ─────────────────────────────

type ClaudeLike = { use?: (n: string) => Promise<unknown> };

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>(r => setTimeout(() => r(null), ms))]);

/** db + user de la claude.ai (null dacă lipsesc). */
export async function claudeDbBackend(): Promise<ProfileBackend | null> {
  const c = (globalThis as unknown as { claude?: ClaudeLike }).claude;
  if (!c?.use) return null;
  const [db, user] = await Promise.all([withTimeout(c.use('db'), 8000), withTimeout(c.use('user'), 8000)]);
  if (!db || !user) return null;
  const u = user as { id?: () => Promise<string> | string };
  const id = typeof u.id === 'function' ? await withTimeout(Promise.resolve(u.id()), 8000) : null;
  if (!id) return null;
  return dbBackend(db as DbLike, String(id).replace(/[^A-Za-z0-9_.@-]/g, '_'));
}

/**
 * Serviciul de profil pentru rețeaua aleasă: ws → server Node; room → db-ul contului claude.ai (sau localStorage);
 * bc / fără rețea → localStorage.
 */
export async function createProfileService(net: { kind: string; url?: string } | null, wsConnect?: (url: string) => Promise<ClientTransport>): Promise<ProfileSink> {
  if (net?.kind === 'ws' && net.url && wsConnect) { const url = net.url; return new ServerProfileService(() => wsConnect(url)); }
  if (net?.kind === 'room') {
    const b = await claudeDbBackend().catch(() => null);
    if (b) return new ClientProfileService(b);
  }
  return new ClientProfileService(localBackend());
}

/** `?xp=fast` în URL activează modul de test cu XP accelerat în profil. */
export async function applyUrlFlags(s: ProfileService): Promise<void> {
  try {
    if (new URLSearchParams(location.search).get('xp') === 'fast' && s.profile && !s.profile.fastXp) await s.setFastXp(true);
  } catch { /* fără URL (teste) */ }
}
