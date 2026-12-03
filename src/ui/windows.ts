// Ferestrele 2D din piață (Iris, instanța B): ecranul personajului, fierăria, atelierul runelor, poarta expedițiilor,
// altarul de reborn. Se deschid din evenimentul `interact {npc}` (GameScene: windows.openForNpc(npc)) sau din tasta C / I.
// Citesc și scriu profilul DOAR prin `WindowsBackend` (vezi windows-types.ts). Tot textul e în română; textele magiilor
// și efectelor vin din catalogul unic. Închiderea ferestrei nu mută nimic: eroul rămâne lângă comerciant.
import { EFFECTS, GEAR_EFFECTS, SKILLS } from '../sim/content/catalog';
import type { EffectId, GearEffectId, SkillId, SkillSlot } from '../sim/types';
import { SKILL_EFFECTS } from '../sim/types';
import { esc, newRequestId } from './refuge';
import {
  DUNGEONS, GEAR_SLOTS, SLOT_NAME, defaultCompare, statLines,
  type Difficulty, type DungeonId, type ExpeditionRequest, type GearSlot, type UiChoice, type UiItem, type UiMagicChoice, type UiPrefs, type UiProfile, type UiRarity, type WindowsBackend,
} from './windows-types';

export type WindowKind = 'character' | 'smith' | 'runes' | 'gate' | 'reborn';

export interface WindowsCallbacks {
  /** După orice închidere (eroul nu e mutat). */
  onClose?: () => void;
  /** „Încearcă în curte”: fereastra s-a închis; GameScene poate ghida spre curtea de antrenament. */
  onTryYard?: () => void;
  /** „Pleacă”: cererea a fost înregistrată în backend; GameScene pornește expediția / seria automată. */
  onStartExpedition?: (req: ExpeditionRequest) => void;
  /** Tasta C / I deschide ecranul personajului doar când returnează true (de ex. phase === 'hub'). Implicit: da. */
  canOpenCharacter?: () => boolean;
}

export const RCOL: Record<UiRarity, string> = { comun: '#cdbfa8', rar: '#6fb8ff', legendar: '#ffc640' };
const NPC_WINDOW: Record<string, WindowKind> = { smith: 'smith', runes: 'runes', gate: 'gate', reborn: 'reborn' };
const ELEM_COL: Record<string, string> = { electric: '#4fe3ff', foc: '#ff9a3a', 'gheață': '#bfe8ff' };
export const SOURCE_LABEL: Record<string, { t: string; c: string; tip: string }> = {
  atelier: { t: 'atelier', c: '#4fe3ff', tip: 'Evoluția aleasă în Atelierul Runelor' },
  altar: { t: 'altar', c: '#ffd27a', tip: 'Runa aleasă la altar în expediția curentă' },
  reborn: { t: 'reborn', c: '#c79bff', tip: 'Runa permanentă păstrată prin reborn' },
  echipament: { t: 'echipament', c: '#ff9a3a', tip: 'Efect al unei piese echipate' },
};

/** Pictogramele magiilor (și pentru HUD). */
export const SKILL_ICON: Record<SkillId, string> = {
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 L5 14 h6 l-2 8 L19 9 h-6 z" fill="#eafcff" stroke="#4fe3ff" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  seal: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="13" rx="10" ry="6" fill="none" stroke="#ffd24a" stroke-width="1.6"/><path d="M12 3 c3 3 5 5 2 9 c-1 -2 -2 -2 -2 -4 c-3 3 -3 5 -1 7 c-4 -1 -5 -5 -2 -8 z" fill="#ff7a1a"/></svg>',
  nova: '<svg viewBox="0 0 24 24"><g stroke="#bfe8ff" stroke-width="1.6" stroke-linecap="round"><path d="M12 2v20M3.300 7l17.400 10M3.300 17L20.700 7"/></g><circle cx="12" cy="12" r="9" fill="none" stroke="#4fe3ff" stroke-width="1" opacity=".7"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M12 3 L21 19 H3 Z" fill="none" stroke="#4fe3ff" stroke-width="1.4"/><path d="M12 7 L9 13 h3 l-1 5 l4 -7 h-3 z" fill="#eafcff"/><circle cx="12" cy="3" r="1.500" fill="#eafcff"/><circle cx="21" cy="19" r="1.500" fill="#eafcff"/><circle cx="3" cy="19" r="1.500" fill="#eafcff"/></svg>',
};

function slotIcon(s: GearSlot, c = '#cdbfa8'): string {
  const p: Record<GearSlot, string> = {
    weapon: '<path d="M4 20 L18 6 M16 4 l4 0 l0 4 z M3 21 l3 -1" />',
    helm: '<path d="M5 15 a7 7 0 0 1 14 0 v3 h-14 z M12 8 v6" />',
    armor: '<path d="M6 5 l6 -2 l6 2 v8 c0 4 -3 6 -6 8 c-3 -2 -6 -4 -6 -8 z" />',
    boots: '<path d="M8 3 h6 v9 l5 3 v4 h-11 z" />',
    ring: '<circle cx="12" cy="14" r="6" /><path d="M9 6 l3 -3 l3 3 l-3 3 z" />',
    talisman: '<path d="M12 3 l5 6 l-5 12 l-5 -12 z M7 9 h10" />',
  };
  return `<svg class="si" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${p[s]}</svg>`;
}

