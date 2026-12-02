// Refugiul (Iris): profilul personajului, inventar cu comparare, automatizare, reborn cu confirmare. Tot textul în română.
// Citește și modifică profilul DOAR prin ProfileService (contractul lui Nexus); regulile vin din progression.ts.
import { CFG } from '../sim/config';
import { PROGRESSION, RUNE_NAMES, gearStats, itemActive, rebornCheck, xpToNext, type Item, type ItemSlot, type Profile, type Rarity } from '../profile/progression';
import type { ProfileService, RewardNotice } from '../profile/service';
import type { BotPrefs, RuneId } from '../sim/types';

export interface RefugeCallbacks {
  onClose: () => void;
  /** Propune o serie de N expediții (1–10); doar dacă există o partidă în care are sens. */
  onProposeSeries?: (n: number) => void;
}

export const RARITY_COLOR: Record<Rarity, string> = { comun: '#cdbfa8', rar: '#6fb8ff', legendar: '#ffc640' };
export const RARITY_LABEL: Record<Rarity, string> = { comun: 'comun', rar: 'rar', legendar: 'legendar' };
const SLOT_LABEL: Record<ItemSlot, string> = { talisman: 'Talisman', ring: 'Inel', weapon: 'Armă', helm: 'Coif', armor: 'Armură', boots: 'Bocanci' };

