// Operațiile de profil (Nexus): UN SINGUR loc care validează argumentele și apelează regulile din progression.ts.
// Serverul Node (GameServer.onProfile) și backend-urile client (ClientProfileService) apelează aceeași funcție,
// deci rezultatul e identic indiferent unde stă profilul.
import type { EffectId, SkillId, SkillSlot } from '../sim/types';
import { ITEM_SLOTS, buy, claimChoice, equip, sell, setEvolution, setPursuit, setSkills, unequip, type ItemSlot, type OpResult, type Profile } from './progression';

/** Operațiile de profil cunoscute (numele din mesajul de rețea `profile`). */
export const PROFILE_OPS = ['equip', 'unequip', 'buy', 'sell', 'skills', 'evolution', 'choice', 'pursuit'] as const;
export type ProfileOpName = (typeof PROFILE_OPS)[number];

const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Aplică o operație (argumente nevalidate, din rețea sau din UI). Nu aruncă; refuzul vine în `error`. */
export function applyOp(p0: Profile, op: string, a: Record<string, unknown>): OpResult {
  switch (op) {
    case 'equip': { const p = equip(p0, str(a.itemId)); return { profile: p, applied: p !== p0 }; }
    case 'unequip': {
      const slot = ITEM_SLOTS.includes(a.slot as ItemSlot) ? (a.slot as ItemSlot) : null;
      if (!slot) return { profile: p0, applied: false, error: 'Slot necunoscut.' };
      const p = unequip(p0, slot); return { profile: p, applied: p !== p0 };
    }
    case 'buy': return buy(p0, str(a.baseId));
    case 'sell': return sell(p0, str(a.itemId));
    case 'skills': {
      const s = (a.skills && typeof a.skills === 'object' ? a.skills : {}) as Partial<Record<SkillSlot, SkillId>>;
      return setSkills(p0, { q: s.q, e: s.e });
    }
    case 'evolution': return setEvolution(p0, str(a.skill) as SkillId, a.effect === null || a.effect === undefined ? null : (str(a.effect) as EffectId));
    case 'choice': return claimChoice(p0, str(a.rewardId), str(a.optionId));
    case 'pursuit': return setPursuit(p0, str(a.dungeonId), a.base === null || a.base === undefined ? null : str(a.base));
  }
  return { profile: p0, applied: false, error: 'Operație necunoscută.' };
}
