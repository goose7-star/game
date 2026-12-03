// Teste Riven: modurile AUTO-LUPTĂ și AUTO-DUNGEON. Botul produce doar InputState; nimic nu e scurtat (fără god-mode, fără damageEnemy).
import { World } from '../../src/sim/world';
import { botInput } from '../../src/sim/bot';
import { startExpedition } from '../../src/sim/director';
import { collectZones, zoneAt } from '../../src/sim/bot/perception';
import type { GameEvent, Hazard, InputState, PlayerLoadout } from '../../src/sim/types';
import { NO_GEAR } from '../../src/sim/types';
import { dist, len } from '../../src/sim/math';

export default async function (t: any) {
  const { check, input, DT } = t;

  /** Rulează o expediție completă cu toți jucătorii în auto_dungeon. */
  const expedition = (seed: number, ids: string[], maxT = 900) => {
    const w = new World(seed, { players: ids.map(id => ({ id, name: id })) });
    for (const p of w.players) w.setMode(p.id, 'auto_dungeon');
    const rooms: string[] = [];
    const statuses = new Set<string>();
    let hurt = 0, steps = 0;
    while (!w.over && w.time < maxT && steps < maxT * 90) {
      w.step(DT, {});
      steps++;
      for (const p of w.players) statuses.add(p.botStatus);
      for (const e of w.drainEvents() as GameEvent[]) {
        if (e.type === 'roomEnter') rooms.push(e.roomId);
        if (e.type === 'heroHurt') hurt += e.amount;
      }
    }
    return { w, rooms, statuses, hurt, steps };
  };

  // ───────── (1) auto_dungeon solo: expediția completă, 5 seed-uri ─────────
  {
    const res: string[] = [];
    let wins = 0, all = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = expedition(seed, ['p1']);
      if (r.w.phase === 'victory' && r.rooms.join('>') === 'chains>furnaces>altar>bell') wins++;
      res.push(`${seed}:${r.w.phase === 'victory' ? 'V' : r.w.phase}@${r.w.time.toFixed(0)}s/dmg${r.hurt}`);
      r.statuses.forEach(s => all.add(s));
    }
    check('Auto-dungeon solo: victorie pe 5/5 seed-uri, < 15 min simulate', wins === 5, res.join(' '));
    check('Auto-dungeon solo: statusuri în română afișate pe parcurs',
      ['Caută ținte', 'Atacă: Zgură', 'Atacă: Supapă', 'Ridică relicva', 'Spre altar', 'Spre poartă', 'Luptă cu Turnătorul'].every(s => all.has(s)),
      [...all].join(' | '));
  }

  // ───────── (2) auto_dungeon duo: ambii boți ─────────
  {
    const res: string[] = [];
    let wins = 0;
    for (const seed of [11, 12, 13]) {
      const r = expedition(seed, ['A', 'B']);
      if (r.w.phase === 'victory' && r.rooms.join('>') === 'chains>furnaces>altar>bell') wins++;
      res.push(`${seed}:${r.w.phase === 'victory' ? 'V' : r.w.phase}@${r.w.time.toFixed(0)}s`);
    }
    check('Auto-dungeon duo (ambii boți): expediția terminată cu victorie', wins === 3, res.join(' '));
  }

  // Preferințe/încărcături diferite: aceleași sisteme (rune permanente → altarul oferă doar ce lipsește / binecuvântare).
  {
    const lo = (runes: PlayerLoadout['permanentRunes']): PlayerLoadout => ({ permanentRunes: runes, gear: { ...NO_GEAR, sealDurationMul: 1.5 }, level: 5 });
    const w = new World(31, { players: [{ id: 'A', name: 'A', loadout: lo(['chain_bolt']) }, { id: 'B', name: 'B', loadout: lo(['chain_bolt', 'explosive_seal']) }] });
    w.setMode('A', 'auto_dungeon'); w.setMode('B', 'auto_dungeon');
    Object.assign(w.player('A')!.botPrefs, { target: 'weakest', spell: 'seal', rune: 'chain_bolt', mod: 'ember_chain' });
    Object.assign(w.player('B')!.botPrefs, { target: 'ranged', spell: 'bolt' });
    let seals = 0;
    for (let i = 0; i < 60 * 900 && !w.over; i++) { w.step(DT, {}); for (const e of w.drainEvents()) if (e.type === 'sealPlace' && e.pid === 'A') seals++; }
    const A = w.player('A')!, B = w.player('B')!;
    check('Auto-dungeon cu preferințe: rună preferată deja permanentă → alege oferta; mod din preferințe; victorie',
      w.phase === 'victory' && A.runes.includes('explosive_seal') && A.mod === 'ember_chain' && B.mod === 'split_hook' && B.altarBonus > 1 && seals > 0,
      `faza=${w.phase} runeA=${A.runes} modA=${A.mod} bonusB=${B.altarBonus} sigilii=${seals}`);
  }

  // ───────── (3) mixt: A manual (stă pe loc), B auto_dungeon — B nu trece poarta singur ─────────
  {
    const w = new World(41, { players: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] });
    w.debugSkipTo('reward');
    w.setMode('B', 'auto_dungeon');
    const A = w.player('A')!, B = w.player('B')!;
    const idleA = () => input({ aim: { x: 0, y: 0 }, manual: true });
    let waitT = 0, sawWait = false;
    for (let i = 0; i < 60 * 60 && w.dungeon.roomId === 'furnaces'; i++) {
      if (A.choosingMod) w.chooseMod('split_hook', 'A'); // alegerea omului din UI
      w.step(DT, { A: idleA() });
      if (B.botStatus === 'Așteaptă colegul') { sawWait = true; waitT += DT; }
      if (waitT > 4) break;
    }
    const gp = w.dungeon.gatePos!;
    check('Mixt: B (auto) ajunge în zona porții și așteaptă, statusul „Așteaptă colegul”',
      sawWait && w.dungeon.roomId === 'furnaces' && w.dungeon.gateOpen && dist(B.hero.pos, gp) <= w.dungeon.gateZoneRadius,
      `cameră=${w.dungeon.roomId} status=${B.botStatus} așteptat=${waitT.toFixed(1)}s`);
    // A intră în zonă (input manual) → trec amândoi.
    for (let i = 0; i < 60 * 10 && w.dungeon.roomId === 'furnaces'; i++) {
      const d = { x: gp.x - A.hero.pos.x, y: gp.y - A.hero.pos.y }, l = Math.hypot(d.x, d.y);
      w.step(DT, { A: input({ move: l > 10 ? { x: d.x / l, y: d.y / l } : { x: 0, y: 0 }, aim: gp, manual: true }) });
    }
    check('Mixt: când A intră în zona porții, echipa trece în camera următoare', w.dungeon.roomId === 'altar', w.dungeon.roomId);
  }

  // ───────── Duo: botul ridică colegul căzut ─────────
  {
    const w = new World(42, { players: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] });
    w.debugSkipTo('arena');
    w.setMode('B', 'auto_dungeon');
    const A = w.player('A')!, B = w.player('B')!;
    A.hero.pos = { x: -300, y: 200 }; A.hero.alive = false; A.hero.hp = 0;
    let status = '', revived = false;
    for (let i = 0; i < 60 * 8 && !revived; i++) {
      w.step(DT, { A: input({ aim: { x: 0, y: 0 } }) });
      if (B.botStatus) status = status || B.botStatus;
      for (const e of w.drainEvents()) if (e.type === 'revive' && e.pid === 'A' && e.by === 'B') revived = true;
    }
    check('Duo: botul merge la colegul căzut („Ridică colegul”) și îl ridică', revived && status === 'Ridică colegul' && A.hero.alive, `status=${status}`);
  }

  // ───────── (4) auto_combat: deplasarea e exact a omului; atacă singur; eschiva manuală în același cadru ─────────
  {
    const w = new World(51);
    w.debugSkipTo('arena');
    w.enemies = [];
    const p = w.players[0];
    w.setMode(p.id, 'auto_combat');
    p.hero.pos = { x: 300, y: -250 };
    const g = w.spawnEnemy('grunt', { x: 140, y: -250 });
    g.ai.cd = 99;
    const human = input({ move: { x: -1, y: 0 }, aim: { x: 300, y: 300 }, manual: true });
    let same = true;
    for (let i = 0; i < 30; i++) {
      const out = botInput(w, p, human, DT);
      if (out.move.x !== human.move.x || out.move.y !== human.move.y) same = false;
    }
    const y0 = p.hero.pos.y, x0 = p.hero.pos.x;
    w.step(DT, human); w.step(DT, human); w.step(DT, human);
    check('Auto-luptă: input-ul botului păstrează exact deplasarea omului', same && Math.abs(p.hero.pos.y - y0) < 0.5 && p.hero.pos.x < x0,
      `dy=${(p.hero.pos.y - y0).toFixed(2)} dx=${(p.hero.pos.x - x0).toFixed(1)}`);
    const srcs = new Set<string>();
    for (let i = 0; i < 60 * 3 && g.alive; i++) {
      w.step(DT, input({ move: { x: 0, y: 0 }, aim: { x: 300, y: 300 }, manual: true }));
      for (const e of w.drainEvents()) if (e.type === 'hit' && e.enemyId === g.id && e.pid === p.id) srcs.add(e.source);
    }
    check('Auto-luptă: atacă singur inamicul din rază (lovitură / suliță / magie)', !g.alive || g.hp < g.maxHp, `surse=${[...srcs].join(',')} hp=${g.hp}`);
    run0(w, 1.0);
    w.drainEvents();
    p.hero.dashCd = 0;
    w.step(DT, input({ move: { x: 0, y: 1 }, aim: { x: 0, y: 0 }, dashPressed: true, manual: true }));
    const dash = w.drainEvents().find(e => e.type === 'dash') as any;
    check('Auto-luptă: eschiva manuală se execută în același cadru, în direcția omului', !!dash && dash.dir.y > 0.99 && p.mode === 'auto_combat');
  }

  // Auto-luptă: stilul suliței — aruncă dincolo de manechin și îl prinde la retur (traseul real spear → erou).
  {
    const w = new World(52);
    w.debugSkipTo('arena');
    w.enemies = [];
    const p = w.players[0];
    w.setMode(p.id, 'auto_combat');
    p.hero.pos = { x: 300, y: -250 };
    const d = w.spawnEnemy('dummy', { x: 60, y: -250 });
    d.returnOnly = true; d.hp = d.maxHp = 26;
    const srcs: string[] = [];
    let throwAim: any = null;
    for (let i = 0; i < 60 * 4 && d.alive; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 }, manual: true }));
      for (const e of w.drainEvents()) {
        if (e.type === 'hit' && e.enemyId === d.id) srcs.push(e.source);
        if (e.type === 'spearRecall' && !throwAim) throwAim = e.pos;
      }
    }
    check('Auto-luptă: sulița aruncată dincolo de țintă, rechemată de dincolo de ea (doar returul o rănește)',
      !d.alive && srcs.length >= 2 && srcs.every(s => s === 'return') && !!throwAim && throwAim.x < d.pos.x - 15,
      `surse=${srcs.join(',')} rechemată de la x=${throwAim?.x?.toFixed(0)} (ținta la x=60)`);
  }

  // Auto-luptă: după o aruncare manuală, botul nu recheamă sulița ~1 s (chiar dacă un inamic e pe traseul returului).
  {
    const w = new World(53);
    w.debugSkipTo('arena');
    w.enemies = [];
    const p = w.players[0];
    w.setMode(p.id, 'auto_combat');
    p.hero.pos = { x: 300, y: -250 };
    w.step(DT, input({ aim: { x: -100, y: -250 }, spearPressed: true, manual: true }));
    const e = w.spawnEnemy('dummy', { x: 150, y: -250 }); e.returnOnly = true;
    let recallT = -1;
    for (let i = 0; i < 60 * 2.5 && recallT < 0; i++) {
      w.step(DT, input({ aim: { x: -100, y: -250 }, manual: true }));
      for (const ev of w.drainEvents()) if (ev.type === 'spearRecall') recallT = w.time;
    }
    const thrownAt = 0;
    check('Auto-luptă: botul nu anulează aruncarea manuală (rechemare abia după ~1 s)', recallT >= 0.95 + thrownAt && recallT < 2.2, `rechemare la t=${recallT.toFixed(2)}s`);
  }

  // ───────── (5) preluarea controlului în timpul bossului ─────────
  {
    const w = new World(61);
    w.setMode('p1', 'auto_dungeon');
    w.debugSkipTo('boss');
    const p = w.players[0];
    for (let i = 0; i < 60 * 2; i++) w.step(DT, {});
    const st = p.botStatus;
    w.drainEvents();
    // Notă: în timpul unui hitstop World.step iese înainte de verificarea preluării; input-ul rămâne și se aplică
    // în primul pas fără hitstop (≤ ~0.07 s). Cerem preluarea în primul pas simulat efectiv.
    const hs = w.hitstop > 0;
    const t0 = w.time;
    w.step(DT, input({ move: { x: 0, y: 1 }, aim: { x: 0, y: 0 }, manual: true }));
    let frames = 1;
    while (p.mode !== 'manual' && frames < 10) { w.step(DT, {}); frames++; }
    const ev = w.drainEvents().find(e => e.type === 'modeChanged') as any;
    check('Preluare: input manual cu deplasare în auto_dungeon (boss) → manual în primul pas simulat, modeChanged takeover=true',
      p.mode === 'manual' && !!ev && ev.takeover === true && ev.mode === 'manual' && ev.pid === 'p1' && st === 'Luptă cu Turnătorul' && w.time - t0 <= DT * 1.5,
      `status anterior=${st} cadre=${frames} hitstop la apăsare=${hs}`);
  }

  // ───────── (6) eschiva prin undă ─────────
  {
    let dodged = 0, dashed = 0;
    const N = 8;
    for (let k = 0; k < N; k++) {
      const w = new World(70 + k);
      w.debugSkipTo('arena');
      const p = w.players[0];
      w.setMode(p.id, 'auto_dungeon');
      const a = k * 0.8, r = 180 + (k % 4) * 80;
      p.hero.pos = { x: Math.cos(a) * r, y: Math.sin(a) * r };
      const wave: Hazard = { kind: 'wave', center: { x: 0, y: 0 }, r: 78, thickness: 46, speed: 330, maxR: 600, damage: 24, hitHero: false };
      w.hazards.push(wave);
      let hit = false, sawStatus = false;
      for (let i = 0; i < 60 * 2.2; i++) {
        w.step(DT, {});
        if (p.botStatus === 'Evită unda') sawStatus = true;
        for (const e of w.drainEvents()) {
          if (e.type === 'heroHurt' && e.source === 'wave') hit = true;
          if (e.type === 'dash') dashed++;
        }
      }
      if (!hit && sawStatus) dodged++;
    }
    check('Auto-dungeon: eschivează prin undă în majoritatea încercărilor', dodged >= N - 1 && dashed >= N - 1, `${dodged}/${N} evitate, eschive=${dashed}`);
  }

  // Auto-dungeon: iese din jetul de foc semnalizat.
  {
    const w = new World(81);
    w.debugSkipTo('furnaces');
    const p = w.players[0];
    w.setMode(p.id, 'auto_dungeon');
    let fire = 0, saw = false;
    for (let i = 0; i < 60 * 30 && w.dungeon.roomId === 'furnaces'; i++) {
      w.step(DT, {});
      if (p.botStatus === 'Evită jetul de foc') saw = true;
      for (const e of w.drainEvents()) if (e.type === 'heroHurt' && e.source === 'fire') fire++;
    }
    check('Auto-dungeon: Cuptoarele fără arsuri de la jeturi (iese din fâșia semnalizată)', fire === 0, `arsuri=${fire} status văzut=${saw}`);
  }

  // ═════════ Etapa 2: botul cu orice combinație Q/E ═════════
  const skLo = (q: any, e: any, extra: any = {}): PlayerLoadout => ({ permanentRunes: [], gear: { ...NO_GEAR }, level: 1, skills: { q, e }, unlockedSkills: ['bolt', 'seal', 'nova', 'storm'], ...extra });
  for (const [q, e, seeds] of [['bolt', 'storm', [1, 2]], ['seal', 'nova', [1, 2]]] as const) {
    const res: string[] = [];
    let wins = 0;
    const used: Record<string, number> = {};
    for (const seed of seeds) {
      const w = new World(seed, { players: [{ id: 'p1', name: 'p1', loadout: skLo(q, e) }] });
      w.setMode('p1', 'auto_dungeon');
      const rooms: string[] = [];
      while (!w.over && w.time < 900) {
        w.step(DT, {});
        for (const ev of w.drainEvents() as GameEvent[]) {
          if (ev.type === 'roomEnter') rooms.push(ev.roomId);
          if (['bolt', 'sealPlace', 'nova', 'stormPlace', 'stormCenter'].includes(ev.type)) used[ev.type] = (used[ev.type] ?? 0) + 1;
        }
      }
      if (w.phase === 'victory' && rooms.join('>') === 'chains>furnaces>altar>bell') wins++;
      res.push(`${seed}:${w.phase === 'victory' ? 'V' : w.phase}@${w.time.toFixed(0)}s`);
    }
    const okUse = q === 'bolt' ? used.bolt > 0 && used.stormPlace > 0 : used.sealPlace > 0 && used.nova > 0;
    check(`Auto-dungeon cu (${q}, ${e}): Turnătoria terminată, ambele magii folosite`, wins === seeds.length && okUse, `${res.join(' ')} ${JSON.stringify(used)}`);
  }

  // Furtuna: botul plasează triunghiul, aruncă sulița în centru și NU o recheamă până la descărcare.
  {
    const w = new World(91, { players: [{ id: 'p1', name: 'p1', loadout: skLo('bolt', 'storm') }] });
    w.debugSkipTo('arena'); w.enemies = []; w.director.clearT = -1e9;
    const p = w.players[0];
    p.hero.pos = { x: 250, y: 420 };
    p.hero.boltCd = 99;
    w.setMode('p1', 'auto_combat');
    for (const pos of [{ x: 240, y: 170 }, { x: 290, y: 190 }, { x: 210, y: 210 }]) { const g = w.spawnEnemy('grunt', pos); g.hp = g.maxHp = 9999; g.ai.cd = 99; }
    w.drainEvents();
    let placeT = -1, centerT = -1, recallInCharge = false;
    for (let i = 0; i < 60 * 3; i++) {
      w.step(DT, input({ aim: { x: 0, y: 0 } }));
      const storm = w.hazards.find(h => h.kind === 'storm' && h.stage === 'charge');
      for (const ev of w.drainEvents() as GameEvent[]) {
        if (ev.type === 'stormPlace' && placeT < 0) placeT = w.time;
        if (ev.type === 'stormCenter' && centerT < 0) centerT = w.time;
        if (ev.type === 'spearRecall' && storm) recallInCharge = true;
      }
      if (centerT > 0) break;
    }
    check('Bot + Furtuna: plasare pe grup, sulița aruncată în centru, fără rechemare înainte de descărcare → centru activat',
      placeT > 0 && centerT > placeT && !recallInCharge, `plasare=${placeT.toFixed(2)} centru=${centerT.toFixed(2)} rechemare=${recallInCharge}`);
  }

  // Nova: păstrată pentru ≥3 inamici aproape (novaReserve), folosită imediat fără rezervă.
  {
    const novaWith = (n: number, reserve: boolean) => {
      const w = new World(92, { players: [{ id: 'p1', name: 'p1', loadout: skLo('nova', 'seal') }] });
      w.debugSkipTo('arena'); w.enemies = []; w.director.clearT = -1e9;
      const p = w.players[0];
      p.hero.pos = { x: 250, y: 300 };
      p.botPrefs.novaReserve = reserve;
      p.hero.sealCd = 99;
      w.setMode('p1', 'auto_combat');
      for (let k = 0; k < n; k++) { const g = w.spawnEnemy('grunt', { x: 250 + Math.cos(k * 2.1) * 110, y: 300 + Math.sin(k * 2.1) * 110 }); g.hp = g.maxHp = 9999; g.ai.cd = 99; }
      w.drainEvents();
      let novas = 0;
      for (let i = 0; i < 20; i++) { w.step(DT, input({ aim: { x: 0, y: 0 } })); for (const ev of w.drainEvents()) if (ev.type === 'nova') novas++; }
      return novas;
    };
    const a = novaWith(1, true), b = novaWith(3, true), c = novaWith(1, false);
    check('Bot + Nova: cu rezervă doar la ≥3 inamici aproape; fără rezervă și la 1', a === 0 && b === 1 && c === 1, `1/rez=${a} 3/rez=${b} 1/fără=${c}`);
  }

  // ═════════ Cripta, Veteran, ramificația ═════════
  {
    const runExp = (seed: number, dun: string, diff: 'normal' | 'veteran', branch: boolean, pref?: 'elite' | 'challenge') => {
      const w = new World(seed, { players: [{ id: 'p1', name: 'p1', loadout: skLo('bolt', 'storm') }] });
      startExpedition(w, dun, diff, { branch });
      w.setMode('p1', 'auto_dungeon');
      if (pref) w.players[0].botPrefs.branch = pref;
      const rooms: string[] = [];
      while (!w.over && w.time < 900) {
        w.step(DT, {});
        for (const ev of w.drainEvents() as GameEvent[]) if (ev.type === 'roomEnter') rooms.push(ev.roomId);
      }
      return { w, rooms, tag: `${seed}:${w.phase === 'victory' ? 'V' : w.phase}@${w.time.toFixed(0)}s` };
    };
    const crypt = [1, 2, 3].map(s => runExp(s, 'crypt', 'normal', false));
    check('Auto-dungeon: Cripta solo cu (bolt, storm), fără vindecare artificială, 3/3 seed-uri',
      crypt.every(r => r.w.phase === 'victory' && r.rooms.slice(-4).join('>') === 'gallery>ossuary>conductors>choir'), crypt.map(r => r.tag).join(' '));
    const vet = [1, 2].map(s => runExp(s, 'foundry', 'veteran', false));
    check('Auto-dungeon: Turnătoria Veteran solo cu (bolt, storm)', vet.every(r => r.w.phase === 'victory'), vet.map(r => r.tag).join(' '));
    const be = runExp(1, 'foundry', 'normal', true), bc = runExp(2, 'foundry', 'normal', true, 'challenge');
    check('Auto-dungeon: ramificația după botPrefs.branch (implicit elita; provocarea pe plăci) și victorie',
      be.w.phase === 'victory' && be.rooms.includes('branch_elite') && bc.w.phase === 'victory' && bc.rooms.includes('branch_plates'), `${be.tag} ${be.rooms.join('>')} | ${bc.tag} ${bc.rooms.join('>')}`);
  }
  {
    // Percepția vede pericolele noi: ecou (doar în ultimele ~0,85 s și cât lovește), sector incins, placă.
    const w = new World(93);
    w.debugSkipTo('arena'); w.enemies = [];
    const p = w.players[0];
    const at = { x: 200, y: 200 };
    const echo: any = { kind: 'echo', shape: 'circle', path: [{ ...at }], width: 60, radius: 60, delay: 1.6, gap: 0.9, strike: 0.45, t: 0, state: 'mark', n: 0, repeats: 1, damage: 10, hit: [] };
    w.hazards.push(echo);
    const early = !zoneAt(collectZones(w, p), at);
    echo.t = 1.0;
    const late = zoneAt(collectZones(w, p), at)?.label === 'Evită ecoul';
    w.hazards = [{ kind: 'hot_sector', center: { x: 0, y: 0 }, rIn: 100, rOut: 250, a0: 0, a1: 1, state: 'warn', t: 0, warn: 0.9, life: 7, damage: 7, tickCd: 0.5, avoid: [] } as any];
    const hot = !!zoneAt(collectZones(w, p), { x: 170, y: 60 }) && !zoneAt(collectZones(w, p), { x: -170, y: 60 });
    w.hazards = [{ kind: 'plate', pos: { ...at }, radius: 50, state: 'idle', t: 0, damage: 10 } as any];
    const idle = !zoneAt(collectZones(w, p), at);
    (w.hazards[0] as any).state = 'lit';
    const lit = !!zoneAt(collectZones(w, p), at);
    check('Percepție: ecou periculos doar în ultimele 0,85 s, sector incins (arc), placă aprinsă', early && late && hot && idle && lit, `${early} ${late} ${hot} ${idle} ${lit}`);
  }

  function run0(w: World, s: number) { for (let i = 0; i < Math.round(s / DT); i++) w.step(DT, input({ aim: { x: 300, y: 300 }, manual: true }) as InputState); }
  void len;
}