const CSS = `
#wnd { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; pointer-events: auto; z-index: 9;
  background: radial-gradient(ellipse at center, rgba(14,8,5,.55), rgba(4,2,1,.9)); font-family: Georgia, serif; color: #eadbc8; }
#wnd .w { width: min(1200px, 97vw); height: min(676px, 95vh); display: flex; flex-direction: column; box-sizing: border-box; background: rgba(12,8,6,.96);
  border: 1px solid rgba(184,116,42,.65); border-radius: 4px; box-shadow: 0 0 40px rgba(0,0,0,.85), inset 0 0 0 1px rgba(0,0,0,.7);
  background-image: linear-gradient(rgba(255,140,40,.06), rgba(0,0,0,0) 22%), repeating-linear-gradient(0deg, rgba(0,0,0,.18) 0 2px, rgba(0,0,0,0) 2px 38px); }
#wnd .wh { display: flex; align-items: baseline; gap: 18px; padding: 10px 18px 8px; border-bottom: 1px solid #3a2c22; }
#wnd .wh h2 { margin: 0; font-size: 22px; letter-spacing: .14em; text-transform: uppercase; font-weight: normal; color: #ffd9a0; }
#wnd .wh .who { color: #a8967f; font-size: 13px; flex: 1; }
#wnd .bz { color: #ffd27a; font-size: 15px; padding: 2px 10px; border: 1px solid rgba(255,210,122,.5); border-radius: 2px; background: rgba(40,28,12,.6); }
#wnd .wb { flex: 1; min-height: 0; display: grid; gap: 14px; padding: 12px 18px; }
#wnd .wf { padding: 7px 18px; border-top: 1px solid #3a2c22; font-size: 13px; color: #a8967f; min-height: 20px; display: flex; gap: 14px; align-items: center; }
#wnd .wf .msg.ok { color: #9ff4ff; } #wnd .wf .msg.err { color: #ff8a9a; }
#wnd .col { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
#wnd h3 { margin: 0 0 6px; font-size: 11px; letter-spacing: .16em; text-transform: uppercase; font-weight: normal; color: #b8742a; border-bottom: 1px solid #3a2c22; padding-bottom: 3px; }
#wnd .sec { background: rgba(26,18,13,.72); border: 1px solid #3a2c22; border-radius: 3px; padding: 8px 10px; }
#wnd .small { color: #a8967f; font-size: 12px; line-height: 1.45; } #wnd .tiny { color: #8a7a68; font-size: 11px; }
#wnd button { pointer-events: auto; font: inherit; cursor: pointer; }
#wnd button.b { font-size: 13px; padding: 6px 14px; color: #ffe2b0; background: linear-gradient(#5a3418, #3a2010); border: 1px solid #ffa23a; border-radius: 3px; }
#wnd button.b:hover:not(:disabled) { background: linear-gradient(#7a4620, #4a2a14); }
#wnd button.b:disabled { opacity: .4; cursor: default; }
#wnd button.b.ghost { background: transparent; border-color: #6a4a30; color: #d9c2a0; }
#wnd button.b.cy { background: linear-gradient(#1d3a44, #0f222a); border-color: #4fe3ff; color: #cdf8ff; }
#wnd button.b.cy:hover:not(:disabled) { background: linear-gradient(#27505e, #143039); }
#wnd button.b.warn { border-color: #ff6a80; background: linear-gradient(#5a1a22, #36101a); }
#wnd button.b.go { font-size: 17px; padding: 10px 26px; letter-spacing: .1em; }
#wnd .acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; align-items: center; }
/* sloturi */
#wnd .slots { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#wnd .slot { position: relative; min-height: 84px; padding: 6px 8px 6px 8px; border: 1px dashed #6a4a30; border-radius: 3px; background: #130d0a; text-align: left; color: inherit; font-size: 12px; line-height: 1.35; }
#wnd .slot.full { border-style: solid; border-left-width: 4px; background: #1b1411; }
#wnd .slot.sel, #wnd .slot:hover { border-color: #ffa23a; background: #261a12; }
#wnd .slot .sn { font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: #8a7a68; display: flex; align-items: center; gap: 4px; }
#wnd .si { width: 16px; height: 16px; flex: none; }
#wnd .slot .nm { font-size: 13px; }
#wnd .slot .off { color: #ff9a5a; font-size: 11px; }
/* obiecte */
#wnd .itm { text-align: left; font-size: 13px; padding: 5px 8px; color: #eadbc8; background: #1b1411; border: 1px solid #3a2c22; border-left-width: 4px; border-radius: 2px; display: flex; gap: 8px; align-items: center; }
#wnd .itm:hover, #wnd .itm.sel { background: #2a1f18; border-color: #b8742a; }
#wnd .itm .l { flex: 1; min-width: 0; } #wnd .itm .eq { color: #6dff8a; font-size: 11px; } #wnd .itm .pr { color: #ffd27a; white-space: nowrap; }
#wnd .itm.off { opacity: .62; }
#wnd .warnt { color: #ff9a5a; font-size: 12px; }
#wnd .good { color: #6dff8a; } #wnd .bad { color: #ff8a9a; }
#wnd .cmpg { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#wnd .piece { padding: 6px 9px; border: 1px solid #3a2c22; border-left: 4px solid #6a4a30; background: #17100c; border-radius: 2px; font-size: 13px; line-height: 1.45; }
#wnd .piece.new { border-left-color: #4fe3ff; background: #12181a; }
#wnd .piece .t { font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: #8a7a68; }
#wnd .dl { font-size: 14px; padding: 1px 0; } #wnd .dl b { font-weight: normal; color: #fff1d6; } #wnd .dl.up b:last-child { color: #6dff8a; } #wnd .dl.down b:last-child { color: #ff8a9a; }
#wnd .fx { font-size: 13px; line-height: 1.45; padding: 4px 8px; margin-top: 4px; border-left: 3px solid #3a2c22; background: #17100c; }
#wnd .fx.gain { border-left-color: #6dff8a; } #wnd .fx.lose { border-left-color: #ff8a9a; }
#wnd .confirm { padding: 8px 10px; margin-top: 8px; border: 1px solid #ff6a80; background: rgba(40,10,14,.7); border-radius: 3px; font-size: 13px; }
/* bare */
#wnd .xp { position: relative; height: 12px; background: #1b1411; border: 1px solid #000; border-radius: 2px; margin: 4px 0; overflow: hidden; }
#wnd .xp i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(#ffd27a, #b8742a); }
#wnd .xp.cy i { background: linear-gradient(#9ff4ff, #25a8c4); }
#wnd .xp .tk { position: absolute; top: 0; bottom: 0; width: 2px; background: rgba(0,0,0,.85); }
#wnd .kv { display: flex; justify-content: space-between; font-size: 13px; padding: 1px 0; } #wnd .kv b { color: #ffd27a; font-weight: normal; }
/* atelier */
#wnd .sk { display: flex; gap: 10px; align-items: center; width: 100%; text-align: left; padding: 8px 10px; color: #eadbc8; background: #17100c; border: 1px solid #3a2c22; border-left-width: 4px; border-radius: 3px; }
#wnd .sk:hover, #wnd .sk.sel { background: #261a12; border-color: #b8742a; } #wnd .sk.lock { opacity: .55; }
#wnd .sk svg { width: 30px; height: 30px; flex: none; } #wnd .sk .t { font-size: 15px; }
#wnd .chip { display: inline-block; font-size: 11px; padding: 0 7px; margin: 1px 3px 1px 0; border: 1px solid; border-radius: 2px; background: #1b1411; letter-spacing: .04em; }
#wnd .evo { padding: 8px 10px; border: 1px solid #3a2c22; border-left: 4px solid #6a4a30; background: #17100c; border-radius: 3px; }
#wnd .evo.act { border-color: #4fe3ff; background: #0f1d22; } #wnd .evo.lock { opacity: .6; }
#wnd .evo .t { font-size: 15px; color: #fff1d6; }
#wnd .eff { padding: 6px 9px; border: 1px solid #3a2c22; background: #17100c; border-radius: 2px; font-size: 13px; line-height: 1.4; }
#wnd .comb { padding: 8px 10px; border: 1px solid rgba(79,227,255,.55); background: #0f1d22; border-radius: 3px; font-size: 14px; line-height: 1.5; }
#wnd .comb b { color: #9ff4ff; font-weight: normal; }
/* poarta */
#wnd .dg { width: 100%; text-align: left; padding: 10px 12px; color: #eadbc8; background: #17100c; border: 1px solid #3a2c22; border-left-width: 4px; border-radius: 3px; }
#wnd .dg.sel { border-color: #ffa23a; background: #261a12; } #wnd .dg.lock { opacity: .6; cursor: default; }
#wnd .dg .t { font-size: 17px; color: #ffd9a0; }
#wnd .opt { flex: 1; text-align: left; padding: 8px 10px; color: #eadbc8; background: #17100c; border: 1px solid #3a2c22; border-radius: 3px; font-size: 13px; line-height: 1.4; }
#wnd .opt.sel { border-color: #ffa23a; background: #261a12; } #wnd .opt:disabled { opacity: .5; cursor: default; }
#wnd .pu { display: flex; gap: 8px; align-items: center; width: 100%; text-align: left; padding: 4px 8px; color: #eadbc8; background: #1b1411; border: 1px solid #3a2c22; border-radius: 2px; font-size: 13px; }
#wnd .pu.sel { border-color: #4fe3ff; background: #12242a; }
#wnd select { pointer-events: auto; font: inherit; font-size: 14px; padding: 4px 6px; color: #ffe2b0; background: #1b1411; border: 1px solid #6a4a30; border-radius: 2px; }
#wnd ul.l { margin: 4px 0 0; padding-left: 18px; font-size: 13px; line-height: 1.5; }
#wnd .keep li::marker { color: #6dff8a; } #wnd .lose li::marker { color: #ff8a9a; }
/* final */
.chcards { display: flex; align-items: stretch; gap: 14px; justify-content: center; margin: 10px 0; flex-wrap: wrap; }
.chcard { pointer-events: auto; width: 330px; text-align: left; padding: 12px 14px; font: inherit; color: #eadbc8; background: linear-gradient(#241910, #140e0a); border: 1px solid #6a4a30; border-radius: 4px; cursor: pointer; font-size: 14px; line-height: 1.45; }
.chcard:hover { border-color: #ffa23a; box-shadow: 0 0 20px rgba(255,140,40,.3); }
.chcard .t { font-size: 18px; } .chcard .d { font-size: 12px; color: #a8967f; margin-top: 4px; }
.chcard .dl { font-size: 13px; } .chcard .dl b { font-weight: normal; color: #fff1d6; } .chcard .dl.up b:last-child { color: #6dff8a; } .chcard .dl.down b:last-child { color: #ff8a9a; }
.buildl { margin: 10px auto 0; max-width: 560px; text-align: left; padding: 8px 14px; border: 1px solid rgba(79,227,255,.45); background: rgba(12,28,34,.6); border-radius: 3px; font-size: 14px; line-height: 1.6; }
.buildl .h { font-size: 11px; letter-spacing: .16em; text-transform: uppercase; color: #4fe3ff; }
`;

