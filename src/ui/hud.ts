import { EFFECTS, GEAR_EFFECTS, SKILLS } from '../sim/content/catalog';
import { nearNpc } from '../sim/hub';
import { skillCooldown } from '../sim/skills';
// Interfață DOM peste canvas (în română): ecran de start, HUD, alegerea modificării, ecrane de final. (Iris)
// #ui are pointer-events: none; doar butoanele/cărțile/ecranele modale captează mouse-ul, deci jocul rămâne jucabil.
import { CFG } from '../sim/config';
import type { ControlMode, EffectId, GameEvent, GearEffectId, ModId, Phase, RuneId, SkillId } from '../sim/types';
import type { World } from '../sim/world';
import type { RewardNotice, SeriesState } from '../profile/service';
import { esc, rewardHtml } from './refuge';
import { SKILL_ICON, SOURCE_LABEL, buildSentences, choiceCardsHtml, magicChoiceHtml } from './windows';
import type { WindowsBackend } from './windows-types';
import type { ProfileService } from '../profile/service';

export interface HudCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onChooseMod: (m: ModId) => void;
  onToggleMute: () => boolean | void;
  /** Alegerea runei la Altar (Atlas o leagă de rețea / simulare). */
  onChooseRune?: (r: RuneId) => void;
  /** Schimbarea modului de control (manual / auto-luptă / auto-dungeon). */
  onSetMode?: (m: ControlMode) => void;
  /** Deschide Refugiul (butoane în ecranul de start și în ecranele de final). */
  onOpenRefuge?: () => void;
  /** „Pornește următoarea expediție” de pe ecranul de pradă (restart cu noul loadout). */
  onNextExpedition?: () => void;
  /** „Oprește după această expediție”. */
  onStopSeries?: () => void;
  /** Acceptă seria propusă de coleg. */
  onAcceptSeries?: () => void;
  /** Propune o serie de n expediții (1–10), de pe ecranul de victorie. */
  onProposeSeries?: (n: number) => void;
  /** „Întoarce-te în piață” (ecranul final): GameScene intră în hub. */
  onReturnToHub?: () => void;
}

/** Starea efectelor de luptă citită de HUD (Atlas: `player.fx`, completat de simulare; câmpurile lipsă = inactiv). */
export interface PlayerFx { overcharge?: number; overchargeMax?: number; primedBolt?: boolean; spearIgnited?: boolean; stormCenter?: boolean }
const NPC_LABEL: Record<string, string> = { smith: 'la fierar', runes: 'la atelier', gate: 'la poartă', reborn: 'la altar' };

/** Informații de afișare pentru orice efect (cu fallback la catalogul unic). */
function runeInfo(id: RuneId) {
  const e = EFFECTS[id];
  return RUNES[id] ?? { name: e?.name ?? id, cls: '', effect: e?.desc ?? '', icon: '' };
}

const RUNES: Partial<Record<RuneId, { name: string; effect: string; icon: string; cls: string }>> = {
  chain_bolt: {
    name: 'Fulger în lanț', cls: 'hook',
    effect: 'Fulgerul (Q) sare de la ținta lovită la un alt inamic apropiat și îl rănește și pe acesta.',
    icon: '<svg viewBox="0 0 64 36"><path d="M8 8 L24 18 L16 20 L34 30 M34 30 L40 16 L50 22 L58 8" stroke="#eafcff" stroke-width="3.5" fill="none" stroke-linejoin="round"/><path d="M8 8 L24 18 L16 20 L34 30 M34 30 L40 16 L50 22 L58 8" stroke="#4fe3ff" stroke-width="1.5" fill="none"/></svg>',
  },
  explosive_seal: {
    name: 'Jar exploziv', cls: 'ember',
    effect: 'Sigiliul de jar (E) explodează când se stinge și aruncă inamicii din jur.',
    icon: '<svg viewBox="0 0 64 36"><ellipse cx="32" cy="22" rx="24" ry="10" stroke="#ffd24a" stroke-width="3" fill="none"/><path d="M32 4 L36 16 L48 12 L40 22 L50 30 L36 27 L32 36 L28 27 L14 30 L24 22 L16 12 L28 16 Z" fill="#ff7a1a" opacity=".85"/></svg>',
  },
};
const MODE_LABEL: Record<ControlMode, string> = { manual: 'Manual', auto_combat: 'Auto-luptă', auto_dungeon: 'Auto-dungeon' };
const ICON_BOLT = '<svg viewBox="0 0 24 24"><path d="M13 2 L5 14 h6 l-2 8 L19 9 h-6 z" fill="#eafcff" stroke="#4fe3ff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
const ICON_SEAL = '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="13" rx="10" ry="6" fill="none" stroke="#ffd24a" stroke-width="1.6"/><path d="M12 3 c3 3 5 5 2 9 c-1 -2 -2 -2 -2 -4 c-3 3 -3 5 -1 7 c-4 -1 -5 -5 -2 -8 z" fill="#ff7a1a"/></svg>';

const MODS: Record<'split_hook' | 'ember_chain', { name: string; cls: string; effect: string; utility: string; icon: string }> = {
  split_hook: {
    name: 'Cârlig despicat', cls: 'hook',
    effect: 'La rechemare, vârful suliței se despică și agață primul inamic ușor lovit, târându-l după el până la tine. Acolo rămâne amețit o secundă.',
    utility: '<b>Utilitate:</b> controlezi lupta — scoți un Nituitor din spatele grupului, îl aduci la lovitura scurtă și câștigi o pauză. Pe boss nu agață, ci îl sfâșie (daune în plus).',
    icon: '<svg viewBox="0 0 64 36"><path d="M4 18 H40" stroke="#4fe3ff" stroke-width="4"/><path d="M40 18 L58 18 M40 18 L52 6 M40 18 L52 30" stroke="#eafcff" stroke-width="3.5" fill="none" stroke-linecap="round"/></svg>',
  },
  ember_chain: {
    name: 'Jar pe lanț', cls: 'ember',
    effect: 'Traseul de întoarcere al suliței lasă o dâră de jar auriu care arde inamicii ce o calcă, două secunde și ceva.',
    utility: '<b>Utilitate:</b> controlezi spațiul — recheamă sulița printr-un coridor ca să-l blochezi cu foc, ori pe lângă tine ca să ții Zgurile la distanță în timp ce te retragi.',
    icon: '<svg viewBox="0 0 64 36"><path d="M4 26 Q18 10 32 22 T60 14" stroke="#ffd24a" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M14 28 Q20 12 24 26 M34 26 Q40 10 44 24" stroke="#ff7a1a" stroke-width="3" fill="none"/></svg>',
  },
};

