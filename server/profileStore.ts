// Profilele pe disc (Nexus): server/data/profiles/<charId>.json, scriere atomică (fișier temporar + rename).
// Citirea e cache-uită în memorie; directorul e în .gitignore. Director alternativ: env CDF_DATA_DIR.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeProfile, type Profile } from '../src/profile/progression';
import { safeFileId, type ProfileStore } from '../src/profile/store';

export class FileProfileStore implements ProfileStore {
  private cache = new Map<string, Profile>();
  private n = 0;

  constructor(public dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private file(charId: string) { return join(this.dir, safeFileId(charId) + '.json'); }

  get(charId: string): Profile | null {
    const c = this.cache.get(charId);
    if (c) return structuredClone(c);
    try {
      const raw = JSON.parse(readFileSync(this.file(charId), 'utf8'));
      if (!raw || typeof raw !== 'object') return null;
      const p = normalizeProfile({ ...raw, charId });
      this.cache.set(charId, p);
      return structuredClone(p);
    } catch {
      return null;
    }
  }

  put(p: Profile) {
    const f = this.file(p.charId);
    const tmp = `${f}.${process.pid}.${++this.n}.tmp`;
    writeFileSync(tmp, JSON.stringify(p, null, 1));
    renameSync(tmp, f);
    this.cache.set(p.charId, structuredClone(p));
  }
}
