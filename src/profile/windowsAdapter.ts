// Adaptorul WindowsBackend ← ProfileService + progression (Nexus). Ferestrele din src/ui/windows.ts lucrează pe contractul
// local WindowsBackend (src/ui/windows-types.ts); aici îl traducem în Profile v2 și în operațiile ProfileService.
// Nu conține reguli: totul vine din progression.ts / gear.ts / ops (aceleași funcții ca pe server).
import { DUNGEONS as UI_DUNGEONS, type DungeonId, type ExpeditionRequest, type UiChoice, type UiCompareLine, type UiItem, type UiLootEntry, type UiPrefs, type UiProfile, type UiRebornInfo, type UiResult, type UiShopOffer, type WindowsBackend } from '../ui/windows-types';
import { DUNGEONS as SIM_DUNGEONS } from '../sim/dungeon/registry';
import type { EffectId, SkillId } from '../sim/types';
import type { ProfileService, OpOutcome } from './service';
import {
  DUNGEON_INFO, MASTERY_THRESHOLDS, PITY_N, PROGRESSION, baseById, canStart, compareItem, formatStat, makeItem, rebornCheck, sellPrice, shopList, xpToNext,
  type Item, type Profile,
} from './progression';

const SKILLS: SkillId[] = ['bolt', 'seal', 'nova', 'storm'];

/** Textele dungeonurilor vin din definițiile lui Nyx (DungeonDef.info), nu din copia statică a ferestrelor. */
function syncDungeonTexts() {
  for (const id of Object.keys(UI_DUNGEONS) as DungeonId[]) {
    const info = SIM_DUNGEONS[id]?.info; const ui = UI_DUNGEONS[id];
    if (!info || !ui) continue;
    ui.name = info.name; ui.blurb = info.desc; ui.mechanic = info.special;
    ui.veteran = { change: info.veteran.desc, reward: info.veteran.reward };
  }
}

export const toUiItem = (it: Item): UiItem => ({
  id: it.id, base: it.base, name: it.name, slot: it.slot, rarity: it.rarity, levelReq: it.levelReq, desc: it.desc, stats: it.stats, effect: it.stats.effects?.[0],
});
const res = (o: OpOutcome): UiResult => ({ ok: o.applied || !o.error, ...(o.error ? { error: o.error } : {}) });

export class ProfileWindowsAdapter implements WindowsBackend {
  /** Runa de la altar în expediția curentă (GameScene o citește din world). */
  altarRune: () => EffectId | null = () => null;
  private last: { dungeon: DungeonId; difficulty: 'normal' | 'veteran'; count: number } | undefined;

  constructor(private svc: ProfileService) { syncDungeonTexts(); }

  get storageLabel() { return this.svc.storageLabel; }
  private get p(): Profile | null { return this.svc.profile; }
  onChange(cb: () => void) { return this.svc.onChange(() => cb()); }

  view(): UiProfile | null {
    const p = this.p; if (!p) return null;
    const mastery = {} as UiProfile['mastery'];
    for (const s of SKILLS) mastery[s] = { points: Math.round(p.mastery[s] ?? 0), thresholds: [MASTERY_THRESHOLDS[0], MASTERY_THRESHOLDS[1]] };
    const dungeons = {} as UiProfile['dungeons'];
    for (const id of Object.keys(DUNGEON_INFO) as DungeonId[]) {
      dungeons[id] = { unlocked: canStart(p, id, 'normal').ok, wins: Object.values(p.dungeonVictories[id] ?? {}).reduce((a: number, b) => a + (b ?? 0), 0) };
    }
    const gear = p.choices.find(c => !c.picked && c.kind === 'gear' && c.options.length === 2 && c.options.every(o => o.item));
    const pendingChoice: UiChoice | null = gear ? { id: gear.id, title: gear.title, options: [toUiItem(gear.options[0].item!), toUiItem(gear.options[1].item!)] } : null;
    const mg = p.choices.find(c => !c.picked && c.kind === 'magic');
    const pendingMagic = mg ? { id: mg.id, title: mg.title, options: mg.options.map(o => ({ id: o.id, label: o.label, desc: o.desc })) } : null;
    const pr = p.botPrefs;
    const lr = p.stats.lastRun;
    return {
      name: p.name, level: p.level, xp: p.xp, xpNext: xpToNext(p.level), bronze: p.bronze, rebirths: p.rebirths, maxRebirths: PROGRESSION.maxRebirths,
      ascensionBossWins: p.ascensionBossWins, totalBossWins: p.totalBossWins,
      inventory: p.inventory.map(toUiItem), equipped: { ...p.equipped }, skills: { ...p.skills }, unlockedSkills: [...p.unlockedSkills],
      evolutions: { ...p.evolutions }, mastery, permanentRunes: [...p.permanentRunes], altarRune: this.altarRune(), dungeons,
      pursuit: { base: p.pursuit?.base ?? null, progress: p.pursuit?.pity ?? 0, need: PITY_N }, pendingChoice,
      pendingMagic, evolutionsUnlocked: structuredClone(p.evolutionsUnlocked ?? {}),
      prefs: { branch: pr.branch ?? 'elite', novaReserve: pr.novaReserve ?? true, storm: pr.storm ?? 'groups' },
      lastRun: this.last ?? (lr ? { dungeon: lr.dungeonId as DungeonId, difficulty: lr.difficulty as 'normal' | 'veteran', count: 1 } : undefined),
    };
  }

