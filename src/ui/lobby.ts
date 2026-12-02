// Lobby-ul partidelor (Nexus): solo / creează partidă / intră cu un cod, plus insigna din colț cu codul și jucătorii.
// Element DOM propriu peste #ui (stil simplu, bronz pe fundal închis — Iris îl poate finisa). Textele sunt în română.
import { normalizeCode, RECONNECT_GRACE_S } from '../net/protocol';
import type { Session } from '../net/session';
import type { NetChoice } from '../net/session';

export type LobbyChoice = { mode: 'solo' } | { mode: 'create' } | { mode: 'join'; code: string };

export interface LobbyCallbacks {
  /** Pornește sesiunea aleasă; aruncă Error cu mesaj lizibil dacă nu reușește. */
  onChoose: (c: LobbyChoice, name: string) => Promise<void>;
  /** Gazda a văzut codul și intră în joc. */
  onEnter: () => void;
  onBack?: () => void;
  /** Deschide Refugiul (profil, echipament, reborn) din lobby. */
  onRefuge?: () => void;
}

const CSS = `
#lobby { position: fixed; inset: 0; z-index: 20; display: none; align-items: center; justify-content: center;
  background: radial-gradient(ellipse at center, rgba(14,8,5,.72), rgba(5,3,2,.93)); color: #eadbc8; font-family: Georgia, 'Times New Roman', serif; }
#lobby .lb { width: min(460px, calc(100vw - 32px)); padding: 22px 24px; background: rgba(16,11,8,.9); border: 1px solid rgba(184,116,42,.6);
  border-radius: 4px; box-shadow: 0 6px 30px rgba(0,0,0,.7); user-select: text; -webkit-user-select: text; }
#lobby h2 { margin: 0 0 4px; font-weight: normal; font-size: 26px; letter-spacing: .12em; text-transform: uppercase; color: #ffd9a0; }
#lobby .sub { color: #a8967f; font-size: 13px; margin-bottom: 16px; }
#lobby label { display: block; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #a8967f; margin: 12px 0 4px; }
#lobby input { box-sizing: border-box; width: 100%; font: inherit; font-size: 16px; padding: 8px 10px; color: #ffe2b0; background: #1b1411;
  border: 1px solid #6a4a30; border-radius: 3px; outline: none; }
#lobby input:focus { border-color: #ffa23a; }
#lobby input.code { text-transform: uppercase; letter-spacing: .3em; font-size: 20px; text-align: center; }
#lobby button { font: inherit; font-size: 16px; padding: 9px 16px; color: #ffe2b0; background: linear-gradient(#5a3418, #3a2010);
  border: 1px solid #ffa23a; border-radius: 3px; cursor: pointer; }
#lobby button:hover:not(:disabled) { background: linear-gradient(#7a4620, #4a2a14); }
#lobby button:disabled { opacity: .5; cursor: default; }
#lobby button.wide { width: 100%; margin-top: 10px; }
#lobby button.ghost { background: transparent; border-color: #6a4a30; color: #d9c2a0; font-size: 14px; }
#lobby .row { display: flex; gap: 8px; align-items: stretch; }
#lobby .row input { flex: 1; }
#lobby .sep { display: flex; align-items: center; gap: 10px; color: #6a5a48; font-size: 12px; margin: 16px 0 4px; }
#lobby .sep::before, #lobby .sep::after { content: ''; flex: 1; border-top: 1px solid #3a2c22; }
#lobby .msg { min-height: 18px; margin-top: 12px; font-size: 14px; color: #ff8a9a; }
#lobby .msg.ok { color: #9ff4ff; }
#lobby .warn { margin-top: 14px; padding: 8px 10px; font-size: 12px; line-height: 1.5; color: #ffd27a; border: 1px dashed #8a6a40; border-radius: 3px; }
#lobby .net { margin-top: 12px; font-size: 11px; color: #7a6a58; }
#lobby .bigcode { text-align: center; font-size: 42px; letter-spacing: .35em; color: #ffd27a; margin: 6px 0 2px; text-shadow: 0 0 18px rgba(255,160,60,.4); }
#lobby textarea { box-sizing: border-box; width: 100%; margin-top: 8px; font: 13px Georgia, serif; color: #eadbc8; background: #1b1411; border: 1px solid #6a4a30; display: none; }
#netbadge { position: fixed; right: 16px; top: 16px; z-index: 6; display: none; min-width: 170px; padding: 8px 10px; font: 13px Georgia, serif; color: #eadbc8;
  background: rgba(16,11,8,.78); border: 1px solid rgba(184,116,42,.55); border-radius: 3px; pointer-events: auto; }
#netbadge .c { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #a8967f; display: flex; justify-content: space-between; gap: 8px; align-items: center; }
#netbadge .c b { color: #ffd27a; font-weight: normal; letter-spacing: .25em; font-size: 14px; }
#netbadge button { font: 11px Georgia, serif; padding: 2px 6px; color: #ffd9a0; background: transparent; border: 1px solid #6a4a30; border-radius: 2px; cursor: pointer; }
#netbadge .p { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
#netbadge .dot { width: 8px; height: 8px; border-radius: 50%; background: #5fd38a; box-shadow: 0 0 6px #5fd38a; }
#netbadge .dot.off { background: #6a5a48; box-shadow: none; }
#netbadge .p.off { color: #7a6a58; }
#netbadge .note { margin-top: 6px; font-size: 12px; color: #ffd27a; }
`;

