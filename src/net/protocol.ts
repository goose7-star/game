// Protocolul de rețea al „Clopotului de Fier” (Nexus). Mesaje JSON mici, independente de transport.
//
// Client → server (C2S):
//   hello   { t:'hello', v, charId, name, mode:'solo'|'create'|'join', code? }   intrare / reconectare (același charId + cod = același erou)
//   i       { t:'i', q, m:[x,y], a:[x,y], c:{melee,spear,dash,skill1,...}, f? }     input; c = CONTOARE cumulative de apăsări per acțiune
//                                                                                   (orice câmp `<x>Pressed` din InputState, generic; robuste la pierderi/duplicate);
//                                                                                   f = alte câmpuri booleene ale InputState (ex. manual)
//   mod     { t:'mod', mod }                                                        alegerea modificării suliței
//   act     { t:'act', fn, args }                                                   alegeri per jucător: chooseMod [mod] / chooseRune [rune] / setMode [mode]
//                                                                                   (doar din listă; serverul adaugă pid-ul expeditorului)
//   profile { t:'profile', … }                                                      REZERVAT: profil / refugiu / recompense (etapa următoare)
//   restart { t:'restart' }                                                         partidă nouă cu aceiași jucători (după victorie/înfrângere sau solo)
//   ping    { t:'ping', ts }
//   debug   { t:'debug', op, arg? }                                                 doar dacă serverul are allowDebug
//   bye     { t:'bye' }                                                             plecare voluntară (fără perioadă de grație)
//
// Server → client (S2C):
//   welcome { t:'welcome', pid, code, slot, solo }
//   error   { t:'error', code:'full'|'notfound'|'bad'|'closed', msg }               msg e în română, lizibil
//   s       snapshot compact (vezi snapshot.ts), conține și evenimentele World ale tick-urilor dintre snapshot-uri
//   sc      { t:'sc', sc:{id:[chei]} }                                              scheme pentru decodarea snapshot-urilor (trimise înainte)
//   pong    { t:'pong', ts }
//
// Serverul e autoritar: clientul trimite doar intenții (direcție, țintă, apăsări); daunele, viața, cooldown-urile
// și fazele se decid pe server.
import type { InputState, ModId } from '../sim/types';

export const PROTOCOL_VERSION = 1;
export const TICK_HZ = 30;
export const MAX_PLAYERS = 2;
export const RECONNECT_GRACE_S = 30;

/** Litere fără ambiguități (fără I/L/O/B/S/Z, care se confundă cu 1/0/8/5/2). */
export const CODE_ALPHABET = 'ACDEFGHJKMNPQRTUVWXY';
export const CODE_LEN = 5;

export function makeCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return s;
}

/** Normalizează un cod tastat de om: majuscule, fără spații/cratime; null dacă nu e valid. */
export function normalizeCode(raw: string): string | null {
  const s = (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== CODE_LEN) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

export type HelloMode = 'solo' | 'create' | 'join';

export type C2S =
  | { t: 'hello'; v: number; charId: string; name: string; mode: HelloMode; code?: string }
  | { t: 'i'; q: number; m: [number, number]; a: [number, number]; c: Record<string, number>; f?: Record<string, boolean> }
  | { t: 'mod'; mod: ModId }
  | { t: 'act'; fn: string; args: (string | number | boolean)[] }
  | { t: 'profile'; op: string; [k: string]: unknown }
  | { t: 'restart' }
  | { t: 'ping'; ts: number }
  | { t: 'debug'; op: string; arg?: unknown }
  | { t: 'bye' };

export type ErrorCode = 'full' | 'notfound' | 'bad' | 'closed';

export type S2C =
  | { t: 'welcome'; pid: string; code: string; slot: number; solo: boolean }
  | { t: 'error'; code: ErrorCode; msg: string }
  | { t: 'pong'; ts: number }
  /** Scheme (liste de chei) pentru decodarea snapshot-urilor — vezi snapshot.ts. */
  | { t: 'sc'; sc: Record<number, string[]> }
  | WireSnapshot;

/** Snapshot-ul de pe fir (detalii în snapshot.ts). */
export interface WireSnapshot {
  t: 's';
  /** Tick-ul serverului (30 Hz) — ceasul folosit pentru interpolare. */
  k: number;
  /** Generația partidei: crește la fiecare restart (World nou). */
  g: number;
  [key: string]: unknown;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Metodele World pe care un client le poate cere pentru propriul jucător (ultimul argument = pid). */
export const ACT_WHITELIST = ['chooseMod', 'chooseRune', 'setMode'];

/**
 * Contoarele de apăsări ale clientului: fiecare câmp `<x>Pressed` adevărat din InputState incrementează c[x].
 * Generic: o acțiune nouă în InputState (ex. skill3Pressed) trece automat prin rețea.
 */
export function countPresses(inp: InputState, counters: Record<string, number>): boolean {
  let any = false;
  for (const [k, v] of Object.entries(inp)) {
    if (k.endsWith('Pressed') && v === true) { const a = k.slice(0, -7); counters[a] = (counters[a] ?? 0) + 1; any = true; }
  }
  return any;
}

/** Celelalte câmpuri booleene (nu *Pressed) — ex. `manual`. */
export function inputFlags(inp: InputState): Record<string, boolean> | undefined {
  let f: Record<string, boolean> | undefined;
  for (const [k, v] of Object.entries(inp)) if (typeof v === 'boolean' && !k.endsWith('Pressed')) (f ??= {})[k] = v;
  return f;
}

/** Codifică intenția clientului. Apăsările sunt contoare cumulative, nu booleeni. */
export function encodeInput(q: number, inp: InputState, counters: Record<string, number>): C2S {
  const f = inputFlags(inp);
  return { t: 'i', q, m: [r2(inp.move.x), r2(inp.move.y)], a: [Math.round(inp.aim.x), Math.round(inp.aim.y)], c: { ...counters }, ...(f ? { f } : {}) };
}

export function sanitizeName(raw: unknown): string {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '').trim();
  return (s || 'Vânător').slice(0, 20);
}

export const finite = (n: unknown, d = 0) => (typeof n === 'number' && Number.isFinite(n) ? n : d);
