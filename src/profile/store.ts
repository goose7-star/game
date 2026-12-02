// Stocarea profilelor pe partea de server (Nexus). Sincronă și mică: GameServer o apelează din bucla de tick.
// Node folosește FileProfileStore (server/profileStore.ts, fișiere JSON cu scriere atomică); testele, MemoryProfileStore.
import { normalizeProfile, type Profile } from './progression';

export interface ProfileStore {
  get(charId: string): Profile | null;
  put(p: Profile): void;
}

export class MemoryProfileStore implements ProfileStore {
  private m = new Map<string, string>();
  get(charId: string): Profile | null {
    const s = this.m.get(charId);
    return s ? normalizeProfile(JSON.parse(s)) : null;
  }
  put(p: Profile) { this.m.set(p.charId, JSON.stringify(p)); }
}

/** Nume de fișier sigur pentru un charId (caracterele neobișnuite sunt codificate). */
export function safeFileId(charId: string): string {
  if (/^[A-Za-z0-9_-]{1,64}$/.test(charId)) return charId;
  return 'x' + Array.from(new TextEncoder().encode(charId.slice(0, 64)), b => b.toString(16).padStart(2, '0')).join('');
}