/** Propozițiile despre build din contoarele p.build. Cheile necunoscute sunt ignorate; 0 nu se afișează. */
export function buildSentences(b: Record<string, number> | undefined): string[] {
  if (!b) return [];
  const t = (n: number, one: string, many: (n: number) => string) => (n === 1 ? one : many(n));
  const out: string[] = [];
  const n = (k: string) => Math.round(b[k] ?? 0);
  if (n('spearIgnite') > 0) out.push(t(n('spearIgnite'), 'Ai aprins sulița o dată.', x => `Ai aprins sulița de ${x} ori.`));
  if (n('stormCenter') > 0) out.push(t(n('stormCenter'), 'Ai activat centrul furtunii o dată.', x => `Ai activat centrul furtunii de ${x} ori.`));
  if (n('overchargeBurst') > 0) out.push(t(n('overchargeBurst'), 'Ai declanșat o descărcare de Suprasarcină.', x => `Ai declanșat ${x} descărcări de Suprasarcină.`));
  if (n('frozen') > 0) out.push(t(n('frozen'), 'Ai înghețat un inamic.', x => `Ai înghețat ${x} inamici.`));
  if (n('primedBolt') > 0) out.push(t(n('primedBolt'), 'Ai folosit un Fulger pregătit de retur.', x => `Ai folosit ${x} Fulgere pregătite de retur.`));
  if (n('bindingPulse') > 0) out.push(t(n('bindingPulse'), 'Legătura sigiliului a pulsat o dată.', x => `Legătura sigiliului a pulsat de ${x} ori.`));
  return out;
}

/** Efectul special al piesei, o singură dată: nu se repetă dacă numele piesei e chiar numele efectului. */
const fxName = (it: UiItem) => (it.effect && GEAR_EFFECTS[it.effect].name !== it.name ? GEAR_EFFECTS[it.effect].name : '');

/** Cardul alegerii magice (măiestrie / evoluție). Butoanele au data-magic și data-opt. */
export function magicChoiceHtml(c: UiMagicChoice | null | undefined, bare = false): string {
  if (!c) return '';
  if (bare) return `<div class="rh">${esc(c.title)}</div><div class="small">Alege una; revendicarea e definitivă.</div><div class="chcards">${c.options.map(o => `<button class="chcard" style="width:260px" data-magic="${esc(c.id)}" data-opt="${esc(o.id)}"><div class="t" style="color:#9ff4ff">${esc(o.label)}</div><div class="d">${esc(o.desc)}</div></button>`).join('')}</div>`;
  return `<div class="sec" style="border-color:#4fe3ff"><h3 style="color:#4fe3ff;border-color:#1d3a44">${esc(c.title)}</h3><div class="small">Alege una; revendicarea e definitivă.</div>
    <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">${c.options.map(o => `<button class="chcard" style="width:auto" data-magic="${esc(c.id)}" data-opt="${esc(o.id)}"><div class="t" style="color:#9ff4ff">${esc(o.label)}</div><div class="d">${esc(o.desc)}</div></button>`).join('')}</div></div>`;
}

const pieceHtml = (it: UiItem, p: UiProfile, title: string, cls = '') => {
  const off = it.levelReq > p.level;
  return `<div class="piece ${cls}" style="border-left-color:${cls ? '' : RCOL[it.rarity]}"><div class="t">${title}</div>
    <div style="color:${RCOL[it.rarity]}">${esc(it.name)} <span class="tiny">(${it.rarity})</span></div>
    ${statLines(it).map(l => `<div>${esc(l)}</div>`).join('')}
    ${fxName(it) ? `<div style="color:#9ff4ff">${esc(fxName(it))}</div>` : ''}
    ${!it.effect && !statLines(it).length ? `<div class="small">${esc(it.desc)}</div>` : ''}
    ${off ? `<div class="warnt">inactiv până la nivelul ${it.levelReq} (ești la ${p.level})</div>` : it.levelReq > 1 ? `<div class="tiny">cere nivelul ${it.levelReq}</div>` : ''}</div>`;
};

/** Piesa purtată ALĂTURI de cea aleasă + ce câștigi / pierzi (cifre + efect special). Folosit și în ecranul final. */
export function compareBlock(be: WindowsBackend, p: UiProfile, it: UiItem, opts: { shop?: boolean } = {}): string {
  const worn = p.inventory.find(i => i.id === p.equipped[it.slot]);
  const isWorn = worn?.id === it.id;
  if (isWorn) return `<div class="cmpg">${pieceHtml(it, p, 'Purtat acum', 'new')}</div>`;
  const lines = (be.compare ? be.compare(it) : defaultCompare(p, it));
  const act = it.levelReq <= p.level;
  let h = `<div class="cmpg">${worn ? pieceHtml(worn, p, `Purtat — ${SLOT_NAME[it.slot].toLowerCase()}`) : `<div class="piece"><div class="t">Purtat — ${SLOT_NAME[it.slot].toLowerCase()}</div><div class="small">slot gol — nu ai niciun efect aici</div></div>`}
    ${pieceHtml(it, p, opts.shop ? 'Pe tejghea' : 'Ales', 'new')}</div>`;
  h += lines.length ? `<div style="margin-top:6px">${lines.map(l => `<div class="dl ${l.dir}">${esc(l.label)}: <b>${esc(l.before)}</b> → <b>${esc(l.after)}</b></div>`).join('')}</div>`
    : act ? '<div class="small" style="margin-top:6px">Nicio schimbare a cifrelor.</div>' : '';
  if (!act) h += `<div class="warnt" style="margin-top:4px">Inactiv până la nivelul ${it.levelReq}: nu dă niciun bonus acum.</div>`;
  const wEff = worn && worn.levelReq <= p.level ? worn.effect : undefined, nEff = act ? it.effect : undefined;
  const fxHtml = (id: GearEffectId, cls: string, lead: string) => `<div class="fx ${cls}"><b class="${cls === 'gain' ? 'good' : 'bad'}">${lead}</b> ${esc(GEAR_EFFECTS[id].name)} — ${esc(GEAR_EFFECTS[id].desc)}</div>`;
  if (nEff && nEff !== wEff) h += fxHtml(nEff, 'gain', 'Câștigi efectul:');
  if (wEff && wEff !== nEff) h += fxHtml(wEff, 'lose', 'Pierzi efectul:');
  if (it.effect && !act) h += `<div class="fx"><span class="small">Efect (inactiv acum):</span> ${esc(GEAR_EFFECTS[it.effect].name)} — ${esc(GEAR_EFFECTS[it.effect].desc)}</div>`;
  return h;
}

/** Cărțile alegerii 1-din-2 (ecranul final). Butoanele au data-choice și data-item. */
export function choiceCardsHtml(be: WindowsBackend, p: UiProfile, c: UiChoice): string {
  return `<div class="chcards">${c.options.map(it => {
    const worn = p.inventory.find(i => i.id === p.equipped[it.slot]);
    const lines = be.compare ? be.compare(it) : defaultCompare(p, it);
    return `<button class="chcard" data-choice="${esc(c.id)}" data-item="${esc(it.id)}" style="border-top:3px solid ${RCOL[it.rarity]}">
      <div class="t" style="color:${RCOL[it.rarity]}">${esc(it.name)}</div>
      <div class="d">${SLOT_NAME[it.slot]} · ${it.rarity}${it.levelReq > p.level ? ` · inactiv până la nivelul ${it.levelReq}` : ''}</div>
      ${statLines(it).map(l => `<div>${esc(l)}</div>`).join('')}
      ${it.effect ? `<div style="color:#9ff4ff;margin-top:4px">${esc(GEAR_EFFECTS[it.effect].name)}: <span style="color:#eadbc8">${esc(GEAR_EFFECTS[it.effect].desc)}</span></div>` : ''}
      <div class="d" style="margin-top:6px">${worn ? `Față de ${esc(worn.name)} (purtat):` : `Slotul ${SLOT_NAME[it.slot].toLowerCase()} e gol:`}</div>
      ${lines.map(l => `<div class="dl ${l.dir}">${esc(l.label)}: <b>${esc(l.before)}</b> → <b>${esc(l.after)}</b></div>`).join('')}
      <div class="d" style="margin-top:6px;color:#ffd27a">Clic = alegi această piesă</div></button>`;
  }).join('')}</div>`;
}