  compare(item: UiItem): UiCompareLine[] {
    const p = this.p; if (!p) return [];
    const it = p.inventory.find(i => i.id === item.id) ?? makeItem(item.base, item.rarity, item.id);
    const c = compareItem(p, { ...it, stats: item.stats, levelReq: item.levelReq });
    const row = (d: { label: string; before: number; after: number; unit: 's' | '%' | 'hp' | 'dmg' | ''; gain: boolean }): UiCompareLine =>
      ({ label: d.label, before: formatStat(d.before, d.unit), after: formatStat(d.after, d.unit), dir: d.gain ? 'up' : 'down' });
    return [
      ...c.gains.map(row), ...c.losses.map(row),
      ...c.effectsGained.map(e => ({ label: e.name, before: '—', after: 'activ', dir: 'up' as const })),
      ...c.effectsLost.map(e => ({ label: e.name, before: 'activ', after: '—', dir: 'down' as const })),
    ];
  }

  async equip(itemId: string) { const before = this.p; const p = await this.svc.equip(itemId); return { ok: !!p, ...(p === before && !before?.inventory.some(i => i.id === itemId) ? { error: 'Nu ai această piesă.' } : {}) }; }
  async unequip(slot: Parameters<WindowsBackend['unequip']>[0]) { await this.svc.unequip(slot); return { ok: true }; }
  shopStock(): UiShopOffer[] { return shopList().map(s => ({ item: toUiItem(makeItem(s.base, 'comun', `stock:${s.base}`)), price: s.price })); }
  sellPrice(item: UiItem) { const it = this.p?.inventory.find(i => i.id === item.id); return it ? sellPrice(it) : sellPrice({ ...makeItem(item.base, item.rarity, item.id) }); }
  async buy(base: string) { return res(await this.svc.buy(base)); }
  async sell(itemId: string) { return res(await this.svc.sell(itemId)); }
  async setSkills(q: SkillId, e: SkillId) { return res(await this.svc.setSkills({ q, e })); }
  async setEvolution(skill: SkillId, effect: EffectId | null) { return res(await this.svc.setEvolution(skill, effect)); }
  async setPursuit(base: string | null): Promise<UiResult> {
    if (base === null) { const cur = this.p?.pursuit; return res(await this.svc.setPursuit(cur?.dungeonId ?? 'foundry', null)); }
    const d = Object.values(DUNGEON_INFO).find(x => x.table.includes(base));
    if (!d) return { ok: false, error: 'Piesa nu poate pica în niciun dungeon.' };
    return res(await this.svc.setPursuit(d.id, base));
  }
  dungeonLoot(d: DungeonId, diff: 'normal' | 'veteran'): UiLootEntry[] {
    return (DUNGEON_INFO[d]?.table ?? []).map(b => {
      const base = baseById(b)!;
      return { base: b, name: base.name, slot: base.slot, rarity: diff === 'veteran' ? 'rar' as const : 'comun' as const, ...(DUNGEON_INFO[d].firstWinBase === b ? { note: 'garantată la prima victorie' } : {}) };
    });
  }
  /** Doar validează (deblocări); pornirea efectivă o face GameScene (onStartExpedition → svc.startExpedition). */
  async startExpedition(req: ExpeditionRequest): Promise<UiResult> {
    const p = this.p; if (!p) return { ok: false, error: 'Profilul nu e încărcat.' };
    const c = canStart(p, req.dungeon, req.difficulty);
    if (c.ok) this.last = { dungeon: req.dungeon, difficulty: req.difficulty, count: req.count };
    return c.ok ? { ok: true } : { ok: false, error: c.error };
  }
  async setPrefs(prefs: Partial<UiPrefs>) { await this.svc.setPrefs(prefs); return { ok: true }; }
  async claimChoice(choiceId: string, itemId: string) { return res(await this.svc.claimChoice(choiceId, itemId)); }
  rebornCheck(): UiRebornInfo | null { const p = this.p; if (!p) return null; const r = rebornCheck(p); return { ok: r.ok, reasons: r.reasons, runeChoices: r.runeChoices, preview: r.preview }; }
  reborn(rune: EffectId | null, requestId: string) { return this.svc.reborn(rune as never, requestId).then(r => ({ applied: r.applied, error: r.error })); }
}
