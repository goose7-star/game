// Măsurătoare SIMULATĂ a primei ore (Atlas): un personaj nou joacă în Auto-dungeon prin serverul real
// (recompense, profil, deblocări), cu timp simulat. Notează după fiecare expediție ce s-a schimbat pentru personaj.
// Rulează: npx tsx tests/measure/first-hour.ts   (botul e un jucător aproape perfect → timpii sunt o limită inferioară)
import { GameServer } from '../../src/net/GameServer';
import { Session } from '../../src/net/session';
import { localTransport } from '../../src/net/transport';
import { ServerProfileService } from '../../src/profile/clients';
import { MemoryProfileStore } from '../../src/profile/store';
import type { RewardNotice } from '../../src/profile/service';

const DT = 1 / 30;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const flush = () => sleep(0).then(() => sleep(0));
const HUB_SECONDS = 60; // timp estimat petrecut în piață între expediții (mers, comparare, echipare)

const store = new MemoryProfileStore();
const server = new GameServer({ seed: () => 11, profiles: store });
const svc = new ServerProfileService(async () => localTransport(server));
await svc.load('fh-1', 'Flavius');
const A = await Session.open({ mode: 'solo', name: 'Flavius', charId: 'fh-1', server, profile: svc });
const notices: RewardNotice[] = [];
svc.onReward(n => notices.push(n));
const step = (n: number) => { for (let i = 0; i < n; i++) { server.tick(); A.update(DT); A.view.drainEvents(); } };
step(3);
let clock = 0;
const log: string[] = [];
const mm = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

for (let run = 1; run <= 14 && clock < 75 * 60; run++) {
  const m = server.matches.get(A.code)!;
  const pl = () => m.world.player(A.pid)!;
  A.act('setMode', 'auto_dungeon');
  step(2);
  const dungeonId = (m.world.dungeon as { dungeonId?: string })?.dungeonId ?? '?';
  let t = 0, died = false;
  while (t < 20 * 60) {
    step(30); t += 1;
    if (m.world.phase === 'victory') break;
    if (m.world.phase === 'defeat') { died = true; break; }
  }
  await flush(); step(3); await flush();
  clock += t;
  const p = svc.profile!;
  const n = notices[notices.length - 1];
  const items = n?.reward.items.map(i => `${i.name} (${i.slot})`) ?? [];
  const choices = (p as unknown as { choices?: { kind: string; options: { name?: string; id: string }[] }[] }).choices ?? [];
  const changes: string[] = [];
  if (items.length) changes.push('pradă: ' + items.join(', '));
  if (choices.length) changes.push(`alegere în așteptare (${choices.map(c => c.kind).join('/')})`);
  const evo = Object.entries((p as unknown as { evolutionsUnlocked?: Record<string, string[]> }).evolutionsUnlocked ?? {}).map(([k, v]) => `${k}:${v.join('+')}`).join(' ');
  log.push(`#${run} ${dungeonId} ${died ? 'ÎNFRÂNGERE' : 'victorie'} în ${mm(t)} · ceas ${mm(clock)} · nivel ${p.level} · bronz ${(p as unknown as { bronze?: number }).bronze} · deblocări ${JSON.stringify((p as unknown as { unlocks?: unknown }).unlocks ?? {})} · magii ${p.unlockedSkills?.join(',')} · evoluții ${evo || '—'} · ${changes.join(' · ') || 'NIMIC NOU'}`);
  // Decizii „de om” simple: revendică prima opțiune din alegeri, echipează piesele noi, pune Furtuna/Nova pe E când apar.
  for (const c of choices) await svc.claimChoice((c as unknown as { rewardId: string }).rewardId, c.options[0].id);
  for (const it of n?.reward.items ?? []) await svc.equip(it.id);
  const sk = p.unlockedSkills ?? [];
  if (sk.includes('storm')) await svc.setSkills({ q: 'bolt', e: 'storm' });
  else if (sk.includes('nova')) await svc.setSkills({ q: 'bolt', e: 'nova' });
  clock += HUB_SECONDS;
  const next = (p as unknown as { unlocks?: { crypt?: boolean } }).unlocks?.crypt && run % 2 === 1 ? 'crypt' : 'foundry';
  await svc.startExpedition(next, 'normal');
  step(5); await flush();
}
console.log(log.join('\n'));
console.log(`\nTimp simulat total (bot + ${HUB_SECONDS}s piață/expediție estimat): ${mm(clock)}`);
A.close(); svc.close();
process.exit(0);