/** Efectele active, fără dubluri, cu TOATE sursele fiecăruia (atelier / altar / reborn / echipament). */
export function activeEffectsOf(p: UiProfile): { id: EffectId | GearEffectId; sources: string[] }[] {
  const m = new Map<EffectId | GearEffectId, Set<string>>();
  const add = (id: EffectId | GearEffectId, s: string) => { if (!m.has(id)) m.set(id, new Set()); m.get(id)!.add(s); };
  for (const e of Object.values(p.evolutions)) if (e) add(e, 'atelier');
  if (p.altarRune) add(p.altarRune, 'altar');
  for (const r of p.permanentRunes) add(r, 'reborn');
  for (const id of Object.values(p.equipped)) {
    const it = p.inventory.find(i => i.id === id);
    if (it?.effect && it.levelReq <= p.level) add(it.effect, 'echipament');
  }
  return [...m].map(([id, s]) => ({ id, sources: [...s] }));
}

const effName = (id: EffectId | GearEffectId) => (EFFECTS as Record<string, { name: string }>)[id]?.name ?? GEAR_EFFECTS[id as GearEffectId]?.name ?? id;
const effDesc = (id: EffectId | GearEffectId) => (EFFECTS as Record<string, { desc: string }>)[id]?.desc ?? GEAR_EFFECTS[id as GearEffectId]?.desc ?? '';
const chips = (sources: string[]) => sources.map(s => { const l = SOURCE_LABEL[s]; return `<span class="chip" style="color:${l.c};border-color:${l.c}" title="${esc(l.tip)}">${l.t}</span>`; }).join('');
const bar = (frac: number, cls = '', ticks: number[] = []) => `<div class="xp ${cls}"><i style="width:${Math.max(0, Math.min(1, frac)) * 100}%"></i>${ticks.map(t => `<span class="tk" style="left:${t * 100}%"></span>`).join('')}</div>`;

export class Windows {
  private root: HTMLElement;
  private cur: WindowKind | null = null;
  private msg: { ok: boolean; t: string } | null = null;
  private sel: { src: 'shop' | 'inv'; id: string } | null = null;
  private sellConfirm: string | null = null;
  private skillSel: SkillId = 'bolt';
  private gate: { dungeon: DungeonId; diff: Difficulty; count: number; pursuit: string | null } = { dungeon: 'foundry', diff: 'normal', count: 1, pursuit: null };
  private gateInit = false;
  private rb: { confirming: boolean; rune: EffectId | null; id: string; sent: boolean; res: { ok: boolean; t: string } | null } = { confirming: false, rune: null, id: '', sent: false, res: null };
  private off: () => void;
  private keyFn: (e: KeyboardEvent) => void;

  constructor(private be: WindowsBackend, private cb: WindowsCallbacks = {}) {
    if (!document.getElementById('wnd-css')) {
      const st = document.createElement('style'); st.id = 'wnd-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    this.root = document.createElement('div');
    this.root.id = 'wnd';
    document.body.appendChild(this.root); // pe body: Hud rescrie #ui, deci ordinea creării nu contează
    for (const t of ['keydown', 'keyup']) this.root.addEventListener(t, e => { if ((e as KeyboardEvent).code !== 'Escape') e.stopPropagation(); });
    this.root.addEventListener('click', e => this.onClick(e));
    this.root.addEventListener('change', e => this.onChange(e));
    this.keyFn = e => {
      const tg = e.target as HTMLElement | null;
      if (tg && /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)) return;
      if (this.cur) { if (e.code === 'Escape') this.close(); else if ((e.code === 'KeyC' || e.code === 'KeyI') && this.cur === 'character') this.close(); return; }
      if ((e.code === 'KeyC' || e.code === 'KeyI') && !e.repeat && (this.cb.canOpenCharacter?.() ?? true)) this.open('character');
    };
    window.addEventListener('keydown', this.keyFn);
    this.off = be.onChange(() => { if (this.cur) this.render(); });
  }

  get isOpen() { return this.cur !== null; }
  get kind() { return this.cur; }

  /** Evenimentul `interact {npc}` → fereastra potrivită. Returnează false pentru NPC necunoscut. */
  openForNpc(npc: string): boolean { const k = NPC_WINDOW[npc]; if (!k) return false; this.open(k); return true; }

  open(kind: WindowKind) {
    this.cur = kind; this.msg = null; this.sel = null; this.sellConfirm = null; this.rb = { confirming: false, rune: null, id: '', sent: false, res: null };
    this.root.style.display = 'flex';
    this.render();
  }

  close() {
    if (!this.cur) return;
    this.cur = null; this.root.style.display = 'none';
    this.cb.onClose?.();
  }

  destroy() { this.off(); window.removeEventListener('keydown', this.keyFn); this.root.remove(); }

  // ───────────────────────── Cadru ─────────────────────────

  private render() {
    const kind = this.cur; if (!kind) return;
    const p = this.be.view();
    const scroll = [...this.root.querySelectorAll<HTMLElement>('.col')].map(c => c.scrollTop);
    const titles: Record<WindowKind, [string, string]> = {
      character: ['Personajul', 'Echipament, inventar și comparare'],
      smith: ['Fierăria', 'Meșterul Doru — piese de bază, cumpărare și vânzare'],
      runes: ['Atelierul Runelor', 'Maestra Ilinca — Cartea de skilluri'],
      gate: ['Poarta Expedițiilor', 'Paznicul porții — alege drumul'],
      reborn: ['Altarul de Reborn', 'Renașterea e voluntară și definitivă'],
    };
    if (!p) { this.root.innerHTML = `<div class="w"><div class="wh"><h2>${titles[kind][0]}</h2></div><div class="wb"><div class="small">Se încarcă profilul…</div></div></div>`; return; }
    let body = '', cols = '1fr';
    switch (kind) {
      case 'character': [body, cols] = [this.character(p), '300px 1fr 1.15fr']; break;
      case 'smith': [body, cols] = [this.smith(p), '1fr 1.2fr 1fr']; break;
      case 'runes': [body, cols] = [this.runes(p), '250px 1.35fr 1fr']; break;
      case 'gate': [body, cols] = [this.gateWin(p), '1fr 1.1fr 1fr']; break;
      case 'reborn': [body, cols] = [this.rebornWin(p), '1fr 1fr 1.1fr']; break;
    }
    this.root.innerHTML = `<div class="w"><div class="wh"><h2>${titles[kind][0]}</h2><span class="who">${titles[kind][1]}</span>
      <span class="bz" title="Bronz">${p.bronze} bronz</span><span class="small">Nivel ${p.level}</span>
      <button class="b ghost" data-a="close">Închide (Esc)</button></div>
      <div class="wb" style="grid-template-columns:${cols}">${body}</div>
      <div class="wf">${this.msg ? `<span class="msg ${this.msg.ok ? 'ok' : 'err'}">${esc(this.msg.t)}</span>` : ''}<span class="tiny">${kind === 'character' ? 'C / I închide fereastra · ' : ''}Salvat în: ${esc(this.be.storageLabel)}</span></div></div>`;
    this.root.querySelectorAll<HTMLElement>('.col').forEach((c, i) => { c.scrollTop = scroll[i] ?? 0; });
  }

  private flash(ok: boolean, t: string) { this.msg = { ok, t }; this.render(); }
  private async act(f: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    try { const r = await f(); this.msg = r.ok ? { ok: true, t: okText } : { ok: false, t: r.error ?? 'Nu s-a putut.' }; }
    catch { this.msg = { ok: false, t: 'Eroare de conexiune. Încearcă din nou.' }; }
    this.render();
  }

  // ───────────────────────── Personaj / Fierărie ─────────────────────────

  private findItem(p: UiProfile): { it: UiItem; src: 'shop' | 'inv'; price?: number } | null {
    if (!this.sel) return null;
    if (this.sel.src === 'shop') { const o = this.be.shopStock().find(x => x.item.id === this.sel!.id); return o ? { it: o.item, src: 'shop', price: o.price } : null; }
    const it = p.inventory.find(i => i.id === this.sel!.id);
    return it ? { it, src: 'inv' } : null;
  }