export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function newRequestId(): string {
  try { if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID(); } catch { /* context nesigur */ }
  return 'rq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

const sec = (x: number) => x.toFixed(2).replace(/0$/, '') + ' s';

/** Valorile observabile în luptă pentru un set de bonusuri (valorile de bază din CFG × multiplicatorii din gearStats). */
function statRows(g: ReturnType<typeof gearStats>): { key: string; label: string; v: number; fmt: (x: number) => string }[] {
  return [
    { key: 'seal', label: 'Sigiliu: durată', v: CFG.skills.seal.duration * g.sealDurationMul, fmt: sec },
    { key: 'bolt', label: 'Fulger: reîncărcare', v: CFG.skills.bolt.cd * g.boltCdMul, fmt: sec },
    { key: 'spear', label: 'Daune sulița', v: g.spearDamageMul * 100, fmt: x => Math.round(x) + '%' },
    { key: 'hp', label: 'Viață maximă', v: CFG.hero.maxHp + g.maxHpBonus, fmt: x => String(Math.round(x)) },
  ];
}

/** Ce se schimbă dacă echipezi obiectul: calculat din gearStats înainte / după (cu nivelul actual). */
export function compareHtml(p: Profile, it: Item): string {
  if (p.equipped[it.slot] === it.id) return '<div class="small">Echipat acum.</div>';
  const before = statRows(gearStats(p));
  const after = statRows(gearStats({ ...p, equipped: { ...p.equipped, [it.slot]: it.id } }));
  const diffs = before.map((b, i) => ({ b, a: after[i] })).filter(x => Math.abs(x.a.v - x.b.v) > 1e-6);
  let out = diffs.map(({ b, a }) => `<div class="dl ${a.v === b.v ? '' : (b.key === 'bolt' ? a.v < b.v : a.v > b.v) ? 'up' : 'down'}">${b.label}: <b>${b.fmt(b.v)}</b> → <b>${a.fmt(a.v)}</b></div>`).join('');
  if (!itemActive(p, it)) {
    const lv = gearStats({ ...p, level: it.levelReq, equipped: { ...p.equipped, [it.slot]: it.id } });
    const w = statRows(lv).filter((r, i) => Math.abs(r.v - before[i].v) > 1e-6).map(r => r.label.toLowerCase());
    out += `<div class="warnt">Inactiv până la nivelul ${it.levelReq} (ești la ${p.level}) — nu va da bonus acum${w.length ? `; de la nivelul ${it.levelReq} schimbă: ${w.join(', ')}` : ''}.</div>`;
  } else if (!diffs.length) out += '<div class="small">Nicio schimbare a cifrelor.</div>';
  const cur = p.inventory.find(i => i.id === p.equipped[it.slot]);
  return `<div class="small">${cur ? `Ar înlocui: ${esc(cur.name)}` : `Slotul ${SLOT_LABEL[it.slot].toLowerCase()} e gol`}</div>${out}`;
}

/** Un rând de obiect (nume colorat după raritate, efect, cerință de nivel). */
export function itemLine(it: Item, level?: number): string {
  const inactive = level !== undefined && it.levelReq > level;
  return `<span class="it-name" style="color:${RARITY_COLOR[it.rarity]}">${esc(it.name)}</span> <span class="small">(${RARITY_LABEL[it.rarity]})</span> — ${esc(it.desc)}${inactive ? ` <span class="warnt">inactiv până la nivelul ${it.levelReq}</span>` : it.levelReq > 1 ? ` <span class="small">cere nivelul ${it.levelReq}</span>` : ''}`;
}

export function rewardHtml(n: RewardNotice, p?: Profile | null): string {
  const level = p?.level;
  const r = n.reward;
  if (!n.applied) return `<div class="reward done"><div class="rh">Recompensa a fost deja primită</div><div class="small">Nimic nou de adăugat în profil.</div></div>`;
  const items = r.items.length
    ? r.items.map(it => {
      const mine = p?.inventory.find(i => i.id === it.id);
      const eq = !!p && p.equipped[it.slot] === it.id;
      const cmp = p && mine ? `<div class="rc">${eq ? '<span class="eqd">Echipat.</span> ' : ''}${compareHtml(p, it)}${eq ? '' : `<button data-equip="${esc(it.id)}">Echipează</button>`}</div>` : '';
      return `<div class="ritem" style="border-color:${RARITY_COLOR[it.rarity]}">${itemLine(it, level)}${cmp}</div>`;
    }).join('')
    : '<div class="small">Niciun obiect de data aceasta.</div>';
  return `<div class="reward"><div class="rh">Prada ta</div>
    <div class="rxp">+${r.xp} XP${(r as { bronze?: number }).bronze ? ` · +${(r as { bronze?: number }).bronze} bronz` : ''}${n.levelsGained > 0 ? ` <span class="lvup">Nivel nou${n.levelsGained > 1 ? ` (+${n.levelsGained})` : ''}!</span>` : ''}</div>
    ${items}</div>`;
}

const TARGETS: [BotPrefs['target'], string][] = [['nearest', 'Cel mai apropiat'], ['weakest', 'Cel mai slab'], ['ranged', 'Trăgătorii întâi']];
const SPELLS: [BotPrefs['spell'], string][] = [['bolt', 'Fulger (Q)'], ['seal', 'Sigiliu (E)'], ['both', 'Amândouă']];
const MODS: [BotPrefs['mod'], string][] = [['split_hook', 'Cârlig despicat'], ['ember_chain', 'Jar pe lanț']];

const CSS = `
#refuge { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; pointer-events: auto; z-index: 8;
  background: radial-gradient(ellipse at center, rgba(14,8,5,.8), rgba(4,2,1,.96)); font-family: Georgia, serif; color: #eadbc8; }
#refuge .rf { width: min(1180px, 96vw); max-height: 94vh; overflow: auto; padding: 16px 20px; box-sizing: border-box; background: rgba(12,8,6,.94); border: 1px solid rgba(184,116,42,.6); border-radius: 4px; box-shadow: 0 0 40px rgba(0,0,0,.8); }
#refuge .rf { position: relative; background-image: linear-gradient(rgba(255,140,40,.05), rgba(0,0,0,0) 30%), repeating-linear-gradient(0deg, rgba(0,0,0,.18) 0 2px, rgba(0,0,0,0) 2px 38px); }
#refuge .bellw { position: absolute; right: 22px; top: 52px; width: 190px; opacity: .1; pointer-events: none; filter: drop-shadow(0 0 20px #ff8a2a); }
#refuge .rf-head { position: relative; display: flex; align-items: baseline; justify-content: flex-start; gap: 24px; }
#refuge h2 { margin: 0; font-size: 26px; letter-spacing: .14em; text-transform: uppercase; font-weight: normal; color: #ffd9a0; }
#refuge h3 { margin: 0 0 8px; font-size: 12px; letter-spacing: .16em; text-transform: uppercase; font-weight: normal; color: #b8742a; border-bottom: 1px solid #3a2c22; padding-bottom: 4px; }
#refuge .cols { display: grid; grid-template-columns: 1.1fr 1.3fr 1fr; gap: 16px; margin-top: 12px; }
#refuge .sec { background: rgba(26,18,13,.7); border: 1px solid #3a2c22; border-radius: 3px; padding: 10px 12px; margin-bottom: 12px; }
#refuge .small { color: #a8967f; font-size: 12px; }
#refuge .nm { font-size: 20px; color: #fff1d6; }
#refuge .xpbar { position: relative; height: 14px; background: #1b1411; border: 1px solid #000; border-radius: 2px; margin: 6px 0 4px; overflow: hidden; }
#refuge .xpbar i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(#ffd27a, #b8742a); }
#refuge .kv { display: flex; justify-content: space-between; font-size: 14px; padding: 2px 0; }
#refuge .kv b { color: #ffd27a; font-weight: normal; }
#refuge .rune { display: inline-block; margin: 2px 4px 2px 0; padding: 1px 8px; font-size: 12px; border: 1px solid rgba(255,210,122,.7); color: #ffe9a0; border-radius: 2px; background: #1b1411; }
#refuge .inv { display: flex; flex-direction: column; gap: 4px; max-height: 270px; overflow: auto; }
#refuge .inv button.itm { pointer-events: auto; text-align: left; font: inherit; font-size: 13px; padding: 5px 8px; color: #eadbc8; background: #1b1411; border: 1px solid #3a2c22; border-left-width: 4px; border-radius: 2px; cursor: pointer; }
#refuge .inv button.itm:hover, #refuge .inv button.itm.sel { background: #2a1f18; border-color: #b8742a; }
#refuge .inv button.itm.eq::after { content: ' • echipat'; color: #6dff8a; font-size: 11px; }
#refuge .inv button.itm.off { opacity: .6; }
#refuge .slots { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
#refuge .slot { padding: 6px 8px; border: 1px dashed #6a4a30; border-radius: 3px; min-height: 52px; font-size: 13px; }
#refuge .cmp { font-size: 13px; line-height: 1.5; min-height: 118px; }
#refuge .cmp .c { padding: 5px 8px; border-left: 3px solid #3a2c22; margin: 4px 0; background: #17100c; }
#refuge .cmp .c.new { border-left-color: #4fe3ff; }
#refuge .warnt { color: #ff9a5a; font-size: 12px; }
#refuge .it-name { font-size: 14px; }
#refuge button.rb { pointer-events: auto; font: inherit; font-size: 13px; padding: 5px 12px; margin: 4px 6px 0 0; color: #ffe2b0; background: linear-gradient(#5a3418, #3a2010); border: 1px solid #ffa23a; border-radius: 3px; cursor: pointer; }
#refuge button.rb:hover:not(:disabled) { background: linear-gradient(#7a4620, #4a2a14); }
#refuge button.rb:disabled { opacity: .45; cursor: default; }
#refuge button.rb.ghost { background: transparent; border-color: #6a4a30; color: #d9c2a0; }
#refuge button.rb.warn { border-color: #ff6a80; }
#refuge label.f { display: block; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: #a8967f; margin: 8px 0 3px; }
#refuge select { pointer-events: auto; width: 100%; font: inherit; font-size: 14px; padding: 5px 6px; color: #ffe2b0; background: #1b1411; border: 1px solid #6a4a30; border-radius: 2px; }
#refuge .chk { display: flex; gap: 8px; align-items: center; font-size: 13px; margin-top: 10px; cursor: pointer; pointer-events: auto; }
#refuge .reasons { color: #ffb0a0; font-size: 13px; line-height: 1.5; margin: 4px 0 0; padding-left: 18px; }
#refuge .confirm { margin-top: 8px; padding: 10px 12px; border: 1px solid #ff6a80; background: rgba(40,10,14,.7); border-radius: 3px; }
#refuge .confirm ol { margin: 6px 0 8px; padding-left: 20px; font-size: 13px; line-height: 1.55; }
#refuge .runepick { display: flex; gap: 8px; flex-wrap: wrap; margin: 6px 0; }
#refuge .runepick button { pointer-events: auto; font: inherit; font-size: 13px; padding: 6px 10px; color: #eadbc8; background: #1b1411; border: 1px solid #6a4a30; border-radius: 3px; cursor: pointer; }
#refuge .runepick button.sel { border-color: #ffd24a; background: #3a2a10; color: #fff1d6; }
#refuge .res { margin-top: 8px; font-size: 14px; }
#refuge .res.ok { color: #9ff4ff; } #refuge .res.err { color: #ff8a9a; }
#refuge .series { display: flex; gap: 6px; align-items: center; }
#refuge .series select { width: 70px; }
.dl { font-size: 15px; color: #eadbc8; padding: 1px 0; } .dl b { font-weight: normal; color: #fff1d6; } .dl.up b:last-child { color: #6dff8a; } .dl.down b:last-child { color: #ff8a9a; }
.reward .rc { margin: 4px 0 2px 11px; padding: 4px 8px; border-left: 1px dashed #6a4a30; font-size: 13px; }
.reward .rc button { pointer-events: auto; font: inherit; font-size: 13px; padding: 4px 12px; margin-top: 4px; color: #ffe2b0; background: linear-gradient(#5a3418, #3a2010); border: 1px solid #ffa23a; border-radius: 3px; cursor: pointer; }
.reward .eqd { color: #6dff8a; font-size: 13px; }
.reward { margin: 14px auto 0; max-width: 560px; text-align: left; padding: 10px 14px; border: 1px solid rgba(255,210,122,.6); background: rgba(40,28,12,.55); border-radius: 3px; }
.reward.done { border-color: #3a2c22; background: rgba(20,14,10,.6); text-align: center; }
.reward .rh { font-size: 12px; letter-spacing: .16em; text-transform: uppercase; color: #ffd27a; margin-bottom: 4px; }
.reward .rxp { font-size: 22px; color: #fff1d6; margin-bottom: 6px; }
.reward .lvup { color: #6dff8a; font-size: 16px; margin-left: 8px; }
.reward .ritem { font-size: 14px; line-height: 1.45; padding: 4px 8px; margin: 4px 0; border-left: 3px solid; background: rgba(0,0,0,.25); }
.reward .warnt { color: #ff9a5a; font-size: 12px; } .reward .small { color: #a8967f; font-size: 12px; }
`;

export class Refuge {
  private root: HTMLElement;
  private opened = false;
  private selected: string | null = null;
  private hover: string | null = null;
  private confirming = false;
  private requestId = '';
  private submitted = false;
  private result: { ok: boolean; text: string } | null = null;
  private rune: RuneId | null = null;
  private seriesN = 3;
  private off: () => void;

  constructor(private svc: ProfileService, private cb: RefugeCallbacks) {
    if (!document.getElementById('refuge-css')) {
      const st = document.createElement('style'); st.id = 'refuge-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    this.root = document.createElement('div');
    this.root.id = 'refuge';
    (document.getElementById('ui') ?? document.body).appendChild(this.root);
    // Tastele tastate aici nu ajung la controlul jocului.
    for (const t of ['keydown', 'keyup']) this.root.addEventListener(t, e => { if ((e as KeyboardEvent).code !== 'Escape') e.stopPropagation(); });
    this.root.addEventListener('click', e => this.onClick(e));
    this.root.addEventListener('change', e => this.onChange(e));
    this.root.addEventListener('mouseover', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-item]');
      if (b && this.hover !== b.dataset.item) { this.hover = b.dataset.item!; this.renderCompare(); }
    });
    window.addEventListener('keydown', e => { if (this.opened && e.code === 'Escape') this.close(); });
    this.off = svc.onChange(() => { if (this.opened) this.render(); });
  }

  get isOpen() { return this.opened; }

  open() {
    this.opened = true; this.confirming = false; this.result = null; this.submitted = false;
    this.root.style.display = 'flex';
    this.render();
    // Profilul poate să nu fie încărcat încă; onChange redesenează.
  }

  close() { if (!this.opened) return; this.opened = false; this.root.style.display = 'none'; this.cb.onClose(); }

  destroy() { this.off(); this.root.remove(); }

  private p(): Profile | null { return this.svc.profile; }

  private render() {
    const p = this.p();
    if (!p) { this.root.innerHTML = `<div class="rf"><h2>Refugiul</h2><div class="small" style="margin-top:10px">Se încarcă profilul…</div></div>`; return; }
    const need = xpToNext(p.level), maxed = p.level >= PROGRESSION.maxLevel;
    const eq = (slot: ItemSlot) => p.inventory.find(i => i.id === p.equipped[slot]);
    const slotHtml = (slot: ItemSlot) => { const it = eq(slot); return `<div class="slot"><div class="small">${SLOT_LABEL[slot]}</div>${it ? `${itemLine(it, p.level)}<br><button class="rb ghost" data-act="unequip" data-slot="${slot}">Scoate</button>` : '<span class="small">gol</span>'}</div>`; };
    const sorted = [...p.inventory].sort((a, b) => a.slot.localeCompare(b.slot) || ['legendar', 'rar', 'comun'].indexOf(a.rarity) - ['legendar', 'rar', 'comun'].indexOf(b.rarity));
    const inv = sorted.length ? sorted.map(it => `<button class="itm${p.equipped[it.slot] === it.id ? ' eq' : ''}${itemActive(p, it) ? '' : ' off'}${this.selected === it.id ? ' sel' : ''}" data-item="${esc(it.id)}" style="border-left-color:${RARITY_COLOR[it.rarity]}">${esc(SLOT_LABEL[it.slot])}: ${itemLine(it, p.level)}</button>`).join('')
      : '<div class="small">Inventarul e gol. Învinge-l pe Turnător ca să primești pradă.</div>';
    const pr = p.botPrefs;
    const sel = (key: keyof BotPrefs, opts: [string, string][]) => `<select data-pref="${key}">${opts.map(([v, l]) => `<option value="${v}"${pr[key] === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    this.root.innerHTML = `<div class="rf">
      <svg class="bellw" viewBox="0 0 200 240"><defs><linearGradient id="bz" x1="0" x2="1"><stop offset="0" stop-color="#7a4a1a"/><stop offset=".5" stop-color="#ffa23a"/><stop offset="1" stop-color="#5a3010"/></linearGradient></defs><path d="M100 10 c-10 0 -14 8 -14 16 c-30 10 -50 40 -52 90 c-1 30 -10 50 -24 64 h180 c-14 -14 -23 -34 -24 -64 c-2 -50 -22 -80 -52 -90 c0 -8 -4 -16 -14 -16z" fill="url(#bz)"/><path d="M104 40 L96 86 L112 112 L92 150 L104 196" stroke="#0a0604" stroke-width="5" fill="none" stroke-linejoin="round"/><ellipse cx="100" cy="196" rx="86" ry="10" fill="#0a0604" opacity=".6"/></svg>
      <div class="rf-head"><h2>Refugiul</h2><button class="rb ghost" data-act="close">Înapoi (Esc)</button></div>
      <div class="cols">
        <div>
          <div class="sec"><h3>Personaj</h3>
            <div class="nm">${esc(p.name)}</div>
            <div class="kv"><span>Nivel</span><b>${p.level}${maxed ? ' (maxim)' : ''}</b></div>
            <div class="xpbar"><i style="width:${maxed ? 100 : Math.min(100, p.xp / need * 100)}%"></i></div>
            <div class="small">${maxed ? 'Nivel maxim atins' : `${p.xp} / ${need} XP`}</div>
            <div class="kv"><span>Rebornuri</span><b>${p.rebirths} / ${PROGRESSION.maxRebirths}</b></div>
            <div class="kv"><span>Victorii contra Turnătorului (ascensiunea curentă)</span><b>${p.ascensionBossWins}</b></div>
            <div class="kv"><span>Victorii în total</span><b>${p.totalBossWins}</b></div>
            <div style="margin-top:6px"><div class="small">Rune permanente</div>${p.permanentRunes.length ? p.permanentRunes.map(r => `<span class="rune">${RUNE_NAMES[r]}</span>`).join('') : '<span class="small">niciuna încă</span>'}</div>
            <div class="small" style="margin-top:8px">Salvat în: <b style="color:#cdf8ff;font-weight:normal">${esc(this.svc.storageLabel)}</b></div>
          </div>
          ${this.cb.onProposeSeries ? `<div class="sec"><h3>Serie de expediții</h3><div class="small">Câte expediții la rând? În duo trebuie să accepte și prietenul.</div>
            <div class="series"><select data-series>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}"${this.seriesN === i + 1 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select><button class="rb" data-act="series">Propune seria</button></div></div>` : ''}
        </div>
        <div>
          <div class="sec"><h3>Echipament</h3>
            <div class="slots">${slotHtml('talisman')}${slotHtml('ring')}</div>
            <div class="inv">${inv}</div>
          </div>
          <div class="sec"><h3>Comparare</h3><div class="cmp" id="rf-cmp"></div></div>
        </div>
        <div>
          <div class="sec"><h3>Automatizare</h3>
            <div class="small">Cum joacă personajul tău când e pe auto-luptă / auto-dungeon.</div>
            <label class="f">Prioritatea țintelor</label>${sel('target', TARGETS)}
            <label class="f">Magia preferată</label>${sel('spell', SPELLS)}
            <label class="f">Runa dorită la altar</label>${sel('rune', (['chain_bolt', 'explosive_seal'] as RuneId[]).map(r => [r, RUNE_NAMES[r]] as [string, string]))}
            <label class="f">Modificarea suliței</label>${sel('mod', MODS)}
            <label class="chk"><input type="checkbox" data-fast ${p.fastXp ? 'checked' : ''}> XP accelerat (test) — ×${PROGRESSION.fastXpMul}</label>
          </div>
          <div class="sec"><h3>Reborn</h3>${this.rebornHtml(p)}</div>
        </div>
      </div></div>`;
    this.renderCompare();
  }

  private rebornHtml(p: Profile): string {
    const chk = rebornCheck(p);
    if (this.confirming && !this.result?.ok) {
      const choices = chk.runeChoices;
      if (this.rune === null || !choices.includes(this.rune)) this.rune = choices.length === 1 ? choices[0] : null;
      const pick = choices.length === 2
        ? `<div class="small">Alege runa permanentă:</div><div class="runepick">${choices.map(r => `<button data-rune="${r}" class="${this.rune === r ? 'sel' : ''}">${RUNE_NAMES[r]}</button>`).join('')}</div>`
        : choices.length === 1 ? `<div class="small">Deblochezi permanent runa: <span class="rune">${RUNE_NAMES[choices[0]]}</span></div>` : '';
      const can = !this.submitted && chk.ok && (choices.length < 2 || this.rune !== null);
      return `<div class="confirm"><b>Ești sigur? Rebornul nu se poate anula.</b>
        <ol>${chk.preview.map(l => `<li>${esc(l)}</li>`).join('')}</ol>${pick}
        <button class="rb warn" data-act="confirm"${can ? '' : ' disabled'}>${this.submitted ? 'Se trimite…' : 'Confirmă rebornul'}</button>
        <button class="rb ghost" data-act="cancel"${this.submitted ? ' disabled' : ''}>Renunț</button>
        ${this.result ? `<div class="res err">${esc(this.result.text)}</div>` : ''}</div>`;
    }
    const res = this.result ? `<div class="res ${this.result.ok ? 'ok' : 'err'}">${esc(this.result.text)}</div>` : '';
    if (!chk.ok) return `<div class="small">Rebornul nu e disponibil încă:</div><ul class="reasons">${chk.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>${res}`;
    return `<div class="small">Poți renaște: revii la nivelul 1 și câștigi o rună permanentă. Doar tu decizi când.</div><button class="rb" data-act="reborn">Reborn…</button>${res}`;
  }

  private renderCompare() {
    const box = this.root.querySelector<HTMLElement>('#rf-cmp'); const p = this.p();
    if (!box || !p) return;
    const id = this.hover ?? this.selected;
    const it = id ? p.inventory.find(i => i.id === id) : undefined;
    if (!it) { box.innerHTML = '<div class="small">Treci cu mouse-ul peste un obiect (sau alege-l) ca să-l compari cu cel echipat în același slot.</div>'; return; }
    const cur = p.inventory.find(i => i.id === p.equipped[it.slot]);
    const isEq = cur?.id === it.id;
        box.innerHTML = `<div class="c new"><div class="small">${isEq ? 'Echipat acum' : 'Obiect ales'} — ${SLOT_LABEL[it.slot]}</div>${itemLine(it, p.level)}</div>
      <div class="c">${compareHtml(p, it)}</div>
      ${isEq ? '' : `<div class="c"><div class="small">Echipat acum în slotul „${SLOT_LABEL[it.slot].toLowerCase()}”</div>${cur ? itemLine(cur, p.level) : '<span class="small">slot gol — nu ai niciun efect aici</span>'}</div>`}
      ${isEq ? `<button class="rb ghost" data-act="unequip" data-slot="${it.slot}">Scoate</button>` : `<button class="rb" data-act="equip" data-id="${esc(it.id)}">Echipează</button>`}`;
  }

  private onClick(e: Event) {
    const t = e.target as HTMLElement;
    const itm = t.closest<HTMLElement>('button.itm');
    if (itm) { this.selected = itm.dataset.item!; this.hover = null; this.render(); return; }
    const rune = t.closest<HTMLElement>('[data-rune]');
    if (rune) { this.rune = rune.dataset.rune as RuneId; this.render(); return; }
    const b = t.closest<HTMLElement>('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'close': this.close(); break;
      case 'equip': void this.svc.equip(b.dataset.id!); break;
      case 'unequip': void this.svc.unequip(b.dataset.slot as ItemSlot); break;
      case 'series': this.cb.onProposeSeries?.(this.seriesN); this.close(); break;
      case 'reborn': this.confirming = true; this.requestId = newRequestId(); this.submitted = false; this.result = null; this.rune = null; this.render(); break;
      case 'cancel': this.confirming = false; this.render(); break;
      case 'confirm': void this.doReborn(); break;
    }
  }

  private onChange(e: Event) {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.pref) void this.svc.setPrefs({ [t.dataset.pref]: t.value } as Partial<BotPrefs>);
    else if ('series' in t.dataset) this.seriesN = Math.max(1, Math.min(10, Number(t.value) || 1));
    else if ('fast' in t.dataset) void this.svc.setFastXp((t as HTMLInputElement).checked);
  }

  /** O singură cerere per deschidere a confirmării: `submitted` blochează dublul clic, `requestId` face și serverul idempotent. */
  private async doReborn() {
    if (this.submitted) return;
    this.submitted = true; this.render();
    try {
      const r = await this.svc.reborn(this.rune, this.requestId);
      this.result = r.applied ? { ok: true, text: 'Ai renăscut. Începi din nou de la nivelul 1, cu runa nouă.' } : r.error ? { ok: false, text: r.error } : { ok: true, text: 'Rebornul fusese deja aplicat.' };
    } catch {
      this.result = { ok: false, text: 'Nu s-a putut trimite cererea. Încearcă din nou.' };
    }
    if (this.result.ok) this.confirming = false; else this.submitted = false; // același requestId: reîncercarea nu poate dubla rebornul
    this.render();
  }
}