const SPEAR: Record<string, { t: string; cls: string }> = {
  held: { t: 'În mână', cls: '' },
  flying: { t: 'În zbor', cls: 'fly' },
  embedded: { t: 'Înfiptă — clic dreapta o recheamă', cls: 'stuck' },
  returning: { t: 'Revine', cls: 'back' },
};

const ICON_ON = '<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 5.5c1.5 1.5 1.5 3.500 0 5M12.800 3.800c2.500 2.500 2.500 5.900 0 8.400" stroke="currentColor" fill="none" stroke-width="1.300"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 5l4 6M15 5l-4 6" stroke="currentColor" fill="none" stroke-width="1.400"/></svg>';

/** Expediția curentă e în Cripta Ecourilor? */
function isCrypt(w: { dungeon?: unknown }): boolean {
  const d = w.dungeon as { dungeonId?: string; id?: string } | undefined;
  return (d?.dungeonId ?? d?.id ?? '').includes('crypt');
}

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class Hud {
  private root: HTMLElement;
  private screen!: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private lastKey = '';
  private msgUntil = 0;
  private muted = false;
  private helpOpen = true;
  private lastHp = -1;
  private prevMod: ModId = 'none';
  private curMod: ModId = 'none';
  private cache: Record<string, string> = {};
  private runeOffers: RuneId[] = [];
  private reward: RewardNotice | null = null;
  private series: SeriesState | null = null;
  private localPid = '';
  private endW: World | null = null;
  private svc: ProfileService | null = null;
  private serieN = 3;
  private be: WindowsBackend | null = null;
  /** Indicația NPC în HUD la `nearNpc` (oprește-o dacă o desenează lumea). */
  /** Indicația NPC e desenată deja în lume (Iris A); HUD-ul n-o mai dublează. */
  showNpcPrompt = false;

  constructor(private cb: HudCallbacks) {
    this.root = document.getElementById('ui')!;
    try { const m = localStorage.getItem('cdf_lastMod'); if (m === 'split_hook' || m === 'ember_chain') this.prevMod = m; } catch { /* fără stocare */ }
    this.root.innerHTML = `
      <div id="hud-tl" class="panel-box">
        <div class="lbl"><span>Viață</span><span id="hp-n"></span></div>
        <div class="bar"><i class="ghost" id="hp-ghost"></i><i id="hp-fill"></i></div>
        <div class="lbl"><span>Eschivă <span class="small">[Space]</span></span><span id="dash-n"></span></div>
        <div class="bar dash" id="dash-bar"><i id="dash-fill"></i></div>
        <div class="row"><span class="small">Suliță</span><span class="chip spear" id="spear-chip"></span></div>
        <div class="row" id="mod-row"><span class="small">Modificare</span><span class="chip mod" id="mod-chip"></span></div>
        <div class="skills" id="skills">
          <div class="skill" id="sk-q" title="Fulger"><span class="k">Q</span><span class="ic" id="sk-q-ic">${ICON_BOLT}</span><i class="cd" id="sk-q-cd"></i><span class="n" id="sk-q-n"></span><span class="rb" id="sk-q-rb"></span><span class="v" id="sk-q-v"></span></div>
          <div class="skill" id="sk-e" title="Sigiliu de jar"><span class="k">E</span><span class="ic" id="sk-e-ic">${ICON_SEAL}</span><i class="cd" id="sk-e-cd"></i><span class="n" id="sk-e-n"></span><span class="rb" id="sk-e-rb"></span><span class="v" id="sk-e-v"></span></div>
          <div class="runes" id="runes"></div>
        </div>
        <div class="fxrow" id="fxrow">
        </div>
      </div>
      <div id="hud-tr" class="panel-box">
        <div class="lbl"><span>Control</span><span id="mode-st"></span></div>
        <div class="modes"><button class="mbtn" data-m="manual">Manual</button><button class="mbtn" data-m="auto_combat">Auto-luptă</button><button class="mbtn" data-m="auto_dungeon">Auto-dungeon</button></div>
      </div>
      <div id="hud-down" class="panel-box"></div>
      <div id="hud-mate" class="panel-box" style="position:absolute;left:16px;top:262px;width:250px;padding:8px 12px;display:none"></div>
      <div id="hud-top">
        <div id="room-name"></div>
        <div id="boss"><div class="nm" id="boss-nm">Turnătorul</div><div class="bar"><i id="boss-fill"></i></div></div>
        <div id="objective" class="panel-box"></div>
        <div id="gate-msg"></div>
        <div id="auto-ind"></div>
        <div id="series-box"></div>
      </div>
      <div id="hud-msg"></div>
      <div id="npc-prompt"></div>
      <div id="hud-help" class="panel-box">
        <div><kbd>W A S D</kbd>mișcare</div>
        <div><kbd>Clic stânga</kbd>lovitură scurtă (combo de 3)</div>
        <div class="sp"><kbd>Clic dreapta</kbd>aruncă sulița / o recheamă</div>
        <div class="bolt"><kbd>Q</kbd>Fulger (spre cursor)</div>
        <div class="seal"><kbd>E</kbd>Sigiliu de jar (zonă de foc)</div>
        <div><kbd>Space</kbd>eschivă (te face invulnerabil o clipă)</div>
        <div class="small" style="margin-top:4px">Sulița lovește tare la <b>retur</b>: așază-te ca drumul ei înapoi să treacă prin inamici.</div>
      </div>
      <div id="hud-br">
        <button class="ibtn" id="b-help" title="Arată / ascunde comenzile (H)">Comenzi [H]</button>
        <button class="ibtn" id="b-mute" title="Sunet pornit / oprit (M)"></button>
      </div>
      <div id="screen"></div>`;
    this.screen = this.root.querySelector('#screen')!;
    for (const id of ['hud-tr', 'hud-down', 'room-name', 'gate-msg', 'boss-nm', 'mode-st', 'sk-q', 'sk-e', 'sk-q-cd', 'sk-e-cd', 'sk-q-n', 'sk-e-n', 'sk-q-rb', 'sk-e-rb', 'sk-q-v', 'sk-e-v', 'runes', 'hud-mate', 'hud-tl', 'hud-top', 'hud-help', 'hud-br', 'hp-n', 'hp-fill', 'hp-ghost', 'dash-n', 'dash-bar', 'dash-fill', 'spear-chip', 'mod-chip', 'boss', 'boss-fill', 'objective', 'hud-msg', 'series-box', 'b-mute', 'b-help', 'sk-q-ic', 'sk-e-ic', 'fxrow', 'mod-row', 'auto-ind', 'npc-prompt']) this.el[id] = this.root.querySelector('#' + id)!;
    this.el['b-mute'].addEventListener('click', () => { const m = this.cb.onToggleMute(); this.setMuted(typeof m === 'boolean' ? m : !this.muted); });
    this.el['b-help'].addEventListener('click', () => this.toggleHelp());
    this.el['hud-tr'].querySelectorAll<HTMLElement>('.mbtn').forEach(b => b.addEventListener('click', () => this.cb.onSetMode?.(b.dataset.m as ControlMode)));
    window.addEventListener('keydown', ev => {
      if (this.lastKey !== 'rune') return;
      const n = ev.code === 'Digit1' ? 0 : ev.code === 'Digit2' ? 1 : -1;
      if (n >= 0 && this.runeOffers[n]) this.cb.onChooseRune?.(this.runeOffers[n]);
    });
    this.setMuted(false);
  }

  private set(key: string, html: string, id = key) {
    if (this.cache[key] !== html) { this.cache[key] = html; this.el[id].innerHTML = html; }
  }

  toggleHelp() { this.helpOpen = !this.helpOpen; this.el['hud-help'].style.display = this.helpOpen ? 'block' : 'none'; }

  showStart() {
    this.hideHud();
    this.screen.innerHTML = `<div class="scr">
      <h1>Clopotul de Fier</h1>
      <div class="sub">O turnătorie părăsită. Un clopot crăpat. O suliță cu lanț.</div>
      <div class="ctl">
        <div><kbd>W A S D</kbd>mișcare</div><div><kbd>Space</kbd>eschivă</div>
        <div><kbd>Clic stânga</kbd>lovitură scurtă</div><div><kbd>Clic dreapta</kbd>aruncă / recheamă sulița</div>
        <div><kbd>Q</kbd>Fulger</div><div><kbd>E</kbd>Sigiliu de jar</div>
        <div><kbd>M</kbd>sunet pornit / oprit</div><div><kbd>H</kbd>arată / ascunde comenzile</div>
      </div>
      <button class="big" id="b-start">Intră în turnătorie</button>
      ${this.cb.onOpenRefuge ? '<button class="big alt" id="b-refuge">Refugiu</button>' : ''}
      <div class="note">Sfat: sulița lovește mult mai tare pe drumul de întoarcere. Aruncă-o dincolo de inamici, apoi cheam-o prin ei. (Enter / Space)</div>
    </div>`;
    this.screen.style.display = 'flex';
    this.screen.querySelector('#b-start')!.addEventListener('click', () => this.cb.onStart());
    this.screen.querySelector('#b-refuge')?.addEventListener('click', () => this.cb.onOpenRefuge?.());
    this.lastKey = '';
  }

  private hideHud() { for (const k of ['hud-mate', 'hud-tl', 'hud-tr', 'hud-down', 'hud-top', 'hud-help', 'hud-br']) this.el[k].style.display = 'none'; }

  showPlaying() {
    this.screen.style.display = 'none'; this.screen.innerHTML = '';
    this.lastKey = ''; this.lastHp = -1; this.cache = {}; this.reward = null; this.endW = null; this.renderSeries();
    if (this.curMod !== 'none') this.prevMod = this.curMod;
    this.curMod = 'none';
    this.el['hud-tl'].style.display = 'block'; this.el['hud-top'].style.display = 'block'; this.el['hud-tr'].style.display = 'block';
    this.el['hud-br'].style.display = 'flex'; this.el['hud-help'].style.display = this.helpOpen ? 'block' : 'none';
    this.el['hud-msg'].style.opacity = '0';
    document.getElementById('hurt')!.className = '';
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.el['b-mute'].innerHTML = (m ? ICON_OFF : ICON_ON) + (m ? 'Sunet oprit [M]' : 'Sunet [M]');
  }

  confirmRestart() { return true; }

  /** Leagă serviciul de profil: ecranul de pradă arată compararea și butonul „Echipează”. */
  setProfileService(svc: ProfileService) {
    this.svc = svc;
    svc.onChange(() => { if (this.endW && this.lastKey.match(/^(victory|defeat)$/)) this.showEnd(this.endW); });
  }

  /** Leagă backend-ul ferestrelor (ghidaj în piață, alegerea 1-din-2 și build-ul pe ecranul final). */
  setBackend(be: WindowsBackend) {
    this.be = be;
    be.onChange(() => { if (this.endW && this.lastKey.match(/^(victory|defeat)$/)) this.showEnd(this.endW); });
  }

  /** Recompensa personală după expediție (loot + XP); se afișează pe ecranul de final. */
  showReward(n: RewardNotice) { this.reward = n; if (this.endW && this.lastKey.match(/^(victory|defeat)$/)) this.showEnd(this.endW); }

  /** Starea seriei de expediții (null = fără serie). */
  setSeries(s: SeriesState | null, localPid: string) {
    const k = JSON.stringify(s) + localPid;
    if (k === this.cache['__series']) return;
    this.cache['__series'] = k;
    this.series = s; this.localPid = localPid;
    this.renderSeries();
    if (this.endW && this.lastKey.match(/^(victory|defeat)$/)) this.showEnd(this.endW);
  }

  /** Textul seriei: [stare scurtă, acțiune?]. */
  private seriesInfo(): { line: string; accept: boolean; stop: boolean } | null {
    const s = this.series;
    if (!s || (s.total <= 1 && !s.ended)) return null;
    const me = this.localPid;
    if (s.ended) {
      const msg = s.ended === 'completed' ? `Seria s-a încheiat: ${s.total}/${s.total}`
        : s.ended === 'stopped' ? `Seria a fost oprită${s.stoppedBy ? ' de ' + esc(s.stoppedBy) : ''} după ${Math.max(0, s.index)}/${s.total}`
        : `Seria s-a încheiat prin înfrângere (${Math.max(0, s.index - 1)}/${s.total} reușite)`;
      return { line: msg, accept: false, stop: false };
    }
    if (!s.active) {
      const ids = Object.keys(s.accepted);
      const mine = !!s.accepted[me];
      if (!mine) return { line: `Prietenul a propus o serie de ${s.total} — Acceptă`, accept: true, stop: false };
      return { line: `Serie de ${s.total}: aștepți acceptul colegului (${ids.filter(i => s.accepted[i]).length}/${ids.length})`, accept: false, stop: false };
    }
    let line = `Expediția ${s.index} din ${s.total}`;
    if (s.stopAfterCurrent) line += ' — se oprește după aceasta';
    if (s.nextIn > 0) line += ` · Următoarea expediție în ${Math.ceil(s.nextIn)}s`;
    return { line, accept: false, stop: !s.stopAfterCurrent };
  }

  private renderSeries() {
    const i = this.seriesInfo();
    const box = this.el['series-box'];
    if (!i) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    box.innerHTML = `<span class="ser">${i.line}</span>${i.accept ? ' <button class="ibtn" id="b-sacc-hud">Acceptă</button>' : ''}${i.stop ? ' <button class="ibtn" id="b-sstop-hud">Oprește după această expediție</button>' : ''}`;
    box.querySelector('#b-sacc-hud')?.addEventListener('click', () => this.cb.onAcceptSeries?.());
    box.querySelector('#b-sstop-hud')?.addEventListener('click', () => this.cb.onStopSeries?.());
  }

  private localMod(w: World): ModId {
    const lid = (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
    return (w.players.find(q => q.id === lid) ?? w.players[0]).mod;
  }

  /** Ghidajul din piață pentru următorul obiectiv, din profil (prima vizită: direct spre poartă). */
  private hubGuide(w: World): string {
    const be = this.be, p = be?.view();
    const lid = (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
    const lp = w.players.find(q => q.id === lid) ?? w.players[0];
    const near = nearNpc(lp);
    const goto = (npc: string, t: string) => `${near?.id === npc ? '<b>E</b> — ' : ''}${t}`;
    if (!p) return 'Piața Clopotului — plimbă-te și vorbește cu meșterii';
    const wins = p.totalBossWins + p.dungeons.foundry.wins + p.dungeons.crypt.wins;
    if (wins === 0 && !p.inventory.length) return goto('gate', 'Poarta te așteaptă — <b>Poarta Expedițiilor</b>');
    if (p.pendingChoice) return 'Ai o piesă de ales din prada Turnătorului — vezi ecranul de final sau apasă <b>C</b>';
    const free = p.inventory.find(i => !p.equipped[i.slot] && i.levelReq <= p.level);
    if (free) return goto('smith', `Mergi <b>la fierar</b> să echipezi ${esc(free.name.toLowerCase())} (sau apasă <b>C</b>)`);
    const evoReady = p.unlockedSkills.find(sk => { const m = p.mastery[sk]; return m && !p.evolutions[sk] && m.points >= m.thresholds[0]; });
    if (evoReady) return goto('runes', `Mergi <b>la atelier</b>: ${esc(SKILLS[evoReady].name)} are o evoluție de activat`);
    const loose = p.unlockedSkills.find(sk => p.skills.q !== sk && p.skills.e !== sk && sk !== 'bolt' && sk !== 'seal');
    if (loose) return goto('runes', `Mergi <b>la atelier</b>: pune ${esc(SKILLS[loose].name)} pe Q sau E`);
    if (be!.rebornCheck()?.ok) return goto('reborn', '<b>Altarul de Reborn</b> e gata pentru tine');
    return goto('gate', 'Poarta te așteaptă — <b>Poarta Expedițiilor</b>');
  }

  private objective(w: World): string {
    const alive = w.enemies.filter(e => e.alive);
    const foes = alive.filter(e => e.kind !== 'dummy').length;
    const dummies = alive.filter(e => e.kind === 'dummy').length;
    const ph: Phase = w.phase;
    if (ph === 'hub') return this.hubGuide(w);
    if (ph === 'expedition') {
      const d = w.dungeon, pr = d.progress;
      const prog = pr.max > 0 && pr.max < 100 ? ` <b>(${Math.min(pr.cur, pr.max)}/${pr.max})</b>` : '';
      return d.gateOpen ? 'Poarta e deschisă — treci la următoarea cameră' : `${d.objective}${prog}`;
    }
    switch (ph) {
      case 'tutorial': return dummies > 0 ? `Sparge manechinele — doar <b>la retur</b> (au mai rămas ${dummies})` : 'Bine! Pregătește-te de luptă';
      case 'wave1': return `Valul 1 — învinge <b>Zgurile</b> (${foes})`;
      case 'wave2': return `Valul 2 — <b>Nituitorii</b> trag de departe; rechemarea prin grup lovește mai tare (${foes})`;
      case 'reward': return w.pickups.some(p => p.kind === 'relic') ? 'Ia <b>obiectul strălucitor</b> din lumina aurie' : 'Alege o modificare a rechemării';
      case 'wave3': return `Valul 3 — rezistă și învinge (${foes})`;
      case 'bossIntro': return 'Clopotul se trezește…';
      case 'boss': {
        const b = alive.find(e => e.kind === 'boss');
        if (isCrypt(w)) {
          if (b && (b.state === 'stunned' || b.vulnerable)) return '<b>Cantorul tace!</b> Lovește-l acum';
          if (w.dungeon?.boss?.phase2) return 'Cantorul strigă — <b>ecourile se dublează</b>; citește traseul și mută-te înainte de repetare';
          return 'Învinge <b>Cantorul Orb</b> — ecourile repetă loviturile după o clipă; Furtuna cu sulița în centru îl lovește din plin';
        }
        if (b && b.state === 'slamRecover') return '<b>Ciocan înfipt!</b> Contraatacă acum';
        if (b && (b.state === 'stunned' || b.vulnerable)) return '<b>Turnătorul e amețit!</b> Lovește-l';
        if (w.dungeon?.boss?.phase2) return 'Clopotul s-a crăpat — ferește-te de <b>cioburi</b> și de al doilea bat';
        return 'Învinge <b>Turnătorul</b> — fugi de ciocan, folosește sulița și atacă-l când rămâne înfipt';
      }
      case 'victory': return 'Victorie';
      case 'defeat': return 'Ai căzut';
      default: return '';
    }
  }

  update(w: World, events: GameEvent[]) {
    const now = performance.now();
    const lid = (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
    const lp = w.players.find(q => q.id === lid) ?? w.players[0];
    const isMine = (pid?: string) => pid === undefined || pid === lp.id;
    for (const e of events) {
      if (e.type === 'message') { this.el['hud-msg'].textContent = e.text; this.msgUntil = now + e.duration * 1000; }
      else if (e.type === 'modeChanged' && isMine(e.pid) && e.takeover) { this.el['hud-msg'].textContent = 'Ai preluat controlul'; this.msgUntil = now + 3000; }
      else if (e.type === 'modChosen' && isMine(e.pid)) { this.curMod = e.mod; try { localStorage.setItem('cdf_lastMod', e.mod); } catch { /* ignorat */ } }
      else if (e.type === 'heroHurt' && isMine(e.pid)) { const h = document.getElementById('hurt')!; h.className = 'on'; requestAnimationFrame(() => requestAnimationFrame(() => { h.className = lp.hero.hp / lp.hero.maxHp < 0.3 ? 'low' : ''; })); }
    }
    this.el['hud-msg'].style.opacity = now < this.msgUntil ? '1' : '0';

    const h = lp.hero;
    const hpPct = Math.max(0, h.hp / h.maxHp) * 100;
    (this.el['hp-fill'] as HTMLElement).style.width = hpPct + '%';
    (this.el['hp-ghost'] as HTMLElement).style.width = hpPct + '%';
    this.set('hp-n', `${Math.ceil(h.hp)} / ${h.maxHp}`);
    if (h.hp / h.maxHp < 0.3 && h.alive) { const hu = document.getElementById('hurt')!; if (hu.className === '') hu.className = 'low'; }
    else if (h.hp / h.maxHp >= 0.3) { const hu = document.getElementById('hurt')!; if (hu.className === 'low') hu.className = ''; }

    const ready = h.dashCd <= 0;
    (this.el['dash-fill'] as HTMLElement).style.width = (ready ? 100 : (1 - h.dashCd / CFG.hero.dashCd) * 100) + '%';
    this.el['dash-bar'].className = 'bar dash' + (ready ? ' ready' : '');
    this.set('dash-n', ready ? '<span style="color:#9ff4ff">gata</span>' : h.dashCd.toFixed(1) + 's');

    const sp = SPEAR[lp.spear.state] ?? { t: lp.spear.state, cls: '' };
    this.set('spear-chip', sp.t);
    this.el['spear-chip'].className = 'chip spear ' + sp.cls;
    const mod = lp.mod;
    this.set('mod-chip', mod === 'none' ? '— nicio modificare —' : MODS[mod].name);
    this.el['mod-chip'].className = 'chip mod ' + (mod === 'none' ? '' : MODS[mod].cls === 'hook' ? 'hook' : 'ember');

    const boss = w.enemies.find(e => e.kind === 'boss' && e.alive);
    this.el['boss'].style.display = boss ? 'block' : 'none';
    const dgb = w.dungeon?.boss;
    if (boss) (this.el['boss-fill'] as HTMLElement).style.width = Math.max(0, (dgb ? dgb.hpFrac : boss.hp / boss.maxHp)) * 100 + '%';
    this.el['boss'].className = dgb?.phase2 ? 'p2' : '';
    const bossName = isCrypt(w) ? 'Cantorul Orb' : 'Turnătorul';
    this.set('boss-nm', dgb?.phase2 ? (isCrypt(w) ? 'Cantorul Orb — corul dublu' : 'Turnătorul — clopotul crăpat') : bossName);

    // Sloturile Q / E: ORICE magie echipată (pictogramă, nume, reîncărcare din erou) + efectele active cu sursele lor.
    const gear = (lp as unknown as { loadout?: { gear?: { sealDurationMul: number; boltCdMul: number } } }).loadout?.gear;
    const bm = gear?.boltCdMul ?? 1, sm = gear?.sealDurationMul ?? 1;
    const eff = w.activeEffects ? w.activeEffects(lp) : [];
    for (const k of ['q', 'e'] as const) {
      const sk = lp.skills?.[k] ?? (k === 'q' ? 'bolt' : 'seal');
      const { cd, max } = skillCooldown(h, sk);
      const busy = (cd ?? 0) > 0 && max !== undefined && max > 0;
      this.set(`sk-${k}-ic`, SKILL_ICON[sk]);
      (this.el[`sk-${k}-cd`] as HTMLElement).style.height = busy ? Math.min(100, (cd! / max!) * 100) + '%' : '0%';
      this.set(`sk-${k}-n`, busy ? cd!.toFixed(1) : '');
      const mine = eff.filter(x => (EFFECTS as Record<string, { skill: SkillId }>)[x.id]?.skill === sk);
      this.el[`sk-${k}`].className = 'skill' + (busy ? '' : ' ready') + (mine.length ? ' runed' : '');
      this.set(`sk-${k}-rb`, mine.length ? '★' : '');
      const note = sk === 'bolt' && bm !== 1 ? ` — reîncărcare ${(CFG.skills.bolt.cd * bm).toFixed(1)} s (din echipament)` : sk === 'seal' && sm !== 1 ? ` — durează ${(CFG.skills.seal.duration * sm).toFixed(1)} s (din echipament)` : '';
      this.el[`sk-${k}`].title = `${k.toUpperCase()}: ${SKILLS[sk].name}${note}${mine.length ? ' · ' + mine.map(x => EFFECTS[x.id as EffectId]?.name).join(', ') : ''}`;
      this.set(`sk-${k}-v`, sk === 'bolt' ? `${(CFG.skills.bolt.cd * bm).toFixed(1)}s` : sk === 'seal' ? `${(CFG.skills.seal.duration * sm).toFixed(1)}s` : (max ? `${max.toFixed(0)}s` : ''));
      this.el[`sk-${k}-v`].className = 'v' + ((sk === 'bolt' && bm !== 1) || (sk === 'seal' && sm !== 1) ? ' gear' : '');
    }
    this.set('runes', eff.length ? eff.map(x => {
      const nm = EFFECTS[x.id as EffectId]?.name ?? GEAR_EFFECTS[x.id as GearEffectId]?.name ?? x.id;
      const ds = EFFECTS[x.id as EffectId]?.desc ?? GEAR_EFFECTS[x.id as GearEffectId]?.desc ?? '';
      return `<span class="rchip" title="${esc(ds)}">${esc(nm)} ${x.sources.map(s => `<i class="src ${s}">${SOURCE_LABEL[s].t}</i>`).join('')}</span>`;
    }).join('') : '<span class="small">fără efecte</span>');

    // Efecte de luptă: încărcăturile Suprasarcinii, Fulger pregătit, suliță aprinsă, centrul furtunii.
    const ens = w.enemies.filter(e => e.alive);
    const ocN = Math.max(0, ...ens.map(e => e.ai.charge ?? 0));
    const fx: PlayerFx = {
      overcharge: ocN, primedBolt: !!h.boltPrimed, spearIgnited: !!lp.spear.ignited,
      stormCenter: w.hazards.some(z => z.kind === 'storm' && z.owner === lp.id && z.stage !== 'done' && (z.spearReady || z.centerActive)),
    };
    const hasOver = eff.some(x => x.id === 'overcharge');
    const maxOv = 3, ov = Math.max(0, Math.min(maxOv, fx.overcharge ?? 0));
    const chips: string[] = [];
    if (hasOver) chips.push(`<span class="fxc oc" title="${esc(EFFECTS.overcharge.desc)}">Suprasarcină ${Array.from({ length: maxOv }, (_, i) => `<i class="pip${i < ov ? ' on' : ''}"></i>`).join('')}</span>`);
    if (fx.primedBolt) chips.push('<span class="fxc primed" title="Returul a lovit doi inamici: următorul Fulger are un salt suplimentar.">Fulger pregătit</span>');
    if (fx.spearIgnited) chips.push('<span class="fxc lit" title="Sulița a traversat Sigiliul și arde țintele lovite.">Suliță aprinsă</span>');
    if (fx.stormCenter) chips.push('<span class="fxc storm" title="Sulița înfiptă conduce fulgerul în centrul triunghiului.">Centrul furtunii activ</span>');
    this.set('fxrow', chips.join(''));
    this.el['fxrow'].style.display = chips.length ? 'flex' : 'none';

    // Cameră, poartă, mod.
    const dg = w.dungeon;
    const hub = w.phase === 'hub';
    this.set('room-name', hub ? 'Piața Clopotului' : dg && !w.over && !boss ? `Camera ${dg.roomIndex + 1} din ${dg.roomCount} — ${dg.roomName}` : '');
    let gm = '';
    if (dg && dg.gateOpen && !w.over) {
      const mine = !dg.waiting.includes(lp.id);
      if (dg.inGate < dg.needed) gm = mine && dg.needed > 1 ? `Așteaptă colegul (${dg.inGate}/${dg.needed})` : `Mergi la poartă (${dg.inGate}/${dg.needed})`;
      else gm = 'Trecem…';
    }
    this.set('gate-msg', gm);
    this.el['gate-msg'].style.display = gm ? 'block' : 'none';
    this.el['hud-tr'].querySelectorAll<HTMLElement>('.mbtn').forEach(b => b.classList.toggle('on', b.dataset.m === lp.mode));
    this.set('mode-st', lp.mode === 'manual' ? '' : (lp.botStatus ? lp.botStatus : MODE_LABEL[lp.mode]));
    // Indicatorul de mod automat: mod + ce face acum automatizarea („Evită unda”, „Așteaptă colegul”).
    const autoOn = lp.mode !== 'manual' && !hub && !w.over;
    this.set('auto-ind', autoOn ? `<span class="aim">${MODE_LABEL[lp.mode]}</span>${lp.botStatus ? ` <b>${esc(lp.botStatus)}</b>` : ''} <span class="small">— mișcă-te sau apasă Manual ca să preiei controlul</span>` : '');
    this.el['auto-ind'].style.display = autoOn ? 'inline-block' : 'none';
    // În piață: HUD de luptă redus + indicația locului din apropiere.
    this.el['mod-row'].style.display = hub ? 'none' : 'flex';
    const np = hub && this.showNpcPrompt && h.alive ? nearNpc(lp) : null;
    this.set('npc-prompt', np ? `<span class="np-t">${esc(np.place)}</span> ${esc(np.prompt)}` : '');
    this.el['npc-prompt'].style.display = np ? 'block' : 'none';
    const rv = dg ? dg.revive[lp.id] : undefined;
    const down = !h.alive && !w.over;
    this.el['hud-down'].style.display = down ? 'block' : 'none';
    this.set('hud-down', down ? `Ai căzut — colegul te poate ridica${rv !== undefined ? ` <b>${Math.round(rv * 100)}%</b>` : ''}<div class="bar"><i style="width:${(rv ?? 0) * 100}%;background:#ffd27a"></i></div>` : '');
    this.set('objective', this.objective(w));

    // Panou „Coleg”: ascuns în solo.
    const mates = w.players.filter(q => q.id !== lp.id);
    const box = this.el['hud-mate'];
    box.style.display = mates.length ? 'block' : 'none';
    this.set('mate', mates.map(q => {
      const pct = Math.max(0, q.hero.hp / q.hero.maxHp) * 100;
      const col = ['#4fe3ff', '#6dff8a', '#c79bff', '#ffa8e8'][q.slot % 4];
      const st = !q.connected ? '<span style="color:#ff8a9a">deconectat</span>' : !q.hero.alive ? '<span style="color:#ff8a9a">căzut</span>' : '<span style="color:#9fe8a8">conectat</span>';
      const md = q.mode !== 'manual' ? `<div class="small" style="color:${col}">${MODE_LABEL[q.mode]}${q.botStatus ? ' — ' + q.botStatus : ''}</div>` : '';
      return `<div class="lbl"><span style="color:${col}">${q.name.replace(/</g, '&lt;')}</span><span>${st}</span></div>${md}<div class="bar" style="margin-bottom:4px"><i style="width:${pct}%;background:${col}"></i></div>`;
    }).join(''), 'hud-mate');

    this.runeOffers = (dg?.altar?.offers[lp.id] ?? []) as RuneId[];
    const key = lp.choosingMod ? 'choose' : lp.choosingRune && this.runeOffers.length ? 'rune' : w.over ? w.phase : 'play';
    if (key === this.lastKey) return;
    this.lastKey = key;
    if (key === 'choose') this.showChoose();
    else if (key === 'rune') this.showRune();
    else if (key === 'victory' || key === 'defeat') { this.endW = w; this.showEnd(w); }
    else { this.screen.style.display = 'none'; this.screen.classList.remove('light'); }
  }

  private showChoose() {
    const card = (id: 'split_hook' | 'ember_chain', n: number) => {
      const m = MODS[id];
      const tag = this.prevMod === id ? '<div class="tag">Alesă data trecută</div>' : this.prevMod !== 'none' ? '<div class="tag">Încearc-o pe aceasta</div>' : '';
      return `<button class="card ${m.cls}" id="m${n}"><span class="key">${n}</span>${m.icon}<h3>${m.name}</h3><div class="ef">${m.effect}</div><div class="ut">${m.utility}</div>${tag}</button>`;
    };
    this.screen.style.display = 'flex';
    this.screen.innerHTML = `<div class="scr"><h2 style="color:#ffd27a">Obiectul se aprinde în mâna ta</h2>
      <div class="sub" style="margin:4px 0 0">Alege cum se schimbă rechemarea suliței (clic sau tasta 1 / 2)</div>
      <div class="cards">${card('split_hook', 1)}${card('ember_chain', 2)}</div></div>`;
    this.screen.querySelector('#m1')!.addEventListener('click', () => { this.cb.onChooseMod('split_hook'); });
    this.screen.querySelector('#m2')!.addEventListener('click', () => { this.cb.onChooseMod('ember_chain'); });
  }

  private showRune() {
    const card = (id: RuneId, n: number) => {
      const m = runeInfo(id);
      return `<button class="card ${m.cls}" id="r${n}"><span class="key">${n}</span>${m.icon}<h3>${m.name}</h3><div class="ef">${m.effect}</div></button>`;
    };
    this.screen.style.display = 'flex';
    this.screen.classList.add('light');
    this.screen.innerHTML = `<div class="scr"><h2 style="color:#ffd27a">Altarul Runelor</h2>
      <div class="sub" style="margin:4px 0 0">Alege o rună (clic sau tasta 1 / 2). Apoi lovește ținta cu Q sau E.</div>
      <div class="cards">${this.runeOffers.map((r, i) => card(r, i + 1)).join('')}</div></div>`;
    this.runeOffers.forEach((r, i) => this.screen.querySelector('#r' + (i + 1))!.addEventListener('click', () => this.cb.onChooseRune?.(r)));
  }

  private endSeriesHtml(win: boolean): string {
    const i = this.seriesInfo();
    if (i) return `<div class="tip ser">${i.line}${i.accept ? ' <button class="ibtn" id="b-sacc">Acceptă</button>' : ''}${i.stop ? ' <button class="ibtn" id="b-sstop">Oprește după această expediție</button>' : ''}</div>`;
    if (win && this.cb.onProposeSeries) return `<div class="tip">Serie de expediții: <select id="sel-n">${Array.from({ length: 10 }, (_, k) => `<option value="${k + 1}"${this.serieN === k + 1 ? ' selected' : ''}>${k + 1}</option>`).join('')}</select> <button class="ibtn" id="b-spropose">Propune seria</button></div>`;
    return '';
  }

  /** „Cum ai jucat”: propozițiile din contoarele de build ale jucătorului local. */
  private endBuildHtml(w: World): string {
    const lid = (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
    const lp = w.players.find(q => q.id === lid) ?? w.players[0];
    const lines = buildSentences(lp?.build);
    return lines.length ? `<div class="buildl"><div class="h">Cum ai jucat</div>${lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>` : '';
  }

  /** Alegerea 1-din-2 după primul Turnător (cărți mari, cu comparare). */
  private endChoiceHtml(): string {
    const p = this.be?.view();
    if (!this.be || !p) return '';
    const magic = p.pendingMagic ? `<div class="reward" style="max-width:720px;text-align:center;border-color:#4fe3ff">${magicChoiceHtml(p.pendingMagic, true)}</div>` : '';
    if (!p.pendingChoice) return magic;
    return magic + `<div class="reward" style="max-width:720px;text-align:center"><div class="rh">${esc(p.pendingChoice.title)}</div><div class="small">Alege una dintre cele două piese — cealaltă rămâne în pradă doar pentru această alegere.</div>${choiceCardsHtml(this.be, p, p.pendingChoice)}</div>`;
  }

  private showEnd(w: World) {
    const win = w.phase === 'victory', s = w.stats;
    this.screen.classList.remove('light');
    const autoNext = !!this.series?.active && !this.series.ended && !this.series.stopAfterCurrent && this.series.nextIn > 0 && win;
    const used = (this.localMod(w) !== 'none' ? this.localMod(w) : this.curMod);
    const other = used === 'split_hook' ? 'ember_chain' : used === 'ember_chain' ? 'split_hook' : null;
    const tip = other
      ? `Încearcă și <b>${MODS[other].name}</b> data viitoare — schimbă complet felul în care folosești rechemarea.`
      : '';
    this.screen.style.display = 'flex';
    this.screen.innerHTML = `<div class="scr end">
      <h2 class="${win ? 'win' : 'lose'}">${win ? 'Victorie' : 'Înfrângere'}</h2>
      <div class="sub" style="margin:0">${win ? (isCrypt(w) ? 'Cantorul a amuțit, iar ecourile se sting' : 'Turnătorul a căzut, iar clopotul tace') : 'Clopotul bate pentru tine'}</div>
      <div class="stats">
        <div><div class="v">${fmtTime(s.time)}</div><div class="k">Timp</div></div>
        <div><div class="v">${s.kills}</div><div class="k">Inamici învinși</div></div>
        <div><div class="v">${s.returnHits}</div><div class="k">Lovituri la retur</div></div>
        <div><div class="v">${used === 'none' ? '—' : MODS[used].name}</div><div class="k">Modificare</div></div>
      </div>
      ${this.endBuildHtml(w)}
      ${this.reward ? rewardHtml(this.reward, this.svc?.profile) : ''}
      ${this.endChoiceHtml()}
      ${this.endSeriesHtml(win)}
      ${tip && !this.reward ? `<div class="tip">${tip}</div>` : ''}
      <div>${autoNext ? '' : `${win && this.cb.onNextExpedition ? '<button class="big" id="b-next">Pornește următoarea expediție</button>' : ''}<button class="big${win && this.cb.onNextExpedition ? ' alt' : ''}" id="b-r">${win ? 'Pornește din nou (R)' : 'Reia expediția (R)'}</button>`}${this.cb.onReturnToHub ? '<button class="big alt" id="b-hub">Întoarce-te în piață</button>' : ''}${this.cb.onOpenRefuge && !this.be ? '<button class="big alt" id="b-refuge">Refugiu</button>' : ''}</div></div>`;
    this.screen.querySelector('#b-hub')?.addEventListener('click', () => this.cb.onReturnToHub?.());
    this.screen.querySelectorAll<HTMLElement>('[data-choice]').forEach(b => b.addEventListener('click', () => { void this.be?.claimChoice(b.dataset.choice!, b.dataset.item!); }));
    this.screen.querySelectorAll<HTMLElement>('[data-magic]').forEach(b => b.addEventListener('click', () => { void this.be?.claimChoice(b.dataset.magic!, b.dataset.opt!); }));
    this.screen.querySelector('#b-r')?.addEventListener('click', () => this.cb.onRestart());
    this.screen.querySelector('#b-next')?.addEventListener('click', () => this.cb.onNextExpedition?.());
    this.screen.querySelectorAll<HTMLElement>('[data-equip]').forEach(b => b.addEventListener('click', () => { void this.svc?.equip(b.dataset.equip!); }));
    this.screen.querySelector('#b-refuge')?.addEventListener('click', () => this.cb.onOpenRefuge?.());
    this.screen.querySelector('#b-sacc')?.addEventListener('click', () => this.cb.onAcceptSeries?.());
    this.screen.querySelector('#b-sstop')?.addEventListener('click', () => this.cb.onStopSeries?.());
    const sel = this.screen.querySelector<HTMLSelectElement>('#sel-n');
    sel?.addEventListener('change', () => { this.serieN = Number(sel.value) || 1; });
    this.screen.querySelector('#b-spropose')?.addEventListener('click', () => this.cb.onProposeSeries?.(this.serieN));
    if (used !== 'none') { this.prevMod = used; try { localStorage.setItem('cdf_lastMod', used); } catch { /* ignorat */ } }
  }
}