  private invRows(p: UiProfile, dataKey = 'inv'): string {
    const order = ['legendar', 'rar', 'comun'];
    const sorted = [...p.inventory].sort((a, b) => GEAR_SLOTS.indexOf(a.slot) - GEAR_SLOTS.indexOf(b.slot) || order.indexOf(a.rarity) - order.indexOf(b.rarity));
    if (!sorted.length) return '<div class="small">Inventarul e gol. Piesele definitorii se câștigă în expediții.</div>';
    return sorted.map(it => {
      const eq = p.equipped[it.slot] === it.id, off = it.levelReq > p.level;
      return `<button class="itm${eq ? ' eq' : ''}${off ? ' off' : ''}${this.sel?.src === 'inv' && this.sel.id === it.id ? ' sel' : ''}" data-${dataKey}="${esc(it.id)}" style="border-left-color:${RCOL[it.rarity]}">
        ${slotIcon(it.slot, RCOL[it.rarity])}<span class="l"><span style="color:${RCOL[it.rarity]}">${esc(it.name)}</span> <span class="tiny">${esc(statLines(it).concat(fxName(it) ? [fxName(it)] : []).join(' · ') || it.desc)}</span>${off ? ` <span class="warnt">inactiv până la nivelul ${it.levelReq}</span>` : ''}</span>
        ${eq ? '<span class="eq">purtat</span>' : ''}${this.cur === 'smith' && !eq ? `<span class="pr">${this.be.sellPrice(it)} b</span>` : ''}</button>`;
    }).join('');
  }

  private itemActions(p: UiProfile, it: UiItem, src: 'shop' | 'inv', price: number | undefined, canSell: boolean): string {
    if (src === 'shop') {
      const miss = (price ?? 0) - p.bronze;
      return `<div class="acts"><button class="b" data-a="buy" data-base="${esc(it.base)}"${miss > 0 ? ' disabled' : ''}>Cumpără — ${price} bronz</button>${miss > 0 ? `<span class="warnt">Îți lipsesc ${miss} bronz.</span>` : ''}</div>`;
    }
    const eq = p.equipped[it.slot] === it.id;
    const slotFull = !!p.equipped[it.slot] && !eq;
    let h = '<div class="acts">';
    if (eq) h += `<button class="b ghost" data-a="unequip" data-slot="${it.slot}">Scoate</button>`;
    else h += `<button class="b cy" data-a="equip" data-id="${esc(it.id)}">${slotFull ? 'Schimbă' : 'Echipează'}</button>`;
    if (canSell) h += eq ? `<button class="b ghost" disabled title="Scoate piesa înainte să o vinzi">Vinde</button><span class="small">Piesa echipată nu se poate vinde — scoate-o întâi.</span>`
      : `<button class="b ghost" data-a="sell" data-id="${esc(it.id)}">Vinde — ${this.be.sellPrice(it)} bronz</button>`;
    h += '</div>';
    if (this.sellConfirm === it.id && !eq) {
      h += `<div class="confirm">Ești sigur? <b style="color:${RCOL[it.rarity]}">${esc(it.name)}</b> (${it.rarity}) se vinde pentru ${this.be.sellPrice(it)} bronz și nu se poate recupera.
        <div class="acts"><button class="b warn" data-a="sellyes" data-id="${esc(it.id)}">Da, vinde</button><button class="b ghost" data-a="sellno">Renunț</button></div></div>`;
    }
    return h;
  }

  private character(p: UiProfile): string {
    const slotBtn = (s: GearSlot) => {
      const it = p.inventory.find(i => i.id === p.equipped[s]);
      if (!it) return `<div class="slot"><div class="sn">${slotIcon(s, '#6a4a30')}${SLOT_NAME[s]}</div><div class="small" style="margin-top:6px">gol</div></div>`;
      const off = it.levelReq > p.level;
      return `<button class="slot full${this.sel?.id === it.id ? ' sel' : ''}" data-inv="${esc(it.id)}" style="border-left-color:${RCOL[it.rarity]}"><div class="sn">${slotIcon(s, RCOL[it.rarity])}${SLOT_NAME[s]}</div>
        <div class="nm" style="color:${RCOL[it.rarity]}">${esc(it.name)}</div><div class="tiny">${esc(statLines(it).join(' · ') || it.desc)}</div>
        ${fxName(it) ? `<div class="tiny" style="color:#9ff4ff">${esc(fxName(it))}</div>` : ''}${off ? `<div class="off">inactiv până la nivelul ${it.levelReq}</div>` : ''}</button>`;
    };
    const f = this.findItem(p);
    const detail = f ? `<div class="sec"><h3>Comparare</h3>${compareBlock(this.be, p, f.it)}${this.itemActions(p, f.it, 'inv', undefined, true)}</div>`
      : '<div class="sec"><h3>Comparare</h3><div class="small">Alege o piesă din inventar sau din sloturi: o vezi alături de cea purtată, cu efectul câștigat sau pierdut și rezultatul într-o propoziție.</div></div>';
    const maxed = p.xpNext <= 0;
    return `<div class="col"><div class="sec"><h3>Sloturi</h3><div class="slots">${GEAR_SLOTS.map(slotBtn).join('')}</div></div>
        <div class="sec"><div class="kv"><span>Nivel</span><b>${p.level}</b></div>${bar(maxed ? 1 : p.xp / p.xpNext)}<div class="tiny">${maxed ? 'Nivel maxim' : `${p.xp} / ${p.xpNext} XP`}</div>
        <div class="kv"><span>Bronz</span><b>${p.bronze}</b></div></div>
        <div class="sec"><h3>Magii (Q / E)</h3><div class="tiny" style="margin-bottom:4px">Poți schimba magiile oricând, inclusiv în expediție — o magie descoperită acum se echipează pe loc.</div>
        ${p.unlockedSkills.map(sk => `<div class="kv"><span>${esc(SKILLS[sk].name)}</span><span>
          <button class="b${p.skills.q === sk ? '' : ' cy'}" data-a="slot" data-slot="q" data-skill="${sk}"${p.skills.q === sk ? ' disabled' : ''}>Q</button>
          <button class="b${p.skills.e === sk ? '' : ' cy'}" data-a="slot" data-slot="e" data-skill="${sk}"${p.skills.e === sk ? ' disabled' : ''}>E</button></span></div>`).join('')}</div></div>
      <div class="col"><div class="sec" style="flex:1;overflow:auto"><h3>Inventar (${p.inventory.length})</h3><div style="display:flex;flex-direction:column;gap:4px">${this.invRows(p)}</div></div></div>
      <div class="col">${magicChoiceHtml(p.pendingMagic)}${detail}</div>`;
  }

  private smith(p: UiProfile): string {
    const stock = this.be.shopStock();
    const shop = stock.map(o => `<button class="itm${this.sel?.src === 'shop' && this.sel.id === o.item.id ? ' sel' : ''}${o.item.levelReq > p.level ? ' off' : ''}" data-shop="${esc(o.item.id)}" style="border-left-color:${RCOL[o.item.rarity]}">
      ${slotIcon(o.item.slot, RCOL[o.item.rarity])}<span class="l"><span style="color:${RCOL[o.item.rarity]}">${esc(o.item.name)}</span> <span class="tiny">${esc(statLines(o.item).join(' · ') || o.item.desc)}</span>${o.item.levelReq > p.level ? ` <span class="warnt">inactiv până la nivelul ${o.item.levelReq}</span>` : ''}</span><span class="pr">${o.price} b</span></button>`).join('');
    const f = this.findItem(p);
    const detail = f ? `<div class="sec"><h3>${f.src === 'shop' ? 'Pe tejghea' : 'Din rucsac'}</h3>${compareBlock(this.be, p, f.it, { shop: f.src === 'shop' })}${this.itemActions(p, f.it, f.src, f.price, f.src === 'inv')}</div>`
      : '<div class="sec"><h3>Comparare</h3><div class="small">Alege o piesă de pe tejghea ca să o compari cu ce porți.</div></div>';
    return `<div class="col"><div class="sec" style="flex:1"><h3>Tejgheaua</h3><div style="display:flex;flex-direction:column;gap:4px">${shop || '<div class="small">Tejgheaua e goală.</div>'}</div></div>
        <div class="small" style="padding:6px 8px;border-left:3px solid #b8742a;background:#17100c">Obiectele definitorii se câștigă în expediții. Aici găsești doar piese de bază.</div></div>
      <div class="col">${detail}</div>
      <div class="col"><div class="sec" style="flex:1;overflow:auto"><h3>Rucsacul tău — vinde</h3><div style="display:flex;flex-direction:column;gap:4px">${this.invRows(p)}</div></div></div>`;
  }

