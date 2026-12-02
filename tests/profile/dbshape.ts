// Adaptorul db pe forma REALĂ a API-ului claude.ai: doc(path).get() → { exists, data() }.
import { dbBackend } from '../../src/profile/clients';
import { newProfile } from '../../src/profile/progression';
const store = new Map<string, Record<string, unknown>>();
const db = {
  doc: (path: string) => ({
    get: async () => { const v = store.get(path); return { exists: !!v, data: () => (v ? structuredClone(v) : undefined), metadata: {} }; },
    set: async (d: Record<string, unknown>) => { store.set(path, structuredClone(d)); },
  }),
};
const be = dbBackend(db as never, 'cont-1');
const p = newProfile('char-xyz', 'Flavius'); p.level = 4; p.inventory = [];
await be.write(p);
const back = await be.read('ignored') as { charId: string; level: number } | null;
const ok = !!back && back.charId === 'char-xyz' && back.level === 4;
const empty = await dbBackend(db as never, 'cont-2').read('x');
console.log(ok && empty === null ? 'TRECUT  db: profilul salvat se citește înapoi (forma reală data())' : `PICAT  db adaptor: ${JSON.stringify(back)} / ${JSON.stringify(empty)}`);
process.exit(ok && empty === null ? 0 : 1);
