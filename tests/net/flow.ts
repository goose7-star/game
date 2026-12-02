// Teste de flux (Nexus): sesiune nouă → expediție directă, apoi piață; poarta, interacțiuni, prima piesă (drop personal),
// recompense individuale pe 2 jucători, măiestrie → evoluție, ramificații, pity, deblocări persistate după redeschidere.
// Server Node simulat în proces (MemoryProfileStore / FileProfileStore), timp simulat.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameServer } from '../../src/net/GameServer';
import { Session } from '../../src/net/session';
import { localTransport } from '../../src/net/transport';
import { ServerProfileService, ClientProfileService, memoryBackend, type ProfileSink } from '../../src/profile/clients';
import { MemoryProfileStore } from '../../src/profile/store';
import { FileProfileStore } from '../../server/profileStore';
import { HUB } from '../../src/sim/hub';
import { firstDropId, newProfile, applyReward, buildReward, defaultRun, type Profile } from '../../src/profile/progression';
import type { GameEvent } from '../../src/sim/types';
import type { RewardNotice } from '../../src/profile/service';

type Check = (name: string, ok: boolean, detail?: string) => void;
const DT = 1 / 30;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export default async function flowTests(check: Check) {
  const evs = new Map<Session, GameEvent[]>();
  const run = (server: GameServer, clients: Session[], n: number) => {
    for (let i = 0; i < n; i++) {
      server.tick();
      for (const c of clients) { c.update(DT); const e = c.view.drainEvents(); evs.set(c, [...(evs.get(c) ?? []), ...e]); }
    }
  };
  const flush = () => sleep(0).then(() => sleep(0));
  const serverSvc = (server: GameServer) => new ServerProfileService(async () => localTransport(server));
  const notices = (svc: ProfileSink) => { const list: RewardNotice[] = []; svc.onReward(n => list.push(n)); return list; };

  // ───────── 1. Sesiune nouă: direct în Turnătorie; după prima expediție: piața (fizic) ─────────
  {
    const store = new MemoryProfileStore();
    const server = new GameServer({ seed: () => 31, profiles: store });
    const svc = serverSvc(server);
    await svc.load('fl-A', 'Nou');
    const A = await Session.open({ mode: 'solo', name: 'Nou', charId: 'fl-A', server, profile: svc });
    run(server, [A], 3);
    const m = server.matches.get(A.code)!;
    check('Personaj nou: „Joacă solo” intră direct în Turnătorie (luptă, nu piață)', m.world.phase !== 'hub' && m.world.director.def.id === 'foundry', m.world.phase);
    A.debug('skipTo', 'victory'); run(server, [A], 3);
    check('Victorie: ecranul de pradă (faza victory) cu recompensa personală', A.view.phase === 'victory' && store.get('fl-A')!.claimed.length === 1);
    A.enterHub(); run(server, [A], 3);
    check('„Întoarce-te în piață”: fizic, w.enterHub() (faza hub, fără inamici ostili)', m.world.phase === 'hub' && A.view.phase === 'hub' && m.world.enemies.every(e => e.ai.target === 1) && !m.world.over);
    check('În piață, seria se oprește și reborn-ul e permis (nu e expediție)', !server.inExpedition('fl-A'));
    A.close(); svc.close();
    // Personaj existent: intră direct în piață.
    const svc2 = serverSvc(server); await svc2.load('fl-A', 'Nou');
    const B = await Session.open({ mode: 'solo', name: 'Nou', charId: 'fl-A', server, profile: svc2 });
    run(server, [B], 3);
    const m2 = server.matches.get(B.code)!;
    check('Personaj existent (a încheiat o expediție): „Joacă solo” intră direct în piață', m2.world.phase === 'hub' && B.view.phase === 'hub');
    B.close(); svc2.close();
  }

  // ───────── 2. Piața: interact (clic / E), poarta, validarea deblocărilor ─────────
  {
    const store = new MemoryProfileStore();
    // Personaj cu o victorie deja (deblocări) și unul fără.
    let won = newProfile('fl-W', 'Câștigător'); won = applyReward(won, buildReward('X:0:fl-W', won, defaultRun(10, true))).profile; won.bronze = 500;
    store.put(won);
    const server = new GameServer({ seed: () => 32, profiles: store });
    const sW = serverSvc(server); await sW.load('fl-W', 'Câștigător');
    const A = await Session.open({ mode: 'create', name: 'Câștigător', charId: 'fl-W', server, profile: sW });
    run(server, [A], 3);
    const m = server.matches.get(A.code)!, w = m.world;
    check('Cu profil jucat → piața', w.phase === 'hub');
    const smith = HUB.npcs.find(n => n.id === 'smith')!, gate = HUB.npcs.find(n => n.id === 'gate')!;
    evs.set(A, []);
    A.interact('smith'); run(server, [A], 3);
    check('Clic pe NPC departe: refuzat de server (nicio fereastră)', !(evs.get(A) ?? []).some(e => e.type === 'interact'));
    w.player(A.pid)!.hero.pos = { x: smith.pos.x + 30, y: smith.pos.y };
    A.interact('smith'); run(server, [A], 3);
    check('Clic pe NPC aproape: evenimentul `interact` cu pid-ul local ajunge la client', (evs.get(A) ?? []).some(e => e.type === 'interact' && e.npc === 'smith' && e.pid === A.pid));
    // Fierărie prin ProfileService (server autoritar).
    const bz0 = sW.profile!.bronze;
    const b1 = await sW.buy('hook_spear');
    await sW.equip(b1.item!.id); const refuse = await sW.sell(b1.item!.id);
    check('Fierărie pe server: cumpără (bronz scade), vânzarea piesei echipate e refuzată', b1.applied && !!b1.item && sW.profile!.bronze < bz0 && !refuse.applied && /echipată/.test(refuse.error ?? ''), `${bz0}→${sW.profile!.bronze}`);
    // Poarta.
    const lock = newProfile('fl-N', 'N');
    store.put(lock);
    const sN = serverSvc(server); await sN.load('fl-N', 'N');
    const N = await Session.open({ mode: 'join', code: A.code, name: 'N', charId: 'fl-N', server, profile: sN });
    run(server, [A, N], 3);
    check('Un personaj nou care intră într-o partidă din piață apare în piață', w.phase === 'hub' && w.player(N.pid)!.hero.pos.x > 0);
    w.player(A.pid)!.hero.pos = { x: gate.pos.x - 20, y: gate.pos.y };
    N.startExpedition('foundry', 'veteran'); run(server, [A, N], 3);
    check('Poarta: Veteran refuzat pentru cine n-a câștigat (validat de server), partida rămâne în piață', w.phase === 'hub');
    N.startExpedition('crypt', 'normal'); run(server, [A, N], 3);
    check('Poarta: Cripta refuzată pentru cine n-a deblocat-o', w.phase === 'hub');
    const g1 = await sW.startExpedition('crypt', 'normal');
    run(server, [A, N], 3);
    check('Poarta: Cripta (deblocată) acceptată de ProfileService.startExpedition', g1.ok);
    const w2 = m.world;
    check('Expediția pornită: dungeonul ales, faza expediție, ambii jucători', w2.phase !== 'hub' && w2.director.def.id === 'crypt' && w2.players.length === 2 && m.exp.dungeonId === 'crypt' && m.exp.difficulty === 'normal', `${w2.director.def.id}/${w2.phase}`);
    A.close(); N.close(); sW.close(); sN.close();
  }

  // ───────── 3. Prima piesă: drop personal după Sala Lanțurilor, echipabil imediat (live) ─────────
  {
    const store = new MemoryProfileStore();
    const server = new GameServer({ seed: () => 33, profiles: store });
    const sA = serverSvc(server), sB = serverSvc(server);
    await sA.load('dp-A', 'A'); await sB.load('dp-B', 'B');
    const A = await Session.open({ mode: 'create', name: 'A', charId: 'dp-A', server, profile: sA });
    const B = await Session.open({ mode: 'join', code: A.code, name: 'B', charId: 'dp-B', server, profile: sB });
    run(server, [A, B], 3);
    const m = server.matches.get(A.code)!, w = m.world;
    check('Înainte de Sala Lanțurilor nu există drop', !w.pickups.some(p => p.kind === 'gear'));
    A.debug('skipTo', 'furnaces'); run(server, [A, B], 3);
    const gp = w.pickups.filter(p => p.kind === 'gear');
    check('După Sala Lanțurilor: câte un drop personal (pickup) pentru fiecare jucător', gp.length === 2 && gp.some(p => p.owner === A.pid) && gp.some(p => p.owner === B.pid));
    const pa = gp.find(p => p.owner === A.pid)!, pb = gp.find(p => p.owner === B.pid)!;
    // B stă pe dropul lui A: nu-l ridică (e personal).
    w.player(B.pid)!.hero.pos = { x: pa.pos.x, y: pa.pos.y };
    w.player(A.pid)!.hero.pos = { x: pa.pos.x - 400, y: pa.pos.y };
    run(server, [A, B], 20);
    check('Dropul personal nu poate fi ridicat de colegul care nu e proprietarul', w.pickups.some(p => p.id === pa.id) && store.get('dp-A')!.inventory.length === 0);
    w.player(A.pid)!.hero.pos = { x: pa.pos.x, y: pa.pos.y };
    w.player(B.pid)!.hero.pos = { x: pb.pos.x - 400, y: pb.pos.y };
    run(server, [A, B], 20);
    const pA = store.get('dp-A')!;
    check('Proprietarul îl ridică: piesa intră în profil (id first:<charId>), o singură dată', pA.inventory.length === 1 && pA.inventory[0].id === firstDropId('dp-A') && pA.inventory[0].slot === 'weapon' && store.get('dp-B')!.inventory.length === 0);
    check('Piesa NU e echipată automat (se echipează din fereastra personajului)', !pA.equipped.weapon && m.world.player(A.pid)!.loadout.gear.spearDamageMul === 1);
    await sA.equip(pA.inventory[0].id);
    const lo = m.world.player(A.pid)!.loadout.gear;
    check('Echipată în timpul expediției → aplicare LIVE (w.applyLoadout): daune suliță/lovitură mărite, colegul neschimbat', lo.spearDamageMul > 1 && lo.meleeDamageMul > 1 && m.world.player(B.pid)!.loadout.gear.spearDamageMul === 1, JSON.stringify({ s: lo.spearDamageMul, m: lo.meleeDamageMul }));
    // Victorie: dropul nelevat al lui B se acordă la final (nu se pierde), fără dublură.
    A.debug('skipTo', 'victory'); run(server, [A, B], 3);
    check('Piesa neridicată se acordă la final (B), fără dublură pentru A', store.get('dp-B')!.inventory.filter(i => i.id === firstDropId('dp-B')).length === 1 && store.get('dp-A')!.inventory.filter(i => i.id === firstDropId('dp-A')).length === 1);
    // Reîncercare: același drop în altă expediție nu mai apare.
    A.restart(); run(server, [A, B], 3);
    A.debug('skipTo', 'furnaces'); run(server, [A, B], 3);
    check('După ce a fost acordată, piesa nu mai apare', !m.world.pickups.some(p => p.kind === 'gear'));
    A.close(); B.close(); sA.close(); sB.close();
  }

  // ───────── 4. Recompense individuale (2 jucători): măiestrie → evoluție, ramificații, HUD/loadout per jucător ─────────
  {
    const store = new MemoryProfileStore();
    const server = new GameServer({ seed: () => 34, profiles: store });
    const sA = serverSvc(server), sB = serverSvc(server);
    await sA.load('ir-A', 'A'); await sB.load('ir-B', 'B');
    const nA = notices(sA), nB = notices(sB);
    const A = await Session.open({ mode: 'create', name: 'A', charId: 'ir-A', server, profile: sA });
    const B = await Session.open({ mode: 'join', code: A.code, name: 'B', charId: 'ir-B', server, profile: sB });
    run(server, [A, B], 3);
    const m = server.matches.get(A.code)!, w = m.world;
    // Contoarele din simulare: A a aprins sulița de 7 ori, B de 2; măiestrie diferită.
    w.player(A.pid)!.build = { ember_return: 7, storm_center: 4 }; w.player(B.pid)!.build = { ember_return: 2 };
    w.player(A.pid)!.masteryGain = { bolt: 70, seal: 30 }; w.player(B.pid)!.masteryGain = { bolt: 10 };
    w.emit({ type: 'branchDone', kind: 'elite', pos: { x: 0, y: 0 } });
    w.emit({ type: 'branchDone', kind: 'challenge', pos: { x: 0, y: 0 } });
    run(server, [A, B], 2);
    // Prima victorie nu poate fi „a doua”: dăm întâi o victorie scurtă ca să ieșim din cazul alegerii 1 din 2 pentru acest test.
    A.debug('skipTo', 'victory'); run(server, [A, B], 3); await flush();
    const pA = store.get('ir-A')!, pB = store.get('ir-B')!;
    check('2 jucători: măiestria fiecăruia separat (A 70 → evoluția 1 deblocată, B 10 → nimic)', pA.mastery.bolt === 70 && pA.evolutionsUnlocked.bolt?.join() === 'chain_bolt' && pB.mastery.bolt === 10 && !(pB.evolutionsUnlocked.bolt ?? []).length);
    check('Măiestria dă evoluția activă live la următoarea expediție / loadout', pA.evolutions.bolt === 'chain_bolt' && !pB.evolutions.bolt);
    check('Ramificația elită → piesă garantată pentru ambii; provocarea → alegere magică pentru ambii', pA.inventory.some(i => i.id.endsWith(':elite')) && pB.inventory.some(i => i.id.endsWith(':elite')) && pA.choices.some(c => c.kind === 'magic') && pB.choices.some(c => c.kind === 'magic'));
    check('Indicatorii de build individuali pe ecranul final (RewardNotice)', nA[0].reward.indicators.some(s => /sulița de 7 ori/.test(s)) && nA[0].reward.indicators.some(s => /centrul furtunii de 4 ori/.test(s)) && nB[0].reward.indicators.join().includes('2 ori') && !nB[0].reward.indicators.some(s => /furtunii/.test(s)), `${nA[0].reward.indicators.join(' | ')}`);
    check('Timpul și rezultatul expediției în notificare', nA[0].reward.run.victory && nA[0].reward.run.dungeonId === 'foundry' && nA[0].reward.run.difficulty === 'normal');
    // Alegerea magică: A alege măiestrie, B alege evoluție.
    const chA = pA.choices.find(c => c.kind === 'magic')!, chB = pB.choices.find(c => c.kind === 'magic')!;
    const oA = await sA.claimChoice(chA.id, 'mastery:bolt'), oA2 = await sA.claimChoice(chA.id, 'mastery:bolt');
    const evo = chB.options.find(o => o.kind === 'evolution')!;
    const oB = await sB.claimChoice(chB.id, evo.id);
    check('Alegerea magică: măiestrie +50 (idempotent) pentru A; evoluție deblocată pentru B', oA.applied && !oA2.applied && sA.profile!.mastery.bolt === 120 && oB.applied && sB.profile!.evolutionsUnlocked[evo.skill!]!.includes(evo.effect!));
    // Loadout/HUD per jucător în expediția următoare.
    await sA.setSkills({ q: 'nova', e: 'seal' });
    A.restart(); run(server, [A, B], 3);
    const pa = m.world.player(A.pid)!, pb = m.world.player(B.pid)!;
    check('Loadout per jucător în partidă: A are Nova pe Q și evoluția Fulger în lanț; B nu', pa.skills.q === 'nova' && pa.evolutions.bolt === 'chain_bolt' && pb.skills.q === 'bolt' && pb.evolutions[evo.skill!] === evo.effect && pa.evolutions[evo.skill!] !== undefined);
    const va = A.view.player(A.pid)!, vb = A.view.player(B.pid)!;
    check('Clientul vede magiile și evoluțiile fiecărui jucător (HUD per jucător)', va.skills.q === 'nova' && vb.skills.q === 'bolt' && va.evolutions.bolt === 'chain_bolt' && vb.evolutions[evo.skill!] === evo.effect);
    A.close(); B.close(); sA.close(); sB.close();
  }

  // ───────── 5. Obiectul urmărit prin server (pity), act equipSkill, magie descoperită în expediție, redeschidere ─────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'cdf-flow-'));
    try {
      let store = new FileProfileStore(dir);
      const seed = newProfile('pt-A', 'Pity'); seed.unlocks.nova = true; seed.unlockedSkills.push('nova'); seed.totalBossWins = 1; seed.stats.expeditions = 1;
      seed.unlocks.crypt = true; seed.unlocks.veteran.foundry = true; seed.dungeonVictories.foundry = { normal: 1 };
      store.put(seed);
      let server = new GameServer({ seed: () => 35, profiles: store });
      let sA = serverSvc(server); await sA.load('pt-A', 'Pity');
      await sA.setPursuit('foundry', 'quick_talisman');
      let A = await Session.open({ mode: 'solo', name: 'Pity', charId: 'pt-A', server, profile: sA });
      run(server, [A], 3);
      let m = server.matches.get(A.code)!;
      check('Pity (server): obiectul urmărit ales la poartă e salvat', sA.profile!.pursuit?.base === 'quick_talisman' && m.world.phase === 'hub');
      // Pornim 3 expediții, fiecare victorie; piesa țintă garantată cel mult la a 3-a.
      let got = -1;
      for (let k = 0; k < 6 && got < 0; k++) {
        A.startExpedition('foundry', 'normal'); run(server, [A], 3);
        A.debug('skipTo', 'victory'); run(server, [A], 3); await flush();
        if (sA.profile!.inventory.some(i => i.base === 'quick_talisman')) got = k + 1;
        A.enterHub(); run(server, [A], 2);
      }
      check('Pity (server): piesa urmărită cade cel târziu a 3-a victorie fără ea', got > 0 && got <= 3 && sA.profile!.pursuit!.pity === 0, `la victoria ${got}`);
      // Magia Furtunii descoperită în Criptă → persistată imediat; Q/E prin act equipSkill → profil.
      A.startExpedition('crypt', 'normal'); run(server, [A], 3);
      m = server.matches.get(A.code)!;
      m.world.unlockSkill(A.pid, 'storm'); run(server, [A], 3);
      check('Magie descoperită în expediție: salvată imediat în profil (fără să aștepți finalul)', store.get('pt-A')!.unlockedSkills.includes('storm'));
      A.equipSkill('q', 'storm'); run(server, [A], 3); await flush();
      check('act equipSkill: Furtuna pe Q (în sim), salvată în profil', m.world.player(A.pid)!.skills.q === 'storm' && store.get('pt-A')!.skills.q === 'storm' && store.get('pt-A')!.skills.e === 'seal');
      A.close(); sA.close(); server.stop();
      // Redeschidere (alt proces): deblocările și configurația rămân, apar în partida nouă.
      store = new FileProfileStore(dir);
      server = new GameServer({ seed: () => 36, profiles: store });
      sA = serverSvc(server);
      const p = await sA.load('pt-A', 'Pity');
      check('Redeschidere: deblocările persistă (Nova, Cripta, Veteran, Furtuna)', p.unlocks.nova && p.unlocks.crypt && p.unlocks.veteran.foundry && p.unlockedSkills.includes('storm') && p.unlockedSkills.includes('nova'));
      check('Redeschidere: configurația (Q/E) și obiectul urmărit se reîncarcă', p.skills.q === 'storm' && p.pursuit?.base === 'quick_talisman');
      A = await Session.open({ mode: 'solo', name: 'Pity', charId: 'pt-A', server, profile: sA });
      run(server, [A], 3);
      m = server.matches.get(A.code)!;
      A.startExpedition('foundry', 'veteran'); run(server, [A], 3);
      const pl = m.world.player(A.pid)!;
      check('Partida nouă după redeschidere: magiile, Q/E și Veteran (validat) din profilul salvat', pl.skills.q === 'storm' && pl.unlockedSkills.includes('nova') && m.exp.difficulty === 'veteran', `${pl.skills.q}/${m.exp.difficulty}`);
      A.close(); sA.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // ───────── 6. Profil la client (room / solo în browser): același flux, validat din rezumat ─────────
  {
    const server = new GameServer({ seed: () => 37 });
    const svc = new ClientProfileService(memoryBackend());
    await svc.load('cl-A', 'Client');
    const A = await Session.open({ mode: 'solo', name: 'Client', charId: 'cl-A', server, profile: svc });
    run(server, [A], 3);
    const m = server.matches.get(A.code)!;
    check('Client-auth: personaj nou → expediție directă', m.world.phase !== 'hub');
    A.debug('skipTo', 'furnaces'); run(server, [A], 3);
    const pk = m.world.pickups.find(p => p.kind === 'gear')!;
    m.world.player(A.pid)!.hero.pos = { ...pk.pos };
    run(server, [A], 20); await flush();
    check('Client-auth: dropul personal ajunge în profilul clientului (grant), idempotent', svc.profile!.inventory.filter(i => i.id === firstDropId('cl-A')).length === 1);
    await svc.equip(svc.profile!.inventory[0].id);
    run(server, [A], 3);
    check('Client-auth: echipat în expediție → live prin rezumatul trimis serverului', m.world.player(A.pid)!.loadout.gear.spearDamageMul > 1);
    A.debug('skipTo', 'victory'); run(server, [A], 3); await flush();
    check('Client-auth: recompensa (bronz, deblocări, alegere) aplicată din run-ul trimis de server', svc.profile!.bronze > 0 && svc.profile!.unlocks.crypt && svc.profile!.choices.length === 1 && svc.profile!.stats.expeditions === 1);
    A.close();
    // Reintrare: profil jucat → piața; poarta validată din rezumat.
    const server2 = new GameServer({ seed: () => 39 });
    const C = await Session.open({ mode: 'solo', name: 'Client', charId: 'cl-A', server: server2, profile: svc });
    run(server2, [C], 3);
    const m2 = server2.matches.get(C.code)!;
    check('Client-auth: personaj jucat → piața', m2.world.phase === 'hub');
    const ok = await svc.startExpedition('crypt', 'normal'); run(server2, [C], 3);
    check('Client-auth: poarta pornește Cripta (deblocată în rezumat)', ok.ok && m2.world.phase !== 'hub' && m2.exp.dungeonId === 'crypt');
    C.close();
  }
}