  // ───────────────────────── Atelierul Runelor ─────────────────────────

  private runes(p: UiProfile): string {
    const ids: SkillId[] = ['bolt', 'seal', 'nova', 'storm'];
    const list = ids.map(id => {
      const d = SKILLS[id], un = p.unlockedSkills.includes(id), slot = p.skills.q === id ? 'Q' : p.skills.e === id ? 'E' : '';
      return `<button class="sk${this.skillSel === id ? ' sel' : ''}${un ? '' : ' lock'}" data-skill="${id}" style="border-left-color:${ELEM_COL[d.element]}">${SKILL_ICON[id]}<span><div class="t">${esc(d.name)}</div>
        <div class="tiny">${!un ? 'blocată' : slot ? `activă pe ${slot}` : 'deblocată'}</div></span></button>`;
    }).join('');
    const sk = this.skillSel, d = SKILLS[sk], un = p.unlockedSkills.includes(sk), m = p.mastery[sk] ?? { points: 0, thresholds: [30, 80] };
    const [t1, t2] = m.thresholds, mx = t2;
    const next = m.points < t1 ? 0 : m.points < t2 ? 1 : -1;
    const evos = SKILL_EFFECTS[sk].map((eid, i) => {
      const thr = m.thresholds[i], ok = un && (m.points >= thr || !!p.evolutionsUnlocked?.[sk]?.includes(eid)), act = p.evolutions[sk] === eid;
      return `<div class="evo${act ? ' act' : ''}${ok ? '' : ' lock'}"><div class="t">${esc(effName(eid))} ${act ? '<span class="chip" style="color:#4fe3ff;border-color:#4fe3ff">activă</span>' : ok ? '<span class="chip" style="color:#6dff8a;border-color:#6dff8a">deblocată</span>' : `<span class="chip" style="color:#ff9a5a;border-color:#ff9a5a">blocată</span>`}</div>
        <div class="small" style="color:#cdbfa8;margin-top:3px">${esc(EFFECTS[eid].desc)}</div>
        ${ok ? '' : `<div class="warnt" style="margin-top:3px">${un ? `Cere măiestrie ${thr} (ai ${m.points}).` : 'Deblochează întâi magia.'}</div>`}
        ${ok ? `<div class="acts" style="margin-top:4px">${act ? `<button class="b ghost" data-a="evo" data-skill="${sk}" data-eff="">Dezactivează</button>` : `<button class="b cy" data-a="evo" data-skill="${sk}" data-eff="${eid}">${p.evolutions[sk] ? 'Schimbă evoluția' : 'Activează'}</button>`}</div>` : ''}</div>`;
    }).join('');
    const eq = un ? `<div class="acts"><span class="small">Echipează pe:</span>
      <button class="b${p.skills.q === sk ? '' : ' cy'}" data-a="slot" data-slot="q" data-skill="${sk}"${p.skills.q === sk ? ' disabled' : ''}>Q${p.skills.q === sk ? ' (acum)' : ''}</button>
      <button class="b${p.skills.e === sk ? '' : ' cy'}" data-a="slot" data-slot="e" data-skill="${sk}"${p.skills.e === sk ? ' disabled' : ''}>E${p.skills.e === sk ? ' (acum)' : ''}</button></div>`
      : `<div class="warnt" style="margin-top:6px">${esc(d.unlock)}</div>`;
    const centre = `<div class="col"><div class="sec"><h3 style="color:${ELEM_COL[d.element]}">${esc(d.name)} · ${d.element}</h3>
        <div style="font-size:13px;line-height:1.45">${esc(d.desc)}</div>
        <div class="small" style="margin-top:4px"><b style="color:#ffd9a0;font-weight:normal">Cum se deblochează:</b> ${esc(d.unlock)} ${un ? '<span class="good">Deblocată.</span>' : '<span class="warnt">Blocată.</span>'}</div>
        <div style="margin-top:6px" class="small">Măiestrie: <b style="color:#ffd27a;font-weight:normal">${m.points}</b> / ${next === -1 ? t2 : m.thresholds[next]} ${next === -1 ? '— toate evoluțiile deblocate' : `— următorul prag: ${esc(effName(SKILL_EFFECTS[sk][next]))}`}</div>
        ${bar(m.points / mx, 'cy', [t1 / mx])}${eq}</div>
        <div class="sec"><h3>Evoluții (una activă)</h3><div style="display:flex;flex-direction:column;gap:8px">${evos}</div></div></div>`;
    const eff = activeEffectsOf(p);
    const q = SKILLS[p.skills.q], e = SKILLS[p.skills.e];
    const comb = `<div class="comb"><div class="small">Combinația de plecare</div>
      <b>Q</b> ${esc(q.name)}${p.evolutions[p.skills.q] ? ` (${esc(effName(p.evolutions[p.skills.q]!))})` : ''} &nbsp; <b>E</b> ${esc(e.name)}${p.evolutions[p.skills.e] ? ` (${esc(effName(p.evolutions[p.skills.e]!))})` : ''}
      <div class="small" style="margin-top:2px">${eff.length ? 'Efecte: ' + eff.map(x => esc(effName(x.id))).join(' + ') : 'Niciun efect activ.'}</div></div>`;
    const right = `<div class="col"><div class="sec"><h3>Efecte active</h3><div style="display:flex;flex-direction:column;gap:6px">${eff.length ? eff.map(x => `<div class="eff"><div>${chips(x.sources)}<b style="color:#fff1d6;font-weight:normal">${esc(effName(x.id))}</b></div>
        <div class="small">${esc(effDesc(x.id))}</div>${x.sources.length > 1 && !x.sources.includes('echipament') ? '<div class="tiny">Aceeași rună din două surse se aplică o singură dată.</div>' : ''}</div>`).join('') : '<div class="small">Niciun efect activ. Alege o evoluție sau cucerește o rună permanentă prin reborn.</div>'}</div>
        <div class="tiny" style="margin-top:6px">Surse: ${chips(['atelier', 'altar', 'reborn', 'echipament'])}</div></div>
      ${magicChoiceHtml(p.pendingMagic)}${comb}<div class="acts"><button class="b cy" data-a="yard">Încearcă în curte</button><button class="b ghost" data-a="close">Gata</button></div></div>`;
    return `<div class="col"><div class="sec"><h3>Cartea de skilluri</h3><div style="display:flex;flex-direction:column;gap:6px">${list}</div></div><div class="small">Q și E pot ține orice două magii.</div></div>${centre}${right}`;
  }

  // ───────────────────────── Poarta ─────────────────────────

