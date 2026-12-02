// Registrul dungeonurilor (Nyx): adaugi un dungeon nou = un DungeonDef (vezi foundry.ts / crypt.ts) + o linie aici.
import { FOUNDRY } from './foundry';
import { CRYPT } from './crypt';
import type { DungeonDef, DungeonInfo } from './types';

export const DUNGEONS: Record<string, DungeonDef> = { foundry: FOUNDRY, crypt: CRYPT };
export const DEFAULT_DUNGEON = 'foundry';
/** Metadatele pentru Poarta Expedițiilor, în ordinea listei. */
export const DUNGEON_LIST: DungeonInfo[] = Object.values(DUNGEONS).map(d => d.info);
export const dungeonInfo = (id: string): DungeonInfo | undefined => DUNGEONS[id]?.info;