function ls(key: string, val?: string): string | null {
  try {
    if (val !== undefined) { localStorage.setItem(key, val); return val; }
    return localStorage.getItem(key);
  } catch { return null; }
}

const rid = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
let memCharId: string | null = null;

/**
 * Identitatea personajului: generată o dată și păstrată în localStorage, separată de nume și de cod.
 * Cu BroadcastChannel (două file din același browser) fiecare filă primește un sufix propriu (sessionStorage),
 * altfel ar fi „același personaj” și a doua filă l-ar prelua pe primul.
 */
export function getCharId(perTab = false): string {
  let id = ls('cdf_charId');
  if (!id) { id = memCharId ?? 'c' + rid(); memCharId = id; ls('cdf_charId', id); }
  if (!perTab) return id;
  let tab: string | null = null;
  try { tab = sessionStorage.getItem('cdf_tab'); if (!tab) { tab = rid().slice(0, 6); sessionStorage.setItem('cdf_tab', tab); } } catch { tab = rid().slice(0, 6); }
  return id + '-' + tab;
}

export function inviteText(code: string, net: NetChoice['kind'] | 'local'): string {
  let link = '';
  try {
    if (net !== 'room' && /^https?:$/.test(location.protocol)) link = `${location.origin}${location.pathname}?join=${code}${new URLSearchParams(location.search).get('server') ? '&server=' + encodeURIComponent(new URLSearchParams(location.search).get('server')!) : ''}`;
  } catch { /* fără link */ }
  return `Hai cu mine în „Clopotul de Fier”! ${link ? `Deschide ${link} ` : 'Deschide jocul, '}apasă „Intră cu un cod” și scrie codul ${code}.`;
}

/** Copiază în clipboard; dacă nu se poate, arată textul selectat în `fallback`. */
export async function copyText(text: string, fallback: HTMLTextAreaElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    fallback.style.display = 'block';
    fallback.value = text;
    fallback.focus();
    fallback.select();
    try { if (document.execCommand('copy')) return true; } catch { /* ignorat */ }
    return false;
  }
}

export class Lobby {
  root: HTMLElement;
  private netKind: NetChoice['kind'] | null = null;
  private busy = false;
  private code = '';
  private storage = '';

