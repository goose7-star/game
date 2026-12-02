// Teste de progres prin rețea (Nexus): recompense decise de server, persistență, loadout, refugiu, reborn, serii.
// Server Node simulat în proces (MemoryProfileStore / FileProfileStore) și transportul room simulat
// (BroadcastChannel + db fals, câte un „cont” per pagină). Timp simulat: server.tick() direct, fără așteptare reală.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameServer, type ServerConn } from '../../src/net/GameServer';
import { Session } from '../../src/net/session';
import { broadcastRoomApi, localTransport } from '../../src/net/transport';
import type { S2C } from '../../src/net/protocol';
import { ClientProfileService, ServerProfileService, dbBackend, type DbLike, type ProfileSink } from '../../src/profile/clients';
import { MemoryProfileStore, type ProfileStore } from '../../src/profile/store';
import { FileProfileStore } from '../../server/profileStore';
import { gearStats, makeItem, newProfile, PROGRESSION, type Profile } from '../../src/profile/progression';
import type { RewardNotice, SeriesState } from '../../src/profile/service';

type Check = (name: string, ok: boolean, detail?: string) => void;
const DT = 1 / 30;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export default async function progressTests(check: Check) {
  const run = (server: GameServer, clients: Session[], n: number) => {
    for (let i = 0; i < n; i++) { server.tick(); for (const c of clients) { c.update(DT); c.view.drainEvents(); } }
  };
  const flush = () => sleep(0).then(() => sleep(0));
  /** Serviciu de profil pe „serverul Node” (în proces), ca în browser. */
  const serverSvc = (server: GameServer) => new ServerProfileService(async () => localTransport(server));
  const notices = (svc: ProfileSink) => { const list: RewardNotice[] = []; svc.onReward(n => list.push(n)); return list; };

  // ───────── 1. Node: loadout din profil (rune permanente, echipament, botPrefs) ajunge în Player ─────────
  {
    const store = new MemoryProfileStore();
    const p = newProfile('lo-A', 'Flavius');
    p.level = 4; p.permanentRunes = ['chain_bolt'];
    const ring = makeItem('chain_ring', 'comun', 'ring-1');
    const tal = makeItem('soot_talisman', 'rar', 'tal-1');
    p.inventory = [ring, tal]; p.equipped = { ring: ring.id, talisman: tal.id };
    p.botPrefs = { target: 'weakest', spell: 'seal', rune: 'explosive_seal', mod: 'ember_chain' };
    store.put(p);
    const server = new GameServer({ seed: () => 5, profiles: store });
    const svc = serverSvc(server);
    await svc.load('lo-A', 'Flavius');
    const A = await Session.open({ mode: 'solo', name: 'Flavius', charId: 'lo-A', server, profile: svc });
    run(server, [A], 2);
    const m = server.matches.get(A.code)!;
    const pl = m.world.player(A.pid)!;
    check('Node: runele permanente din profil sunt active din prima cameră', pl.runes.includes('chain_bolt') && pl.loadout.permanentRunes.join() === 'chain_bolt', pl.runes.join());
    check('Node: echipamentul activ ajunge în Player (viață + sigiliu)', pl.hero.maxHp === 100 + ring.stats.maxHpBonus! && pl.loadout.gear.sealDurationMul === tal.stats.sealDurationMul && pl.loadout.level === 4,
      `maxHp=${pl.hero.maxHp} seal×${pl.loadout.gear.sealDurationMul}`);
    check('Node: botPrefs din profil → Player.botPrefs', pl.botPrefs.target === 'weakest' && pl.botPrefs.mod === 'ember_chain');
    // Echipamentul se schimbă în refugiu → se aplică la următoarea expediție, nu în cea curentă.
    await svc.unequip('talisman');
    await svc.setPrefs({ target: 'ranged' });
    check('Node: botPrefs schimbate în refugiu se aplică imediat jucătorului din partidă', m.world.player(A.pid)!.botPrefs.target === 'ranged');
    check('Node: echipamentul scos în timpul expediției se aplică LIVE (applyLoadout)', m.world.player(A.pid)!.loadout.gear.sealDurationMul === 1 && m.world.player(A.pid)!.loadout.gear.maxHpBonus === ring.stats.maxHpBonus!);
    A.restart(); run(server, [A], 2);
    const pl2 = m.world.player(A.pid)!;
    check('Node: la expediția următoare loadout-ul e cel nou', pl2.loadout.gear.sealDurationMul === 1 && pl2.hero.maxHp === 100 + ring.stats.maxHpBonus! && pl2.botPrefs.target === 'ranged', `seal×${pl2.loadout.gear.sealDurationMul}`);
    A.close(); svc.close();
  }

  // ───────── 2. Node: recompensă o singură dată (restart dublu, reconectare, reîncărcare) + ciclul pradă → alegere → echipare → expediție ─────────
  {
    const store = new MemoryProfileStore();
    const server = new GameServer({ seed: () => 7, profiles: store });
    const sA = serverSvc(server), sB = serverSvc(server);
    await sA.load('rw-A', 'Gazda'); await sB.load('rw-B', 'Oaspete');
    const nA = notices(sA), nB = notices(sB);
    const A = await Session.open({ mode: 'create', name: 'Gazda', charId: 'rw-A', server, profile: sA });
    const B = await Session.open({ mode: 'join', code: A.code, name: 'Oaspete', charId: 'rw-B', server, profile: sB });
    const m = server.matches.get(A.code)!;
    run(server, [A, B], 3);
    A.debug('skipTo', 'victory');
    run(server, [A, B], 3);
    const pA = store.get('rw-A')!, pB = store.get('rw-B')!;
    const idA = `${A.code}:0:rw-A`;
    check('Node: victorie → fiecare jucător primește recompensa lui (id cod:gen:charId)', pA.claimed.includes(idA) && pB.claimed.includes(`${A.code}:0:rw-B`) && pA.xp + pA.level > 1 && pA.choices.length === 1 && pB.choices.length === 1 && pA.bronze > 0,
      `A: nivel ${pA.level}, ${pA.choices.length} alegere, ${pA.bronze} bronz`);
    check('Node: prima victorie → deblocări salvate (Nova, Cripta, Veteran, ramificația)', pA.unlocks.nova && pA.unlocks.crypt && pA.unlocks.veteran.foundry && pA.unlocks.branch.foundry && pB.unlocks.nova);
    check('Node: alegerile personale, neamestecate (id-uri diferite)', pA.choices[0].id.includes('rw-A') && pB.choices[0].id.includes('rw-B') && pA.choices[0].id !== pB.choices[0].id);
    check('Node: notificarea ajunge o dată, applied=true, cu bronz și indicatori', nA.length === 1 && nA[0].applied && nB.length === 1 && nB[0].applied && nA[0].reward.bronze > 0 && Array.isArray(nA[0].reward.indicators) && nA[0].reward.run.dungeonId === 'foundry', `${nA.length}/${nB.length}`);
    // Restart dublu (ambii apasă) → o singură generație nouă, recompensa nu se repetă.
    A.restart(); B.restart();
    run(server, [A, B], 3);
    check('Node: restart dublu → o singură expediție nouă', m.gen === 1, `gen=${m.gen}`);
    server.settle(m); // apel repetat pentru o expediție neterminată / deja decontată: fără efect
    const pA2 = store.get('rw-A')!;
    check('Node: recompensa nu se aplică a doua oară după restart', pA2.xp === pA.xp && pA2.level === pA.level && pA2.bronze === pA.bronze && pA2.claimed.length === pA.claimed.length);
    // Ciclul: alegere → echipare (live, în expediția curentă) → efectul e în Player.
    const ch = pA2.choices[0];
    const opt = ch.options[1];
    const c1 = await sA.claimChoice(ch.id, opt.id);
    const c2 = await sA.claimChoice(ch.id, opt.id);
    check('Node: claimChoice idempotent (a doua cerere nu dublează piesa)', c1.applied && !c2.applied && !c2.error && sA.profile!.inventory.filter(i => i.id === opt.id).length === 1);
    const c3 = await sA.claimChoice(ch.id, ch.options[0].id);
    check('Node: după alegere, cealaltă opțiune e refuzată de server', !c3.applied && !!c3.error && sA.profile!.inventory.length === 1);
    const piece = sA.profile!.inventory[0];
    const eff = piece.stats.effects![0];
    const live0 = m.world.player(A.pid)!.loadout.gear.effects.length;
    await sA.equip(piece.id);
    const lg = m.world.player(A.pid)!.loadout.gear;
    check('Node: echipat în timpul expediției → efect LIVE în Player (w.applyLoadout)', live0 === 0 && lg.effects.includes(eff) && m.world.hasEffect(m.world.player(A.pid)!, eff), `${piece.name}: ${lg.effects.join()}`);
    check('Node: loadout-ul colegului nu se schimbă (per jucător)', m.world.player(B.pid)!.loadout.gear.effects.length === 0);
    A.debug('skipTo', 'victory'); run(server, [A, B], 3);
    A.restart(); run(server, [A, B], 3);
    check('Node: și în expediția următoare piesa e activă', m.world.player(A.pid)!.loadout.gear.effects.includes(eff));
    await sA.unequip(piece.slot);
    check('Node: piesa scoasă se aplică live (efect dispărut)', m.world.player(A.pid)!.loadout.gear.effects.length === 0);
    // Reconectare în ecranul de victorie: notificarea vine cu applied=false, profilul nu se schimbă.
    A.debug('skipTo', 'victory'); run(server, [A, B], 3);
    const before = store.get('rw-B')!;
    (B as unknown as { t: { close(): void } }).t.close();
    run(server, [A], 30);
    const sB2 = serverSvc(server); await sB2.load('rw-B', 'Oaspete');
    const nB2 = notices(sB2);
    const B2 = await Session.open({ mode: 'join', code: A.code, name: 'Oaspete', charId: 'rw-B', server, profile: sB2 });
    run(server, [A, B2], 3); await flush();
    const after = store.get('rw-B')!;
    check('Node: reconectare/reîncărcare după victorie → recompensa retrimisă cu applied=false, profil neschimbat',
      nB2.length === 1 && !nB2[0].applied && after.xp === before.xp && after.level === before.level && after.inventory.length === before.inventory.length && after.bronze === before.bronze,
      `notificări ${nB2.length}, applied=${nB2[0]?.applied}`);
    A.close(); B2.close(); sA.close(); sB.close(); sB2.close();
  }

  // ───────── 3. Node: persistență la repornirea serverului (fișiere, scriere atomică) + reborn ─────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'cdf-prof-'));
    try {
      let server = new GameServer({ seed: () => 3, profiles: new FileProfileStore(dir) });
      let sA = serverSvc(server), sB = serverSvc(server);
      await sA.load('pz-A', 'Flavius'); await sB.load('pz-B', 'Coleg');
      await sA.setFastXp(true);
      const A = await Session.open({ mode: 'create', name: 'Flavius', charId: 'pz-A', server, profile: sA });
      const B = await Session.open({ mode: 'join', code: A.code, name: 'Coleg', charId: 'pz-B', server, profile: sB });
      run(server, [A, B], 2);
      A.debug('skipTo', 'victory'); run(server, [A, B], 3);
      const lvl = sA.profile!.level, items = sA.profile!.inventory.length;
      check('Node: XP accelerat (fastXp) → nivelul de reborn după o victorie', lvl >= PROGRESSION.rebornLevel, `nivel ${lvl}`);
      // Repornirea serverului: totul de la zero, același director.
      A.close(); B.close(); sA.close(); sB.close(); server.stop();
      const files = readdirSync(dir);
      check('Node: profilele sunt fișiere JSON, fără resturi .tmp', files.includes('pz-A.json') && files.includes('pz-B.json') && !files.some(f => f.endsWith('.tmp')), files.join(','));
      server = new GameServer({ seed: () => 4, profiles: new FileProfileStore(dir) });
      sA = serverSvc(server); sB = serverSvc(server);
      const pA = await sA.load('pz-A', 'Flavius');
      const pB0 = await sB.load('pz-B', 'Coleg');
      check('Node: profilul persistă la repornirea serverului', pA.level === lvl && pA.inventory.length === items && pA.fastXp && pA.totalBossWins === 1, `nivel ${pA.level}, ${pA.inventory.length} obiecte`);
      // Reborn refuzat în timpul expediției.
      const A2 = await Session.open({ mode: 'create', name: 'Flavius', charId: 'pz-A', server, profile: sA });
      const B2 = await Session.open({ mode: 'join', code: A2.code, name: 'Coleg', charId: 'pz-B', server, profile: sB });
      run(server, [A2, B2], 3);
      A2.startExpedition('foundry', 'normal'); run(server, [A2, B2], 3); // din piață pe poartă: expediția în curs
      const r0 = await sA.reborn('explosive_seal', 'rq-1');
      check('Node: reborn refuzat în timpul unei expediții', !r0.applied && /expediții/.test(r0.error ?? '') && sA.profile!.rebirths === 0, r0.error);
      A2.debug('skipTo', 'victory'); run(server, [A2, B2], 3);
      const pBbefore = JSON.stringify({ ...sB.profile!, updatedAt: 0 });
      const [r1, r2] = await Promise.all([sA.reborn('explosive_seal', 'rq-2'), sA.reborn('explosive_seal', 'rq-2')]);
      const r3 = await sA.reborn('explosive_seal', 'rq-2');
      const pr = sA.profile!;
      check('Node: reborn dublu cu același requestId → un singur reborn', [r1, r2, r3].filter(r => r.applied).length === 1 && pr.rebirths === 1 && pr.level === 1 && pr.permanentRunes.join() === 'explosive_seal',
        `aplicate ${[r1, r2, r3].filter(r => r.applied).length}, rebirths ${pr.rebirths}`);
      const pBafter = new FileProfileStore(dir).get('pz-B')!;
      check('Node: rebornul unui jucător nu modifică profilul colegului', JSON.stringify({ ...pBafter, updatedAt: 0 }) === pBbefore && pBafter.rebirths === 0 && pBafter.level === pB0.level + (pBafter.level - pB0.level));
      A2.restart(); run(server, [A2, B2], 3);
      const w = server.matches.get(A2.code)!.world;
      check('Node: după reborn runa permanentă e activă în expediția nouă', w.player(A2.pid)!.runes.includes('explosive_seal') && !w.player(B2.pid)!.runes.includes('explosive_seal'));
      A2.close(); B2.close(); sA.close(); sB.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // ───────── 4. Serii de expediții: doi boți auto_dungeon, timp simulat ─────────
  {
    type Bot = { conn: ServerConn; msgs: S2C[]; h: ReturnType<GameServer['connect']>; series: SeriesState | null };
    const mk = (server: GameServer): Bot => {
      const b = { msgs: [] as S2C[], series: null as SeriesState | null } as Bot;
      b.conn = { snapEvery: 100000, reliable: true, send: msg => { if (msg.t === 'series') b.series = msg.s; else if (msg.t !== 's' && msg.t !== 'sc') b.msgs.push(msg); } };
      b.h = server.connect(b.conn);
      return b;
    };
    const seeds = [11, 12, 13, 14, 15, 16, 17, 18];
    const setup = (n: number) => {
      let i = 0;
      const server = new GameServer({ seed: () => seeds[i++ % seeds.length], profiles: new MemoryProfileStore() });
      const A = mk(server), B = mk(server);
      A.h.receive({ t: 'hello', v: 1, charId: 'sr-A', name: 'A', mode: 'create' });
      const code = (A.msgs.find(x => x.t === 'welcome') as { code: string }).code;
      B.h.receive({ t: 'hello', v: 1, charId: 'sr-B', name: 'B', mode: 'join', code });
      const m = server.matches.get(code)!;
      for (const x of [A, B]) x.h.receive({ t: 'act', fn: 'setMode', args: ['auto_dungeon'] });
      A.h.receive({ t: 'series', op: 'propose', n });
      return { server, A, B, m };
    };
    /** Rulează până la cond (max ticks), întoarce câte tick-uri. */
    const until = (server: GameServer, cond: () => boolean, max: number) => { let k = 0; while (!cond() && k < max) { server.tick(); k++; } return k; };
    const t0 = Date.now();
    {
      const { server, A, B, m } = setup(3);
      check('Serie: în duo, propunerea așteaptă acceptarea colegului', !!A.series && A.series.total === 3 && !A.series.active && B.series?.total === 3);
      B.h.receive({ t: 'series', op: 'accept' });
      check('Serie: acceptată de ambii → activă, expediția 1 din 3', !!A.series?.active && A.series.index === 1);
      const victories: number[] = [];
      let prevOver = false, ticks = 0;
      const MAX = 30 * 60 * 40;
      while (ticks < MAX && !m.series.ended) {
        server.tick(); ticks++;
        if (m.world.over && !prevOver) victories.push(m.world.phase === 'victory' ? m.gen : -1);
        prevOver = m.world.over;
      }
      // După final: încă 20 s simulate, nu mai pornește nimic.
      const genEnd = m.gen;
      for (let i = 0; i < 30 * 20; i++) server.tick();
      const rewardsA = A.msgs.filter(x => x.t === 'reward').length;
      check('Serie de 3 cu doi boți auto_dungeon: se oprește EXACT după a 3-a', m.series.ended === 'completed' && victories.join() === '0,1,2' && genEnd === 2 && m.gen === 2 && m.world.over && A.series?.index === 3,
        `victorii la gen ${victories.join(',')}, ended=${m.series.ended}, gen=${m.gen}, ${(ticks / 30 / 60).toFixed(1)} min simulate`);
      check('Serie: 3 recompense, câte una per expediție', rewardsA === 3 && server.profiles!.get('sr-A')!.claimed.filter(c => !c.startsWith('first:')).length === 3, `${rewardsA}`);
      check('Serie: modul auto_dungeon se păstrează între expediții', m.world.players.every(p => p.mode === 'auto_dungeon'));
    }
    {
      const { server, A, B, m } = setup(5);
      B.h.receive({ t: 'series', op: 'accept' });
      until(server, () => m.gen === 1 && m.series.index === 2, 30 * 60 * 30);
      // Pauza de pradă îngheață cât timp un jucător e deconectat.
      check('Serie: a doua expediție pornește automat după pauza de pradă', m.gen === 1 && m.series.index === 2 && !m.world.over);
      B.h.receive({ t: 'series', op: 'stop' });
      check('Serie: „Oprește după această expediție” vizibil ambilor', !!A.series?.stopAfterCurrent && A.series.stoppedBy === 'B');
      until(server, () => !!m.series.ended, 30 * 60 * 30);
      for (let i = 0; i < 30 * 20; i++) server.tick();
      check('Serie: oprirea cerută la expediția 2 din 5 → se oprește după a 2-a', m.series.ended === 'stopped' && m.gen === 1 && m.series.index === 2 && m.world.phase === 'victory', `ended=${m.series.ended} gen=${m.gen}`);
    }
    {
      const { server, A, B, m } = setup(4);
      B.h.receive({ t: 'series', op: 'accept' });
      until(server, () => m.world.over, 30 * 60 * 30);
      until(server, () => m.series.nextIn > 0 && m.series.nextIn < 6, 30 * 10);
      // Deconectare în pauză: expediția următoare nu pornește.
      B.h.close();
      const g = m.gen;
      for (let i = 0; i < 30 * 15; i++) server.tick();
      check('Serie: cât timp un jucător e deconectat, expediția următoare nu pornește', m.gen === g && m.series.active && m.series.nextIn > 0, `nextIn=${m.series.nextIn}`);
      const B2 = mk(server);
      B2.h.receive({ t: 'hello', v: 1, charId: 'sr-B', name: 'B', mode: 'join', code: m.code });
      until(server, () => m.gen === g + 1, 30 * 12);
      check('Serie: după reconectare pauza continuă și pornește expediția următoare', m.gen === g + 1 && m.series.index === 2);
      // Înfrângerea grupului încheie seria.
      for (const p of m.world.players) { p.hero.hp = 0; p.hero.alive = false; }
      until(server, () => !!m.series.ended, 30 * 3);
      for (let i = 0; i < 30 * 12; i++) server.tick();
      check('Serie: înfrângerea grupului încheie seria', m.series.ended === 'defeat' && !m.series.active && m.world.phase === 'defeat' && m.gen === g + 1, `ended=${m.series.ended}`);
      const last = A.msgs.filter(x => x.t === 'reward').pop() as { victory: boolean; notice?: RewardNotice } | undefined;
      check('Înfrângere: XP mic, fără loot', !!last && !last.victory && last.notice!.reward.items.length === 0 && last.notice!.reward.xp > 0 && last.notice!.reward.xp < PROGRESSION.xpVictory, `xp ${last?.notice?.reward.xp}`);
    }
    {
      // Solo: seria nu cere acceptare; rebornul nu e niciodată automat.
      const server = new GameServer({ seed: () => 21, profiles: new MemoryProfileStore() });
      const A = mk(server);
      A.h.receive({ t: 'hello', v: 1, charId: 'so-A', name: 'Solo', mode: 'solo' });
      A.h.receive({ t: 'series', op: 'propose', n: 2 });
      check('Serie solo: activă imediat', !!A.series?.active && A.series.total === 2);
    }
    check('Seriile rulează în timp simulat (fără așteptare reală)', Date.now() - t0 < 120000, `${((Date.now() - t0) / 1000).toFixed(1)} s reale`);
  }

  // ───────── 5. Room simulat (BroadcastChannel + db fals, câte un cont per pagină): gazdă și invitat ─────────
  {
    // „Serverul” db al claude.ai: documente per cale, comune tuturor paginilor; fiecare pagină are contul ei.
    const cloud = new Map<string, string>();
    const fakeDb = (): DbLike => ({
      get: async (path: string) => { await sleep(1); const s = cloud.get(path); return s ? { data: JSON.parse(s) } : null; },
      set: async (path: string, v: unknown) => { await sleep(1); cloud.set(path, JSON.stringify(v)); },
    });
    const page = async (user: string, localCharId: string) => {
      const svc = new ClientProfileService(dbBackend(fakeDb(), user));
      const p = await svc.load(localCharId, user);
      return { svc, p, n: notices(svc) };
    };
    const pump = async (ss: Session[], ms: number) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { await sleep(16); for (const s of ss) s.update(0.016); } };
    const waitFor = async (ss: Session[], cond: () => boolean, ms = 4000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await pump(ss, 50); return cond(); };

    let H = await page('user-H', 'local-h1'), G = await page('user-G', 'local-g1');
    check('Room: profilul e în db-ul contului (data/users/<user.id()>/profile), cu charId înăuntru', cloud.has('data/users/user-H/profile') && cloud.has('data/users/user-G/profile') && H.svc.storageLabel === 'contul claude.ai',
      [...cloud.keys()].join(', '));
    const host = await Session.open({ mode: 'create', name: 'Gazda', charId: H.p.charId, net: { kind: 'bc', api: broadcastRoomApi() }, profile: H.svc });
    const guest = await Session.open({ mode: 'join', code: host.code, name: 'Oaspete', charId: G.p.charId, net: { kind: 'bc', api: broadcastRoomApi() }, profile: G.svc });
    const hs = host.server!;
    const m = hs.matches.get(host.code)!;
    await pump([host, guest], 300);
    host.debug('skipTo', 'victory');
    await waitFor([host, guest], () => !!H.svc.profile!.claimed.length && !!G.svc.profile!.claimed.length);
    await pump([host, guest], 2500); // retrimiterile periodice pe transportul cu pierderi nu reaplică nimic
    const hp = H.svc.profile!, gp = G.svc.profile!;
    check('Room: după victorie gazda și invitatul primesc fiecare recompensa, o singură dată', hp.claimed.length === 1 && gp.claimed.length === 1 && H.n.length === 1 && G.n.length === 1 && H.n[0].applied && G.n[0].applied,
      `gazda: ${hp.claimed.join()} (${H.n.length} notificări); invitat: ${gp.claimed.join()} (${G.n.length})`);
    check('Room: alegeri personale, neamestecate; deblocări salvate la fiecare', hp.choices.length === 1 && gp.choices.length === 1 && hp.choices[0].id.includes(hp.charId) && gp.choices[0].id.includes(gp.charId) && hp.unlocks.nova && gp.unlocks.crypt);
    // Ciclul: invitatul alege piesa, o echipează în timpul expediției (aplicare live prin rezumat), apoi expediția următoare.
    const gpid = guest.pid;
    const gopt = gp.choices[0].options[1];
    await G.svc.claimChoice(gp.choices[0].id, gopt.id);
    await G.svc.claimChoice(gp.choices[0].id, gopt.id); // dublu clic: o singură piesă
    const gpiece = G.svc.profile!.inventory.filter(i => i.id === gopt.id);
    check('Room: claimChoice idempotent și în db-ul clientului', gpiece.length === 1 && G.svc.profile!.inventory.length === 1);
    const geff = gpiece[0].stats.effects![0];
    check('Room: piesa aleasă nu e activă până n-o echipezi', !m.world.player(gpid)!.loadout.gear.effects.includes(geff));
    await G.svc.equip(gpiece[0].id);
    await pump([host, guest], 300);
    check('Room: echipată în timpul expediției → efectul LIVE în Player-ul invitatului (nu al gazdei)', m.world.player(gpid)!.loadout.gear.effects.includes(geff) && m.world.player(host.pid)!.loadout.gear.effects.length === 0);
    guest.restart();
    await waitFor([host, guest], () => m.gen === 1);
    await pump([host, guest], 200);
    const lg = hs.matches.get(host.code)!.world.player(gpid)!.loadout.gear;
    check('Room: expediția următoare pornește cu noul loadout al invitatului (rezumat trimis gazdei)', lg.effects.includes(geff), `${gpiece[0].name}: ${lg.effects.join()}`);
    await G.svc.unequip(gpiece[0].slot);
    await pump([host, guest], 400);
    host.debug('skipTo', 'victory');
    await waitFor([host, guest], () => G.svc.profile!.claimed.length === 2);
    // (prada nouă se poate echipa automat în slotul golit — regula applyReward; comparăm cu profilul de la restart)
    const expected = gearStats(G.svc.profile!);
    guest.restart();
    await waitFor([host, guest], () => m.gen === 2);
    await pump([host, guest], 200);
    const lg2 = m.world.player(gpid)!.loadout.gear;
    check('Room: echipamentul schimbat în refugiu = loadout-ul expediției următoare', JSON.stringify(lg2) === JSON.stringify(expected), `${JSON.stringify(lg2)} vs ${JSON.stringify(expected)}`);
    // Rebornul invitatului (local, în db-ul lui) nu atinge profilul gazdei.
    const hostDoc = cloud.get('data/users/user-H/profile');
    await G.svc.setFastXp(true);
    host.debug('skipTo', 'victory');
    await waitFor([host, guest], () => G.svc.profile!.claimed.length === 3);
    const rb = await G.svc.reborn('chain_bolt', 'g-rq-1');
    check('Room: rebornul invitatului nu modifică profilul gazdei', rb.applied && G.svc.profile!.rebirths === 1 && JSON.parse(cloud.get('data/users/user-H/profile')!).rebirths === 0 &&
      JSON.parse(hostDoc!).claimed.length === JSON.parse(cloud.get('data/users/user-H/profile')!).claimed.length - 1, rb.error);
    // Gazda închide pagina: partida moare. Ambele pagini se redeschid (sesiuni noi, aceleași conturi, alt charId local).
    const grantMsg = { t: 'reward' as const, id: `${host.code}:0:${gp.charId}`, kills: 3, victory: true };
    host.close();
    await pump([guest], 600);
    check('Room: gazda pleacă → partida invitatului se închide', guest.status === 'closed', guest.status);
    guest.close();
    const hBefore = JSON.parse(cloud.get('data/users/user-H/profile')!) as Profile, gBefore = JSON.parse(cloud.get('data/users/user-G/profile')!) as Profile;
    H = await page('user-H', 'alt-browser-h'); G = await page('user-G', 'alt-browser-g');
    check('Room: redeschise (alt browser, același cont) → fiecare își regăsește propriul personaj și loot',
      H.p.charId === hBefore.charId && G.p.charId === gBefore.charId && H.p.inventory.map(i => i.id).join() === hBefore.inventory.map(i => i.id).join() &&
      G.p.inventory.map(i => i.id).join() === gBefore.inventory.map(i => i.id).join() && G.p.rebirths === 1 && H.p.rebirths === 0,
      `gazda ${H.p.charId} (${H.p.inventory.length} obiecte), invitat ${G.p.charId} (${G.p.inventory.length} obiecte)`);
    G.svc.ingest(grantMsg); // aceeași acordare primită din nou (ex. mesaj întârziat)
    await sleep(20);
    check('Room: recompensa deja primită nu se reaplică după redeschidere', G.svc.profile!.xp === gBefore.xp && G.svc.profile!.level === gBefore.level && G.svc.profile!.inventory.length === gBefore.inventory.length && G.n.length === 1 && !G.n[0].applied);
    // Partidă nouă după redeschidere: gazda creează, invitatul intră; fiecare cu loadout-ul propriu.
    const host2 = await Session.open({ mode: 'create', name: 'Gazda', charId: H.p.charId, net: { kind: 'bc', api: broadcastRoomApi() }, profile: H.svc });
    const guest2 = await Session.open({ mode: 'join', code: host2.code, name: 'Oaspete', charId: G.p.charId, net: { kind: 'bc', api: broadcastRoomApi() }, profile: G.svc });
    await pump([host2, guest2], 300);
    const w2 = host2.server!.matches.get(host2.code)!.world;
    check('Room: în partida nouă invitatul are runa permanentă din reborn, gazda nu', w2.player(guest2.pid)!.runes.includes('chain_bolt') && !w2.player(host2.pid)!.runes.includes('chain_bolt'));
    host2.close(); guest2.close();
    await sleep(50);
  }

  // ───────── 6. Același scenariu pe serverul Node: repornire, alt „browser” (charId din localStorage) ─────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'cdf-prof2-'));
    try {
      let store: ProfileStore = new FileProfileStore(dir);
      let server = new GameServer({ seed: () => 9, profiles: store });
      let sH = serverSvc(server), sG = serverSvc(server);
      await sH.load('nd-H', 'Gazda'); await sG.load('nd-G', 'Oaspete');
      const nH = notices(sH), nG = notices(sG);
      const H = await Session.open({ mode: 'create', name: 'Gazda', charId: 'nd-H', server, profile: sH });
      const G = await Session.open({ mode: 'join', code: H.code, name: 'Oaspete', charId: 'nd-G', server, profile: sG });
      run(server, [H, G], 2);
      H.debug('skipTo', 'victory'); run(server, [H, G], 3); await flush();
      check('Node: gazda și invitatul primesc recompensa o singură dată', nH.length === 1 && nG.length === 1 && sH.profile!.claimed.length === 1 && sG.profile!.claimed.length === 1);
      const code = H.code;
      const hInv = sH.profile!.choices.map(i => i.id).join(), gInv = sG.profile!.choices.map(i => i.id).join();
      H.close(); G.close(); sH.close(); sG.close(); server.stop();
      store = new FileProfileStore(dir);
      server = new GameServer({ seed: () => 9, profiles: store });
      sH = serverSvc(server); sG = serverSvc(server);
      const pH = await sH.load('nd-H', 'Gazda'), pG = await sG.load('nd-G', 'Oaspete');
      check('Node: după repornire fiecare își regăsește personajul și lootul propriu', pH.choices.map(i => i.id).join() === hInv && pG.choices.map(i => i.id).join() === gInv && hInv !== gInv && hInv.includes('nd-H'));
      // Aceeași partidă/generație decontată din nou (cod reutilizat) → nu se reaplică.
      const m = server.createMatch(code);
      const H2 = await Session.open({ mode: 'join', code: m.code, name: 'Gazda', charId: 'nd-H', server, profile: sH });
      run(server, [H2], 2);
      H2.debug('skipTo', 'victory'); run(server, [H2], 3); await flush();
      check('Node: aceeași recompensă (același id) nu se reaplică nici după repornire', m.code === code && sH.profile!.claimed.length === 1 && sH.profile!.choices.map(i => i.id).join() === hInv);
      H2.close(); sH.close(); sG.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
