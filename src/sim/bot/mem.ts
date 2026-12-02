// Memoria scurtă a botului per jucător (nu face parte din starea jocului; e deterministă — depinde doar de pașii simulați).
import type { Vec } from '../types';
import type { Player } from '../world';

export interface BotMem {
  /** Ultima apăsare manuală a suliței (w.time): botul nu atinge sulița ~1 s după. */
  humanSpearT: number;
  roomId: string;
  routeIdx: number;
  targetId: number | null;
  /** Punctul de scăpare ales (păstrat cât rămâne sigur, ca să nu oscileze). */
  escape: Vec | null;
}

const MEM = new WeakMap<Player, BotMem>();

export function memOf(p: Player): BotMem {
  let m = MEM.get(p);
  if (!m) {
    m = { humanSpearT: -1e9, roomId: '', routeIdx: 0, targetId: null, escape: null };
    MEM.set(p, m);
  }
  return m;
}