  constructor(private cb: LobbyCallbacks) {
    if (!document.getElementById('lobby-css')) {
      const st = document.createElement('style');
      st.id = 'lobby-css'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.root = document.createElement('div');
    this.root.id = 'lobby';
    document.body.appendChild(this.root);
    // Tastele tastate în lobby nu ajung la controlul jocului (WASD / Space).
    for (const ev of ['keydown', 'keyup'] as const) this.root.addEventListener(ev, e => e.stopPropagation());
  }

  get visible() { return this.root.style.display !== 'none' && this.root.style.display !== ''; }

  /** Rețeaua detectată (ws / room / bc) — afișată în lobby, cu avertisment pentru testarea locală. */
  setNet(kind: NetChoice['kind'] | null) { this.netKind = kind; if (this.visible && !this.code) this.renderMain(); }

  /** Unde se salvează profilul („server”, „contul claude.ai”, „doar acest browser”). */
  setStorage(label: string) { this.storage = label; if (this.visible && !this.code) this.renderMain(); }

  show() {
    this.code = '';
    this.root.style.display = 'flex';
    this.renderMain();
  }

  hide() { this.root.style.display = 'none'; }

  private name(): string {
    const el = this.root.querySelector<HTMLInputElement>('#lb-name');
    const v = (el?.value ?? '').trim().slice(0, 20);
    if (v) ls('cdf_name', v);
    return v || 'Vânător';
  }

  private renderMain() {
    const savedName = ls('cdf_name') ?? '';
    let joinCode = '';
    try { joinCode = normalizeCode(new URLSearchParams(location.search).get('join') ?? '') ?? ''; } catch { /* ignorat */ }
    let resume = '';
    try {
      const last = JSON.parse(ls('cdf_last') ?? 'null') as { code: string; at: number } | null;
      if (last && Date.now() - last.at < RECONNECT_GRACE_S * 1000 && last.code) resume = last.code;
    } catch { /* ignorat */ }
    const net = this.netKind;
    const netLabel = net === 'ws' ? 'server (WebSocket)' : net === 'room' ? 'claude.ai (cameră)' : net === 'bc' ? 'local — doar file din acest browser' : 'se caută…';
    this.root.innerHTML = `<div class="lb">
      <h2>Clopotul de Fier</h2>
      <div class="sub">Singur sau cu un prieten, în aceeași turnătorie.</div>
      <label for="lb-name">Nume afișat</label>
      <input id="lb-name" maxlength="20" autocomplete="off" placeholder="Vânător">
      <button class="wide" id="lb-solo">Joacă solo</button>
      <div class="sep">cu un prieten</div>
      <button class="wide" id="lb-create">Creează partidă</button>
      <label for="lb-code">Intră cu un cod</label>
      <div class="row"><input id="lb-code" class="code" maxlength="7" autocomplete="off" placeholder="CODUL"><button id="lb-join">Intră</button></div>
      ${resume ? `<button class="wide ghost" id="lb-resume">Reia partida ${resume}</button>` : ''}
      <div class="msg" id="lb-msg"></div>
      ${net === 'bc' ? `<div class="warn">Mod de test local: nu există server de joc aici, așa că partidele merg doar între file deschise în <b>acest</b> browser. Pentru joc cu un prieten pornește serverul (<b>npm run server</b>) sau folosește pagina publicată.</div>` : ''}
      ${this.cb.onRefuge ? '<button class="wide ghost" id="lb-refuge">Refugiu (personaj, echipament, reborn)</button>' : ''}
      <div class="net">Rețea: ${netLabel}${this.storage ? ` · Profil salvat: <span id="lb-storage">${this.storage}</span>${this.storage === 'doar acest browser' ? ' (se pierde dacă schimbi browserul)' : ''}` : ''}</div>
    </div>`;
    const $ = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    $<HTMLInputElement>('#lb-name').value = savedName;
    $<HTMLInputElement>('#lb-code').value = joinCode;
    $('#lb-solo').addEventListener('click', () => this.choose({ mode: 'solo' }));
    $('#lb-create').addEventListener('click', () => this.choose({ mode: 'create' }));
    const join = () => {
      const raw = $<HTMLInputElement>('#lb-code').value;
      const code = normalizeCode(raw);
      if (!code) { this.msg('Codul are 5 litere (fără I, L, O, B, S, Z).'); return; }
      void this.choose({ mode: 'join', code });
    };
    $('#lb-join').addEventListener('click', join);
    $('#lb-code').addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') join(); });
    $('#lb-resume')?.addEventListener('click', () => this.choose({ mode: 'join', code: resume }));
    $('#lb-refuge')?.addEventListener('click', () => { this.name(); this.cb.onRefuge?.(); });
    (joinCode ? $<HTMLInputElement>('#lb-join') : $<HTMLInputElement>('#lb-name')).focus();
  }

  private msg(t: string, ok = false) {
    const el = this.root.querySelector<HTMLElement>('#lb-msg');
    if (el) { el.textContent = t; el.className = 'msg' + (ok ? ' ok' : ''); }
  }

  private async choose(c: LobbyChoice) {
    if (this.busy) return;
    this.busy = true;
    for (const b of this.root.querySelectorAll('button')) (b as HTMLButtonElement).disabled = true;
    this.msg(c.mode === 'solo' ? 'Se pregătește turnătoria…' : c.mode === 'create' ? 'Se creează partida…' : `Se intră în partida ${c.code}…`, true);
    try {
      await this.cb.onChoose(c, this.name());
    } catch (e) {
      this.msg((e as Error).message || 'Nu s-a putut porni partida.');
    } finally {
      this.busy = false;
      for (const b of this.root.querySelectorAll('button')) (b as HTMLButtonElement).disabled = false;
    }
  }

  /** După „Creează partidă”: codul mare, „Copiază invitația” și intrarea în joc. */
  showCreated(code: string) {
    this.code = code;
    const net = this.netKind ?? 'bc';
    this.root.innerHTML = `<div class="lb">
      <h2>Partida ta</h2>
      <div class="sub">Trimite codul prietenului: el alege „Intră cu un cod”.</div>
      <div class="bigcode" id="lobby-code">${code}</div>
      <button class="wide" id="lb-copy">Copiază invitația</button>
      <textarea id="lb-inv" rows="3" readonly></textarea>
      <div class="msg ok" id="lb-msg"></div>
      <button class="wide" id="lb-enter">Intră în turnătorie</button>
      ${net === 'bc' ? `<div class="warn">Mod de test local: invitația funcționează doar într-o altă filă a acestui browser.</div>` : ''}
    </div>`;
    const $ = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    $('#lb-copy').addEventListener('click', async () => {
      const ok = await copyText(inviteText(code, net), $<HTMLTextAreaElement>('#lb-inv'));
      this.msg(ok ? 'Invitația a fost copiată.' : 'Copiază textul de mai sus (Ctrl+C).', ok);
    });
    $('#lb-enter').addEventListener('click', () => this.cb.onEnter());
    $('#lb-enter').focus();
  }
}

/** Insigna din colț: codul partidei și jucătorii conectați / deconectați. */
export class SessionBadge {
  private el: HTMLElement;
  private last = '';
  private inv: HTMLTextAreaElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'netbadge';
    document.body.appendChild(this.el);
    this.inv = document.createElement('textarea');
    this.inv.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(this.inv);
    this.el.addEventListener('click', async e => {
      const t = e.target as HTMLElement;
      if (t.id === 'nb-copy') {
        const code = this.el.dataset.code ?? '';
        const ok = await copyText(inviteText(code, (this.el.dataset.net as NetChoice['kind']) ?? 'bc'), this.inv);
        t.textContent = ok ? 'copiat' : 'Ctrl+C';
        this.inv.style.display = '';
        setTimeout(() => { t.textContent = 'invită'; }, 1500);
      }
    });
  }

