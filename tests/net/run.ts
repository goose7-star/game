// Teste de rețea (Nexus): GameServer + transport local / BroadcastChannel, fără browser. Rulează cu: npm run test:net
import { GameServer, type ServerConn } from '../../src/net/GameServer';
import { Session } from '../../src/net/session';
import { broadcastRoomApi, type RoomApiLike } from '../../src/net/transport';
import { WorldView, jsonBytes } from '../../src/net/snapshot';
import type { GameEvent, InputState, Vec } from '../../src/sim/types';
import type { WireSnapshot } from '../../src/net/protocol';

const DT = 1 / 30;
let failures = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  results.push(`${ok ? 'TRECUT' : 'PICAT '}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures++;
}
const inp = (o: Partial<InputState> = {}): InputState => ({ move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, meleePressed: false, spearPressed: false, dashPressed: false, ...o });
const norm = (v: Vec) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Avansează serverul și clienții cu n tick-uri; `drive` dă input-ul fiecărui client la fiecare tick. */
function run(server: GameServer, clients: Session[], n: number, drive?: (i: number) => void, evs?: GameEvent[][]) {
  for (let i = 0; i < n; i++) {
    drive?.(i);
    server.tick();
    clients.forEach((c, j) => { c.update(DT); const e = c.view.drainEvents(); if (evs) evs[j].push(...e); });
  }
}

// ───────── (a) doi clienți, același cod: mișcare + același inamic, aceeași viață ─────────
{
  const server = new GameServer({ seed: () => 7 });
  const A = await Session.open({ mode: 'create', name: 'Flavius', charId: 'char-A', server });
  const B = await Session.open({ mode: 'join', code: A.code.toLowerCase(), name: 'Prieten', charId: 'char-B', server });
  check('Cod: 5 litere fără ambiguități', /^[ACDEFGHJKMNPQRTUVWXY]{5}$/.test(A.code), A.code);
  check('Join: ambii în aceeași partidă, pid-uri diferite', A.code === B.code && A.pid !== B.pid && server.matches.size === 1, `${A.pid}/${B.pid}`);
  const m = server.matches.get(A.code)!;
  run(server, [A, B], 6);
  check('Ambii văd ambii eroi', A.view.players.length === 2 && B.view.players.length === 2 && A.view.hero !== B.view.player(A.pid)!.hero);
  const a0 = { ...m.world.player(A.pid)!.hero.pos }, b0 = { ...m.world.player(B.pid)!.hero.pos };
  run(server, [A, B], 30, () => { A.sendInput(inp({ move: { x: 1, y: 0 } })); B.sendInput(inp({ move: { x: 0, y: 1 } })); });
  run(server, [A, B], 6, () => { A.sendInput(inp()); B.sendInput(inp()); });
  const wa = m.world.player(A.pid)!.hero.pos, wb = m.world.player(B.pid)!.hero.pos;
  check('Fiecare erou se mișcă după propriul input (pe server)', wa.x > a0.x + 100 && Math.abs(wa.y - a0.y) < 5 && wb.y > b0.y + 100 && Math.abs(wb.x - b0.x) < 5,
    `A ${a0.x.toFixed(0)}→${wa.x.toFixed(0)}, B ${b0.y.toFixed(0)}→${wb.y.toFixed(0)}`);
  const seenByA = A.view.player(B.pid)!.hero.pos, seenByB = B.view.hero.pos;
  check('A vede mișcarea lui B exact ca B', Math.abs(seenByA.x - seenByB.x) < 0.5 && Math.abs(seenByA.y - seenByB.y) < 0.5 && Math.abs(seenByB.y - wb.y) < 2,
    `A vede (${seenByA.x.toFixed(1)},${seenByA.y.toFixed(1)}), B (${seenByB.x.toFixed(1)},${seenByB.y.toFixed(1)})`);

  // Același inamic, lovit de amândoi.
  A.debug('clear');
  run(server, [A, B], 1);
  const w = m.world;
  w.player(A.pid)!.hero.pos = { x: 300, y: 210 }; w.player(B.pid)!.hero.pos = { x: 380, y: 210 };
  const e = w.spawnEnemy('grunt', { x: 340, y: 210 });
  e.ai.cd = 99; e.maxHp = e.hp = 200;
  const evs: GameEvent[][] = [[], []];
  run(server, [A, B], 2, undefined, evs);
  run(server, [A, B], 1, () => { A.sendInput(inp({ aim: { x: 340, y: 210 }, meleePressed: true })); B.sendInput(inp({ aim: { x: 340, y: 210 }, meleePressed: true })); }, evs);
  run(server, [A, B], 20, () => { A.sendInput(inp({ aim: { x: 340, y: 210 } })); B.sendInput(inp({ aim: { x: 340, y: 210 } })); }, evs);
  const hpA = A.view.enemyById(e.id)?.hp, hpB = B.view.enemyById(e.id)?.hp;
  check('Ambii lovesc același inamic: aceeași viață în ambele snapshot-uri', hpA !== undefined && hpA === hpB && hpA === e.hp && e.hp < 200, `server=${e.hp} A=${hpA} B=${hpB}`);
  const hitPids = (list: GameEvent[]) => list.filter(x => x.type === 'hit' && x.enemyId === e.id).map(x => x.pid).sort().join(',');
  check('Evenimentele de lovitură ajung la ambii clienți, cu pid-ul autorului', hitPids(evs[0]) === `${A.pid},${B.pid}` && hitPids(evs[1]) === hitPids(evs[0]), `A:[${hitPids(evs[0])}] B:[${hitPids(evs[1])}]`);

  // Apăsarea nu se pierde și nu se dublează: același contor retrimis nu mai lovește.
  const hp1 = e.hp;
  const counters = { melee: 0 };
  B.sendInput(inp({ aim: { x: 340, y: 210 } }));
  run(server, [A, B], 15);
  check('Input repetat fără apăsare nouă nu produce lovituri', e.hp === hp1, `${hp1}→${e.hp}`);
  void counters;

  // (d) al treilea jucător refuzat
  let err = '';
  try { await Session.open({ mode: 'join', code: A.code, name: 'Al treilea', charId: 'char-C', server }); } catch (x) { err = (x as Error).message; }
  check('Al treilea jucător e refuzat cu mesaj lizibil', /plină/.test(err) && m.members.length === 2, err);
  let err2 = '';
  try { await Session.open({ mode: 'join', code: 'QQQQQ', name: 'X', charId: 'char-X', server }); } catch (x) { err2 = (x as Error).message; }
  check('Cod inexistent → eroare lizibilă', /Nu există/.test(err2), err2);

  // (c) reconectare: același charId reia eroul
  const posBefore = { ...w.player(B.pid)!.hero.pos };
  const hpBefore = w.player(B.pid)!.hero.hp;
  (B as unknown as { t: { close(): void } }).t.close(); // pierdere de conexiune (fără „bye”)
  run(server, [A], 30);
  check('Deconectat: jucătorul rămâne în partidă cu connected=false', w.player(B.pid)?.connected === false && A.view.player(B.pid)?.connected === false);
  const B2 = await Session.open({ mode: 'join', code: A.code, name: 'Prieten', charId: 'char-B', server });
  run(server, [A, B2], 4);
  const pB = w.player(B2.pid)!;
  check('Reconectare cu același charId: același pid și același erou', B2.pid === B.pid && pB.connected && Math.hypot(pB.hero.pos.x - posBefore.x, pB.hero.pos.y - posBefore.y) < 40 && pB.hero.hp === hpBefore,
    `pid ${B.pid}→${B2.pid}`);
  run(server, [A, B2], 30, () => B2.sendInput(inp({ move: { x: -1, y: 0 } })));
  check('După reconectare input-ul funcționează', w.player(B2.pid)!.hero.pos.x < posBefore.x - 50);

  // Restart după final: oricare jucător, aceiași jucători, generație nouă.
  A.debug('skipTo', 'victory');
  run(server, [A, B2], 3);
  const genBefore = A.view.gen;
  check('Faza de final ajunge la clienți', A.view.over && B2.view.over, A.view.phase);
  B2.restart();
  run(server, [A, B2], 3);
  check('Restart cerut de oaspete: World nou, aceiași jucători', m.gen === 1 && A.view.gen === genBefore + 1 && B2.view.gen === A.view.gen && !A.view.over && m.world.players.length === 2 && A.view.genChanged,
    `gen=${m.gen} faza=${A.view.phase}`);
  A.sendInput(inp());
  A.restart();
  run(server, [A, B2], 2);
  check('Restart în timpul luptei, cu 2 jucători, e ignorat', m.gen === 1);

  // Expirarea perioadei de grație (30 s) scoate jucătorul.
  (B2 as unknown as { t: { close(): void } }).t.close();
  run(server, [A], 31 * 30);
  check('Fără reconectare în 30 s → scos din partidă', !m.world.player(B.pid) && m.members.length === 1 && A.view.players.length === 1);
}

// ───────── alegeri per jucător prin `act` (setMode / chooseRune): doar pentru expeditor ─────────
{
  const server = new GameServer({ seed: () => 11 });
  const A = await Session.open({ mode: 'create', name: 'A', charId: 'ma', server });
  const B = await Session.open({ mode: 'join', code: A.code, name: 'B', charId: 'mb', server });
  const w = server.matches.get(A.code)!.world;
  B.act('setMode', 'auto_combat');
  B.act('nuExista', 'x');
  run(server, [A, B], 3);
  check('act setMode: schimbă modul doar pentru expeditor, vizibil la ambii', w.player(B.pid)!.mode === 'auto_combat' && w.player(A.pid)!.mode === 'manual' && A.view.player(B.pid)?.mode === 'auto_combat',
    `${w.player(A.pid)!.mode}/${w.player(B.pid)!.mode}`);
  const dz = (A.view as unknown as { dungeon?: unknown }).dungeon;
  check('Starea generică: w.dungeon (getter) ajunge pe client', !!dz && typeof dz === 'object', JSON.stringify(dz).slice(0, 60));
}

// ───────── (b) proba suliței prin rețea: B aruncă, se mută lateral, recheamă; ținta e lovită doar la retur ─────────
{
  const server = new GameServer({ seed: () => 8 });
  const A = await Session.open({ mode: 'create', name: 'A', charId: 'sa', server });
  const B = await Session.open({ mode: 'join', code: A.code, name: 'B', charId: 'sb', server });
  const w = server.matches.get(A.code)!.world;
  A.debug('clear');
  run(server, [A, B], 1);
  w.enemies = [];
  const hb = w.player(B.pid)!.hero;
  hb.pos = { x: 0, y: 100 };
  w.player(A.pid)!.hero.pos = { x: -300, y: -250 };
  const d = w.spawnEnemy('dummy', { x: 200, y: 100 });
  const aim = { x: 200, y: -150 };
  const evs: GameEvent[][] = [[], []];
  run(server, [A, B], 2, undefined, evs);
  run(server, [A, B], 1, () => B.sendInput(inp({ aim, spearPressed: true })), evs);
  run(server, [A, B], 25, () => B.sendInput(inp({ aim })), evs);
  check('Rețea: sulița lui B se înfige la țintă (văzut de A)', A.view.player(B.pid)!.spear.state === 'embedded' && d.hp === d.maxHp, A.view.player(B.pid)!.spear.state);
  // Deplasare laterală prin input (clientul se ghidează după ce vede în view).
  const goal = { x: 200, y: 230 };
  for (let i = 0; i < 120; i++) {
    const p = B.view.hero.pos;
    if (Math.hypot(goal.x - p.x, goal.y - p.y) < 10) break;
    run(server, [A, B], 1, () => B.sendInput(inp({ aim, move: norm({ x: goal.x - p.x, y: goal.y - p.y }) })), evs);
  }
  run(server, [A, B], 6, () => B.sendInput(inp({ aim })), evs);
  check('Rețea: B a ajuns lateral, ținta e între el și suliță', Math.hypot(hb.pos.x - 200, hb.pos.y - 230) < 30, `(${hb.pos.x.toFixed(0)},${hb.pos.y.toFixed(0)})`);
  run(server, [A, B], 1, () => B.sendInput(inp({ aim, spearPressed: true })), evs);
  run(server, [A, B], 40, () => B.sendInput(inp({ aim })), evs);
  const hits = evs[1].filter(x => x.type === 'hit' && x.enemyId === d.id).map(x => `${(x as { source: string }).source}:${x.pid}`);
  check('Rețea: ținta e lovită doar de `return`, atribuit lui B', hits.length > 0 && hits.every(h => h === `return:${B.pid}`), hits.join(','));
  check('Rețea: A vede aceeași viață a țintei', A.view.enemyById(d.id)?.hp === d.hp && d.hp < d.maxHp, `${A.view.enemyById(d.id)?.hp} vs ${d.hp}`);
  check('Rețea: sulița lui B revine, a lui A rămâne în mână', B.view.spear.state === 'held' && A.view.spear.state === 'held');
}

// ───────── mărimea snapshot-ului pe transportul „room” (max 4 KiB) într-o luptă aglomerată ─────────
{
  const server = new GameServer({ seed: () => 9 });
  const sizes: number[] = [];
  let lastEnemies = 0, lastSnap: WireSnapshot | null = null;
  const view = new WorldView(0.15);
  const lossy: ServerConn = {
    snapEvery: 3, reliable: false, maxBytes: 3900,
    send: msg => { if (msg.t === 's') { sizes.push(jsonBytes(msg)); lastSnap = msg; view.push(msg); } else if (msg.t === 'sc') view.addSchemas(msg.sc); else if (msg.t === 'welcome') view.pid = msg.pid; },
  };
  const A = await Session.open({ mode: 'create', name: 'A', charId: 'za', server });
  const h = server.connect(lossy);
  h.receive({ t: 'hello', v: 1, charId: 'zb', name: 'Oaspete cu nume lung', mode: 'join', code: A.code });
  const m = server.matches.get(A.code)!;
  A.debug('god', 'all');
  A.debug('skipTo', 'wave3');
  server.tick();
  // Luptă aglomerată: 16 inamici în plus.
  for (let i = 0; i < 16; i++) m.world.spawnEnemy(i % 3 ? 'grunt' : 'riveter', { x: Math.cos(i) * 250, y: Math.sin(i) * 200 });
  for (let i = 0; i < 30 * 12; i++) {
    A.sendInput(inp({ aim: { x: 0, y: 0 }, meleePressed: i % 9 === 0, spearPressed: i % 40 === 0, move: { x: Math.cos(i / 30), y: Math.sin(i / 30) } }));
    server.tick(); A.update(DT); A.view.drainEvents();
    lastEnemies = Math.max(lastEnemies, m.world.enemies.length);
  }
  const max = Math.max(...sizes), avg = sizes.reduce((a, b) => a + b, 0) / sizes.length;
  check('Room: snapshot-urile încap în 4 KiB', max <= 3900, `max ${max} B, medie ${avg.toFixed(0)} B, ${lastEnemies} inamici max`);
  check('Room: ~10 Hz (la 3 tick-uri)', Math.abs(sizes.length - 120) <= 2, `${sizes.length} snapshot-uri în 12 s`);
  view.update(1);
  check('Room: clientul decodează starea generică (geom, players, enemies)', !!view.geom && view.players.length === 2 && view.enemies.length === (lastSnap!.e as unknown[]).length, `geom=${JSON.stringify(view.geom).slice(0, 40)}…`);
}

// ───────── (e) gazdă / oaspete peste BroadcastChannel (aceeași formă ca room), timp real ─────────
async function roomFlow(label: string, apiFor: () => RoomApiLike) {
  const host = await Session.open({ mode: 'create', name: 'Gazda', charId: 'h1', net: { kind: 'bc', api: apiFor() } });
  const guest = await Session.open({ mode: 'join', code: host.code, name: 'Oaspete', charId: 'g1', net: { kind: 'bc', api: apiFor() } });
  check(`${label}: oaspetele primește welcome`, !!guest.pid && guest.pid !== host.pid && guest.kind === 'bc', `${host.code} ${host.pid}/${guest.pid}`);
  const w = host.server!.matches.get(host.code)!.world;
  const g0 = { ...w.player(guest.pid)!.hero.pos };
  const t0 = Date.now();
  let last = Date.now();
  while (Date.now() - t0 < 1500) {
    await sleep(16);
    const now = Date.now(), dt = (now - last) / 1000; last = now;
    guest.sendInput(inp({ move: { x: -1, y: 0 } }));
    host.sendInput(inp());
    host.update(dt); guest.update(dt);
  }
  for (let i = 0; i < 30; i++) { await sleep(16); guest.sendInput(inp()); host.update(0.016); guest.update(0.016); }
  const gs = w.player(guest.pid)!.hero.pos;
  const seenByHost = host.view.player(guest.pid)!.hero.pos, seenByGuest = guest.view.hero.pos;
  check(`${label}: input-ul oaspetelui (presence) mișcă eroul pe serverul gazdei`, gs.x < g0.x - 150, `${g0.x.toFixed(0)}→${gs.x.toFixed(0)}`);
  check(`${label}: gazda și oaspetele văd aceeași poziție`, Math.abs(seenByHost.x - seenByGuest.x) < 3 && Math.abs(seenByGuest.x - gs.x) < 3, `gazda ${seenByHost.x.toFixed(1)}, oaspete ${seenByGuest.x.toFixed(1)}, server ${gs.x.toFixed(1)}`);
  // Restart cerut de oaspete după final.
  host.debug('skipTo', 'victory');
  for (let i = 0; i < 20; i++) { await sleep(16); host.update(0.016); guest.update(0.016); }
  guest.restart();
  for (let i = 0; i < 40; i++) { await sleep(16); host.update(0.016); guest.update(0.016); }
  check(`${label}: restart cerut de oaspete ajunge la gazdă`, host.view.gen === 1 && guest.view.gen === 1 && !guest.view.over, `gen gazdă ${host.view.gen}, oaspete ${guest.view.gen}`);
  guest.close();
  for (let i = 0; i < 20; i++) { await sleep(16); host.update(0.016); }
  const w2 = host.server!.matches.get(host.code)!.world;
  check(`${label}: oaspetele plecat apare deconectat/scos la gazdă`, !w2.player(guest.pid) || !w2.player(guest.pid)!.connected);
  host.close();
}
await roomFlow('BroadcastChannel', () => broadcastRoomApi());
// Gazdă fără drept de emit (nivel de acces mic): snapshot-urile trec prin presence.
await roomFlow('Room fără emit', () => {
  const api = broadcastRoomApi();
  return { join: async (n: string) => { const r = await api.join(n); return {
    emit: () => Promise.reject({ code: 'not_permitted', message: 'admin-only' }),
    on: r.on.bind(r), presence: r.presence.bind(r), peers: r.peers.bind(r), onPeers: r.onPeers.bind(r), leave: r.leave.bind(r),
  }; } };
});

// Progres prin rețea: recompense, persistență, loadout, refugiu, reborn, serii (tests/net/progress.ts).
await (await import('./progress')).default(check);
// Flux: sesiune nouă → expediție, piață, poartă, prima piesă, recompense individuale, persistență (tests/net/flow.ts).
await (await import('./flow')).default(check);

console.log(results.join('\n'));
console.log(failures === 0 ? '\nToate testele de rețea au trecut.' : `\n${failures} test(e) de rețea picate.`);
process.exit(failures === 0 ? 0 : 1);