  private gateWin(p: UiProfile): string {
    if (!this.gateInit) {
      this.gateInit = true;
      const lr = p.lastRun;
      this.gate = { dungeon: lr?.dungeon ?? 'foundry', diff: lr?.difficulty ?? 'normal', count: lr?.count ?? 1, pursuit: p.pursuit.base };
    }
    const g = this.gate, ds = p.dungeons[g.dungeon];
    if (!ds.unlocked) g.dungeon = 'foundry';
    if (g.diff === 'veteran' && p.dungeons[g.dungeon].wins < 1) g.diff = 'normal';
    const info = DUNGEONS[g.dungeon];
    const dcards = (['foundry', 'crypt'] as DungeonId[]).map(id => {
      const di = DUNGEONS[id], st = p.dungeons[id];
      return `<button class="dg${g.dungeon === id ? ' sel' : ''}${st.unlocked ? '' : ' lock'}" data-dg="${id}"${st.unlocked ? '' : ' disabled'} style="border-left-color:${st.unlocked ? '#ffa23a' : '#444'}">
        <div class="t">${di.name}</div><div class="small">${di.blurb}</div>
        ${st.unlocked ? `<div class="tiny" style="margin-top:4px">Victorii: ${st.wins}</div>` : `<div class="warnt" style="margin-top:4px">${di.lockedText}</div>`}</button>`;
    }).join('');
    const vet = p.dungeons[g.dungeon].wins >= 1;
    const diffBtn = (d: Difficulty, label: string) => `<button class="opt${g.diff === d ? ' sel' : ''}" data-diff="${d}"${d === 'veteran' && !vet ? ' disabled' : ''}><b style="color:#ffd9a0;font-weight:normal;font-size:15px">${label}</b>
      <div>${esc(info[d].change)}</div><div class="small">Recompensă: ${esc(info[d].reward)}</div>${d === 'veteran' && !vet ? '<div class="warnt">Se deblochează după prima victorie în acest dungeon.</div>' : ''}</button>`;
    const loot = this.be.dungeonLoot(g.dungeon, g.diff);
    const pu = p.pursuit;
    const pursuitCur = g.pursuit ? loot.find(l => l.base === g.pursuit) : null;
    const auto = g.count > 1;
    return `<div class="col"><div class="sec"><h3>Dungeon</h3><div style="display:flex;flex-direction:column;gap:8px">${dcards}</div></div></div>
      <div class="col"><div class="sec"><h3>Dificultate</h3><div style="display:flex;gap:8px">${diffBtn('normal', 'Normal')}${diffBtn('veteran', 'Veteran')}</div></div>
        <div class="sec"><h3>Mecanica specială</h3><div style="font-size:13px;line-height:1.45">${esc(info.mechanic)}</div></div>
        <div class="sec"><h3>Loot disponibil</h3><div class="small" style="margin-bottom:4px">Obiectele definitorii se câștigă în expediții.</div>
          ${loot.map(l => `<div style="font-size:13px">${slotIcon(l.slot, RCOL[l.rarity])} <span style="color:${RCOL[l.rarity]}">${esc(l.name)}</span> <span class="tiny">${SLOT_NAME[l.slot]}${l.note ? ' · ' + esc(l.note) : ''}</span></div>`).join('') || '<div class="small">—</div>'}</div></div>
      <div class="col"><div class="sec"><h3>Obiect urmărit</h3>
          <button class="pu${g.pursuit === null ? ' sel' : ''}" data-pu="">Fără obiect urmărit</button>
          ${loot.map(l => `<button class="pu${g.pursuit === l.base ? ' sel' : ''}" data-pu="${esc(l.base)}" style="margin-top:4px;border-left:4px solid ${RCOL[l.rarity]}">${slotIcon(l.slot, RCOL[l.rarity])}<span>${esc(l.name)}</span></button>`).join('')}
          ${pursuitCur ? `<div style="margin-top:6px">${bar(pu.base === pursuitCur.base ? pu.progress / pu.need : 0)}<div class="small">Garantat după ${pu.need} victorii: <b style="color:#ffd27a;font-weight:normal">${pu.base === pursuitCur.base ? pu.progress : 0}/${pu.need} victorii</b></div></div>` : '<div class="small" style="margin-top:6px">Alege un obiect: după un număr fix de victorii e garantat.</div>'}</div>
        <div class="sec"><h3>Expediții la rând</h3><div style="display:flex;gap:10px;align-items:center"><select data-count>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}"${g.count === i + 1 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select>
          <span class="small">${auto ? `Mod <b style="color:#9ff4ff;font-weight:normal">Auto-dungeon</b>: eroul joacă singur ${g.count} expediții; poți prelua controlul oricând.` : 'O singură expediție, controlată de tine.'}</span></div></div>
        ${this.prefsHtml(p)}
        <div class="acts"><button class="b go" data-a="go">Pleacă</button></div></div>`;
  }