  hide() { this.el.style.display = 'none'; this.last = ''; }

  update(s: Session | null) {
    if (!s) { this.hide(); return; }
    const v = s.view;
    const players = v.players.map(p => ({ n: p.name, on: p.connected, me: p.isLocal }));
    const key = JSON.stringify([s.code, s.solo, s.status, s.note, players, s.kind, Math.round(s.rtt * 1000 / 20)]);
    if (key === this.last) return;
    this.last = key;
    this.el.dataset.code = s.code;
    this.el.dataset.net = s.kind === 'local' ? (s.host ? 'bc' : 'local') : s.kind;
    const esc = (t: string) => t.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
    const rows = players.map(p => `<div class="p ${p.on ? '' : 'off'}"><span class="dot ${p.on ? '' : 'off'}"></span>${esc(p.n)}${p.me ? ' <span style="color:#a8967f">(tu)</span>' : ''}${p.on ? '' : ' — deconectat'}</div>`).join('');
    const ping = s.kind === 'ws' || s.kind === 'room' || s.kind === 'bc' ? ` · ${Math.round(s.rtt * 1000)} ms` : '';
    this.el.innerHTML = s.solo
      ? `<div class="c"><span>Solo</span></div>${rows}`
      : `<div class="c"><span>Partida <b id="nb-code">${esc(s.code)}</b></span>${players.length < 2 ? '<button id="nb-copy">invită</button>' : ''}</div>${rows}
         <div class="c" style="margin-top:4px;text-transform:none;letter-spacing:0">${s.host ? 'tu ești gazda' : s.kind === 'ws' ? 'server' : 'oaspete'}${ping}</div>
         ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}`;
    this.el.style.display = 'block';
  }
}

/** Ține minte ultima partidă (pentru „Reia partida” după reîncărcare, în perioada de grație). */
export function rememberMatch(code: string | null) {
  ls('cdf_last', code ? JSON.stringify({ code, at: Date.now() }) : '');
}