  private prefsHtml(p: UiProfile): string {
    const pr = p.prefs; if (!pr || !this.be.setPrefs) return '';
    const sel = (k: string, opts: [string, string][], v: string) => `<select data-pref="${k}">${opts.map(([a, l]) => `<option value="${a}"${a === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    return `<div class="sec"><h3>Automat (Auto-luptă / Auto-dungeon)</h3><div class="small" style="margin-bottom:4px">Cum alege eroul când joacă singur.</div>
      <div class="kv"><span>Ramificația preferată</span>${sel('branch', [['elite', 'Elită'], ['challenge', 'Provocare']], pr.branch)}</div>
      <div class="kv"><span>Furtuna</span>${sel('storm', [['groups', 'Prioritizează grupurile'], ['elites', 'Păstrează pentru elite']], pr.storm)}</div>
      <label class="kv" style="cursor:pointer"><span>Nova: rezervată pentru când e înconjurat</span><input type="checkbox" data-pref="novaReserve" ${pr.novaReserve ? 'checked' : ''}></label></div>`;
  }

  // ───────────────────────── Altarul de Reborn ─────────────────────────

  private rebornWin(p: UiProfile): string {
    const chk = this.be.rebornCheck();
    if (!chk) return '<div class="small">Se încarcă…</div>';
    const rb = this.rb;
    if (rb.rune === null || !chk.runeChoices.includes(rb.rune)) rb.rune = chk.runeChoices.length === 1 ? chk.runeChoices[0] : null;
    const eff = activeEffectsOf(p);
    const combo = (r: EffectId) => {
      const sk = EFFECTS[r].skill, evo = p.evolutions[sk];
      const other = SKILL_EFFECTS[sk].find(x => x !== r)!;
      if (evo && evo !== r) return `<b>${esc(effName(r))}</b> permanent + <b>${esc(effName(evo))}</b> din atelier`;
      if (evo === r) return `<b>${esc(effName(r))}</b> permanent — evoluția din atelier e aceeași, deci se aplică o singură dată; poți trece atelierul pe <b>${esc(effName(other))}</b> și le ai pe amândouă`;
      return `<b>${esc(effName(r))}</b> permanent + evoluția din atelier la alegere (<b>${esc(effName(other))}</b>)`;
    };
    const lacking = chk.ok ? '<div class="good" style="font-size:14px">Condițiile sunt îndeplinite.</div>'
      : `<div class="warnt" style="font-size:13px">Condiție care lipsește:</div><ul class="l bad">${chk.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>`;
    const col1 = `<div class="col"><div class="sec"><h3>Condiții</h3>${lacking}
        <div class="kv" style="margin-top:6px"><span>Rebornuri</span><b>${p.rebirths} / ${p.maxRebirths}</b></div>
        <div class="kv"><span>Victorii în ascensiunea curentă</span><b>${p.ascensionBossWins}</b></div><div class="kv"><span>Nivel</span><b>${p.level}</b></div></div>
      <div class="sec"><h3>Ce păstrezi</h3><ul class="l keep"><li>Tot echipamentul și inventarul</li><li>Magiile deblocate și evoluțiile alese</li><li>Măiestria fiecărei magii</li><li>Bronzul (${p.bronze})</li><li>Runele permanente (${p.permanentRunes.length ? p.permanentRunes.map(effName).join(', ') : 'niciuna încă'})</li></ul></div></div>`;
    const col2 = `<div class="col"><div class="sec"><h3>Ce pierzi</h3><ul class="l lose"><li>Nivelul: revii la 1 (acum ${p.level})</li><li>XP-ul: ${p.xp} se resetează</li><li>Piesele cu cerință de nivel devin inactive până le atingi iar</li></ul>
        <div class="small" style="margin-top:4px">Pentru următoarea ascensiune trebuie să-l învingi din nou pe Turnător.</div></div>
      <div class="sec"><h3>Ce câștigi</h3><ul class="l keep"><li>+1 reborn (vei avea ${p.rebirths + 1})</li><li>O rună permanentă, activă din prima cameră</li></ul>
        ${chk.preview.length ? `<div class="tiny" style="margin-top:4px">${chk.preview.map(esc).join('<br>')}</div>` : ''}</div></div>`;
    const choices = chk.runeChoices.map(r => `<button class="opt${rb.rune === r ? ' sel' : ''}" data-rune="${r}"><b style="color:#c79bff;font-weight:normal;font-size:15px">${esc(effName(r))}</b><div class="small">${esc(EFFECTS[r].desc)}</div></button>`).join('');
    let confirm = '';
    if (rb.confirming && !rb.res?.ok) {
      const can = !rb.sent && chk.ok && (chk.runeChoices.length < 2 || rb.rune !== null);
      confirm = `<div class="confirm"><b>Ești sigur? Rebornul nu se poate anula.</b>
        <div class="acts"><button class="b warn" data-a="rbyes"${can ? '' : ' disabled'}>${rb.sent ? 'Se trimite…' : 'Confirmă rebornul'}</button><button class="b ghost" data-a="rbno"${rb.sent ? ' disabled' : ''}>Renunț</button></div>
        ${rb.res ? `<div class="bad" style="margin-top:4px">${esc(rb.res.t)}</div>` : ''}</div>`;
    } else if (rb.res?.ok) confirm = `<div class="good" style="margin-top:8px">${esc(rb.res.t)}</div>`;
    else confirm = `<div class="acts"><button class="b warn" data-a="rbstart"${chk.ok && (chk.runeChoices.length < 2 || rb.rune) ? '' : ' disabled'}>Reborn…</button>${chk.ok && chk.runeChoices.length > 1 && !rb.rune ? '<span class="small">Alege mai întâi runa permanentă.</span>' : ''}</div>`;
    const col3 = `<div class="col"><div class="sec"><h3>Runa permanentă</h3>${choices ? `<div style="display:flex;flex-direction:column;gap:6px">${choices}</div>` : '<div class="small">Ai deja toate runele disponibile.</div>'}</div>
      ${rb.rune ? `<div class="comb"><div class="small">Combinația cu atelierul</div>${combo(rb.rune)}</div>` : `<div class="sec"><div class="small">Efecte active acum: ${eff.length ? eff.map(x => esc(effName(x.id))).join(', ') : 'niciunul'}.</div></div>`}
      ${confirm}</div>`;
    return col1 + col2 + col3;
  }

  // ───────────────────────── Evenimente ─────────────────────────

  private onChange(e: Event) {
    const t = e.target as HTMLSelectElement;
    if (t.dataset.pref && this.be.setPrefs) {
      const k = t.dataset.pref, v = k === 'novaReserve' ? (t as unknown as HTMLInputElement).checked : t.value;
      void this.act(() => this.be.setPrefs!({ [k]: v } as Partial<UiPrefs>), 'Preferința a fost salvată.'); return;
    }
    if ('count' in t.dataset) { this.gate.count = Math.max(1, Math.min(10, Number(t.value) || 1)); this.render(); }
  }

  private onClick(e: Event) {
    const t = e.target as HTMLElement;
    const mg = t.closest<HTMLElement>('[data-magic]');
    if (mg) { void this.act(() => this.be.claimChoice(mg.dataset.magic!, mg.dataset.opt!), 'Binecuvântarea a fost revendicată.'); return; }
    const inv = t.closest<HTMLElement>('[data-inv]');
    if (inv) { this.sel = { src: 'inv', id: inv.dataset.inv! }; this.sellConfirm = null; this.msg = null; this.render(); return; }
    const shop = t.closest<HTMLElement>('[data-shop]');
    if (shop) { this.sel = { src: 'shop', id: shop.dataset.shop! }; this.sellConfirm = null; this.msg = null; this.render(); return; }
    const sk = t.closest<HTMLElement>('[data-skill]:not([data-a])');
    if (sk) { this.skillSel = sk.dataset.skill as SkillId; this.render(); return; }
    const dg = t.closest<HTMLElement>('[data-dg]'); if (dg) { this.gate.dungeon = dg.dataset.dg as DungeonId; if (this.gate.diff === 'veteran' && this.be.view()!.dungeons[this.gate.dungeon].wins < 1) this.gate.diff = 'normal'; this.gate.pursuit = null; this.render(); return; }
    const df = t.closest<HTMLElement>('[data-diff]'); if (df && !(df as HTMLButtonElement).disabled) { this.gate.diff = df.dataset.diff as Difficulty; this.render(); return; }
    const pu = t.closest<HTMLElement>('[data-pu]'); if (pu) { this.gate.pursuit = pu.dataset.pu || null; this.render(); return; }
    const ru = t.closest<HTMLElement>('[data-rune]'); if (ru) { this.rb.rune = ru.dataset.rune as EffectId; this.render(); return; }
    const b = t.closest<HTMLElement>('[data-a]'); if (!b || (b as HTMLButtonElement).disabled) return;
    const p = this.be.view(); if (!p) return;
    switch (b.dataset.a) {
      case 'close': this.close(); break;
      case 'equip': void this.act(() => this.be.equip(b.dataset.id!), 'Echipat.'); break;
      case 'unequip': void this.act(() => this.be.unequip(b.dataset.slot as GearSlot), 'Piesa a fost scoasă.'); break;
      case 'buy': void this.act(() => this.be.buy(b.dataset.base!), 'Cumpărat. Piesa e în inventar.'); break;
      case 'sell': {
        const it = p.inventory.find(i => i.id === b.dataset.id);
        if (it && it.rarity !== 'comun') { this.sellConfirm = it.id; this.render(); }
        else void this.act(async () => { const r = await this.be.sell(b.dataset.id!); if (r.ok) this.sel = null; return r; }, 'Vândut.');
        break;
      }
      case 'sellyes': this.sellConfirm = null; void this.act(async () => { const r = await this.be.sell(b.dataset.id!); if (r.ok) this.sel = null; return r; }, 'Vândut.'); break;
      case 'sellno': this.sellConfirm = null; this.render(); break;
      case 'slot': {
        const slot = b.dataset.slot as SkillSlot, s = b.dataset.skill as SkillId, other: SkillSlot = slot === 'q' ? 'e' : 'q';
        const next = { q: p.skills.q, e: p.skills.e }; const old = next[slot];
        next[slot] = s; if (next[other] === s) next[other] = old; // schimbă locurile dacă magia e deja pe celălalt slot
        void this.act(() => this.be.setSkills(next.q, next.e), `${SKILLS[s].name} e acum pe ${slot.toUpperCase()}.`);
        break;
      }
      case 'evo': { const eff = (b.dataset.eff || null) as EffectId | null; void this.act(() => this.be.setEvolution(b.dataset.skill as SkillId, eff), eff ? `Evoluție activă: ${effName(eff)}.` : 'Evoluția a fost dezactivată.'); break; }
      case 'yard': this.close(); this.cb.onTryYard?.(); break;
      case 'go': void this.go(); break;
      case 'rbstart': this.rb.confirming = true; this.rb.id = newRequestId(); this.rb.sent = false; this.rb.res = null; this.render(); break;
      case 'rbno': this.rb.confirming = false; this.render(); break;
      case 'rbyes': void this.doReborn(); break;
    }
  }

  private async go() {
    const g = this.gate;
    const req: ExpeditionRequest = { dungeon: g.dungeon, difficulty: g.diff, count: g.count, pursuit: g.pursuit, auto: g.count > 1 };
    try {
      const pu = await this.be.setPursuit(g.pursuit); if (!pu.ok) { this.flash(false, pu.error ?? 'Obiectul urmărit nu s-a putut seta.'); return; }
      const r = await this.be.startExpedition(req);
      if (!r.ok) { this.flash(false, r.error ?? 'Expediția nu a putut porni.'); return; }
    } catch { this.flash(false, 'Eroare de conexiune. Încearcă din nou.'); return; }
    this.close();
    this.cb.onStartExpedition?.(req);
  }

  /** O singură cerere per confirmare: `sent` blochează dublul clic, `requestId` face și serverul idempotent. */
  private async doReborn() {
    const rb = this.rb; if (rb.sent) return;
    rb.sent = true; this.render();
    try {
      const r = await this.be.reborn(rb.rune, rb.id);
      rb.res = r.applied ? { ok: true, t: 'Ai renăscut. Începi din nou de la nivelul 1, cu runa nouă.' } : r.error ? { ok: false, t: r.error } : { ok: true, t: 'Rebornul fusese deja aplicat.' };
    } catch { rb.res = { ok: false, t: 'Nu s-a putut trimite cererea. Încearcă din nou.' }; }
    if (!rb.res.ok) rb.sent = false; else rb.confirming = false;
    this.render();
  }
}
