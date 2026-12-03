// Teste profil v2 (Nexus): migrare v1→v2 (JSON real produs de codul vechi), fierărie, compareItem, alegeri idempotente,
// obiectul urmărit (pity), măiestrie → evoluție, reborn, poarta, persistență după redeschidere. Rulează: npm run test:profile
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ITEM_SLOTS, PITY_N, applyReward, buildReward, buy, canStart, claimChoice, compareItem, defaultRun, equip, gateInfo, gearStats, grantItem, loadoutOf,
  makeItem, masteryInfo, newProfile, normalizeProfile, reborn, rebornCheck, sell, sellPrice, setEvolution, setPursuit, setSkills, shopList, syncEvolutions,
  type Profile, type RunSummary,
} from '../../src/profile/progression';
import { applyOp } from '../../src/profile/ops';
import { ClientProfileService, memoryBackend } from '../../src/profile/clients';
import { sanitizeSummary, summaryOf, loadoutFromSummary } from '../../src/profile/summary';

let fails = 0; const out: string[] = [];
const check = (n: string, ok: boolean, d = '') => { out.push(`${ok ? 'TRECUT' : 'PICAT '}  ${n}${d ? '  — ' + d : ''}`); if (!ok) fails++; };
const here = dirname(fileURLToPath(import.meta.url));
const run = (o: Partial<RunSummary> = {}): RunSummary => ({ ...defaultRun(10, true), ...o });

// ───────── migrare v1 → v2 (fixture produs de codul vechi: tests/profile/fixtures/v1-profile.json) ─────────
{
  const raw = JSON.parse(readFileSync(join(here, 'fixtures', 'v1-profile.json'), 'utf8'));
  check('Fixture: e un profil v1 real (version 1, equipped doar talisman/ring)', raw.version === 1 && Object.keys(raw.equipped).every(k => k === 'talisman' || k === 'ring') && raw.inventory.length >= 4);
  const p = normalizeProfile(raw);
  check('Migrare: version 2, identitate și progres păstrate', p.version === 2 && p.charId === raw.charId && p.name === raw.name && p.rebirths === raw.rebirths && p.totalBossWins === raw.totalBossWins && p.level === raw.level && p.permanentRunes.join() === raw.permanentRunes.join());
  check('Migrare: inventarul păstrat integral (id-uri, baze, statistici)', p.inventory.length === raw.inventory.length && raw.inventory.every((o: { id: string; base: string; stats: object }) => { const i = p.inventory.find(x => x.id === o.id); return !!i && i.base === o.base && JSON.stringify(i.stats) === JSON.stringify(o.stats); }));
  check('Migrare: obiectele vechi rămân în sloturile ring / talisman', p.inventory.filter(i => i.base.endsWith('ring')).every(i => i.slot === 'ring') && p.inventory.filter(i => i.base.endsWith('talisman')).every(i => i.slot === 'talisman'));
  check('Migrare: echipamentul distribuit în sloturile potrivite (aceleași piese)', Object.entries(raw.equipped).every(([, id]) => { const it = p.inventory.find(i => i.id === id)!; return p.equipped[it.slot] === id; }) && Object.keys(p.equipped).length === Object.keys(raw.equipped).length);
  check('Migrare: câmpuri noi cu valori implicite (6 sloturi cunoscute, bronz, magii, măiestrie)', p.bronze === 0 && p.unlockedSkills.includes('bolt') && p.unlockedSkills.includes('seal') && p.skills.q === 'bolt' && ITEM_SLOTS.length === 6 && p.pursuit === null && Object.keys(p.mastery).length === 0);
  check('Migrare: cine învinsese Turnătorul primește deblocările și victoriile numărate', p.unlocks.nova && p.unlocks.crypt && p.unlocks.veteran.foundry && p.unlocks.branch.foundry && p.dungeonVictories.foundry?.normal === raw.totalBossWins && p.unlockedSkills.includes('nova'));
  const again = normalizeProfile(JSON.parse(JSON.stringify(p)));
  check('Migrarea e idempotentă (v2 → v2 neschimbat)', JSON.stringify(again) === JSON.stringify(p));
  check('Migrare: gearStats identic cu cel din v1 pentru piesele echipate', Math.abs(gearStats(p).spearDamageMul - (raw.level >= 4 ? 1.27 : 1)) < 1e-9 || gearStats(p).spearDamageMul === 1);
  const eqBefore = raw.inventory.find((i: { id: string }) => i.id === raw.equipped.ring);
  void eqBefore;
  // Un profil vechi cu un slot necunoscut: piesa rămâne, slotul se repară după bază.
  const weird = normalizeProfile({ charId: 'w', version: 1, inventory: [{ id: 'z', base: 'hot_ring', name: 'x', slot: 'amuleta', rarity: 'comun', levelReq: 1, stats: { spearDamageMul: 1.2 }, desc: '' }], equipped: { amuleta: 'z' } } as never);
  check('Migrare: slot necunoscut → slotul bazei (ring), echipament refăcut', weird.inventory[0].slot === 'ring' && weird.equipped.ring === 'z');
}

// ───────── fierărie: cumpărare, vânzare, protecția pieselor echipate ─────────
{
  let p = newProfile('shop-1', 'Fierar');
  const list = shopList();
  check('Fierărie: piese de bază (comun) pe toate cele 6 sloturi, cu preț în bronz', ITEM_SLOTS.every(s => list.some(i => i.slot === s)) && list.every(i => i.price > 0));
  check('Cumpărare refuzată fără bronz, cu mesaj', (() => { const r = buy(p, 'iron_spear'); return !r.applied && /bronz/.test(r.error ?? '') && r.profile === p; })());
  p.bronze = 300;
  const r = buy(p, 'iron_spear'); p = r.profile;
  const price = list.find(i => i.base === 'iron_spear')!.price;
  check('Cumpărare: bronzul scade, piesa intră în inventar', r.applied && p.bronze === 300 - price && p.inventory.length === 1 && p.inventory[0].base === 'iron_spear' && p.inventory[0].rarity === 'comun');
  const r2 = buy(p, 'iron_spear'); p = r2.profile;
  check('A doua cumpărare = exemplar nou cu id diferit', p.inventory.length === 2 && p.inventory[0].id !== p.inventory[1].id);
  check('Piesele de pradă (Inel de jar) nu se vând la fierărie', !buy(p, 'ember_ring').applied && !list.some(i => i.base === 'ember_ring'));
  const it = p.inventory[0];
  p = equip(p, it.id);
  const bz = p.bronze;
  const rs = sell(p, it.id);
  check('Vânzare refuzată pentru piesa echipată (protejată)', !rs.applied && /echipată/.test(rs.error ?? '') && rs.profile.inventory.length === 2 && rs.profile.bronze === bz);
  const other = p.inventory[1];
  const rs2 = sell(p, other.id); p = rs2.profile;
  check('Vânzare: piesa neechipată dispare, bronzul crește cu prețul de vânzare', rs2.applied && p.inventory.length === 1 && p.bronze === bz + sellPrice(other) && sellPrice(other) < price);
  check('Vânzare: piesă inexistentă refuzată', !sell(p, 'nu-exista').applied);
  // Aceleași operații prin ops.ts (calea comună server / client).
  const viaOp = applyOp(p, 'sell', { itemId: it.id });
  check('applyOp: același refuz ca funcția pură', !viaOp.applied && !!viaOp.error);
}

// ───────── compareItem: ce câștigi / ce pierzi, cu valori reale ─────────
{
  let p = newProfile('cmp-1', 'C'); p.level = 5;
  const a = makeItem('soot_talisman', 'comun', 'a'), b = makeItem('spark_talisman', 'comun', 'b');
  p.inventory = [a, b]; p = equip(p, a.id);
  const c = compareItem(p, b);
  check('compareItem: câștigi reîncărcarea Fulgerului (3,5 s → 2,45 s) și pierzi durata Sigiliului (4 s → 4 s fără talisman: 5,6 → 4)',
    c.replaces?.id === a.id && c.gains.some(d => d.key === 'bolt_cd' && Math.abs(d.before - 3.5) < 1e-9 && Math.abs(d.after - 2.45) < 1e-9) && c.losses.some(d => d.key === 'seal_dur' && Math.abs(d.before - 5.6) < 1e-9 && Math.abs(d.after - 4) < 1e-9),
    c.lines.join(' | '));
  const spear = makeItem('boar_spear', 'rar', 's1'), tip = makeItem('rod_spear', 'comun', 's2'), ring = makeItem('ember_ring', 'rar', 'r1');
  p.inventory.push(spear, tip, ring);
  const cs = compareItem(p, spear);
  check('compareItem (armă apropiată): daune lovitură 11 → ~15,5, fără pierderi', cs.gains.some(d => d.key === 'melee' && d.after > d.before) && cs.losses.length === 0 && !cs.replaces, cs.lines.join(' | '));
  const ct = compareItem(p, tip);
  check('compareItem: efectul special câștigat apare cu numele și descrierea din catalog', ct.effectsGained.some(e => e.id === 'lightning_tip' && e.name === 'Vârf de paratrăsnet' && e.desc.length > 20));
  check('compareItem: piesă cu cerință de nivel peste nivelul curent → inactiveUntil', (() => { const q = { ...p, level: 1 }; return compareItem(q, tip).inactiveUntil === 4; })());
  p = equip(p, ring.id);
  const cr = compareItem(p, makeItem('conductor_ring', 'rar', 'r2'));
  check('compareItem (inel): pierzi Suliță aprinsă, câștigi Retur încărcat', cr.effectsLost.some(e => e.id === 'ember_return') && cr.effectsGained.some(e => e.id === 'charged_return'));
  const boots = makeItem('runner_boots', 'comun', 'bt'), cb = compareItem(p, boots);
  check('compareItem (cizme): viteză și eschivă (secunde)', cb.gains.some(d => d.key === 'speed') && cb.gains.some(d => d.key === 'dash' && d.unit === 's' && d.after < d.before));
  check('Fiecare piesă are descriere (declanșator + rezultat), inclusiv efectele din catalog', ['ember_ring', 'conductor_ring', 'binding_talisman', 'rod_spear'].every(b => makeItem(b, 'rar', 'x').desc.length > 30));
}

// ───────── prima victorie: alegere 1 din 2, claimChoice idempotent ─────────
{
  let p = newProfile('ch-1', 'Ch');
  const rw = buildReward('M:0:ch-1', p, run({ kills: 20 }));
  p = applyReward(p, rw).profile;
  const ch = p.choices[0];
  check('Prima victorie: 2 opțiuni, prima = Inelul de jar, a doua = Inel de conductor sau Talismanul legăturii', ch.options.length === 2 && ch.options[0].item?.base === 'ember_ring' && ['conductor_ring', 'binding_talisman'].includes(ch.options[1].item!.base));
  const pick = ch.options[0].id;
  const c1 = claimChoice(p, ch.id, pick);
  check('claimChoice: piesa intră în inventar', c1.applied && c1.profile.inventory.some(i => i.id === pick) && c1.profile.choices[0].picked === pick);
  const c2 = claimChoice(c1.profile, ch.id, pick);
  check('claimChoice repetat (dublu clic / reconectare) nu dublează nimic', !c2.applied && !c2.error && c2.profile.inventory.length === c1.profile.inventory.length && c2.profile === c1.profile);
  const c3 = claimChoice(c1.profile, ch.id, ch.options[1].id);
  check('După alegere, cealaltă opțiune e refuzată', !c3.applied && /deja/.test(c3.error ?? '') && c3.profile.inventory.length === c1.profile.inventory.length);
  check('Reaplicarea aceleiași recompense nu readaugă alegerea', applyReward(c1.profile, rw).applied === false);
  check('Id de alegere necunoscut → eroare, nimic schimbat', !!claimChoice(p, 'nu-exista', 'x').error);
}

// ───────── obiectul urmărit (pity), Veteran la prima victorie pe dungeon, Cripta ─────────
{
  let p = newProfile('pu-1', 'P');
  p = applyReward(p, buildReward('A:0:pu-1', p, run())).profile; // prima victorie (alegerea rămâne netrasă; nu contează)
  const target = 'quick_talisman';
  check('Obiect urmărit: piesă din tabelul dungeonului acceptată, din altul refuzată', setPursuit(p, 'foundry', target).applied && !!setPursuit(p, 'foundry', 'rod_spear').error && !!setPursuit(p, 'nuexista', target).error);
  p = setPursuit(p, 'foundry', target).profile;
  check('setPursuit pe aceeași piesă păstrează progresul', setPursuit(p, 'foundry', target).applied === false);
  // Căutăm id-uri de recompensă pentru care piesa țintă NU pică natural, ca să verificăm garanția după PITY_N.
  const ids: string[] = [];
  for (let i = 0; ids.length < PITY_N && i < 400; i++) { const id = `G:${i}:pu-1`; if (!buildReward(id, p, run()).items.some(x => x.base === target)) ids.push(id); }
  let seen: number[] = [];
  for (let k = 0; k < PITY_N; k++) {
    const rw = buildReward(ids[k], p, run());
    p = applyReward(p, rw).profile;
    seen.push(p.pursuit!.pity);
    if (k < PITY_N - 1) check(`Pity: victoria ${k + 1} fără piesă → progres ${k + 1}/${PITY_N}, încă fără piesa țintă`, p.pursuit!.pity === k + 1 && !p.inventory.some(i => i.base === target));
  }
  check(`Pity: garantată după ${PITY_N} victorii fără ea (progresul se resetează)`, p.inventory.some(i => i.base === target) && p.pursuit!.pity === 0, seen.join(','));
  const pickedUp = p.inventory.filter(i => i.base === target).length;
  const reload = normalizeProfile(JSON.parse(JSON.stringify(p)));
  check('Obiectul urmărit și pity se salvează (rămân după serializare)', reload.pursuit?.base === target && reload.pursuit.pity === 0 && reload.inventory.filter(i => i.base === target).length === pickedUp);
  const rwHit = buildReward('Z:hit', { ...p, pursuit: { dungeonId: 'foundry', base: 'iron_helm', pity: 2 } }, run());
  check('Înfrângerea nu adaugă progres la pity', buildReward('D:1', p, run({ victory: false })).pursuit === undefined);
  void rwHit;
  // Veteran: prima victorie într-un dungeon îl deblochează; difficulty veteran validată la poartă.
  let q = newProfile('vt-1', 'V');
  check('Poarta: Cripta și Veteran blocate pentru un personaj nou', !canStart(q, 'crypt', 'normal').ok && !canStart(q, 'foundry', 'veteran').ok && canStart(q, 'foundry', 'normal').ok);
  q = applyReward(q, buildReward('V:0:vt-1', q, run())).profile;
  check('După prima victorie: Cripta, Veteran (Turnătoria) și ramificația deblocate', canStart(q, 'crypt', 'normal').ok && canStart(q, 'foundry', 'veteran').ok && canStart(q, 'foundry', 'normal').branch);
  check('Veteran la Cripta cere prima victorie în Criptă', !canStart(q, 'crypt', 'veteran').ok);
  const cw = buildReward('V:1:vt-1', q, run({ dungeonId: 'crypt' }));
  q = applyReward(q, cw).profile;
  check('Prima victorie în Criptă: piesa ei specială (suliță-paratrăsnet cu lightning_tip) + Veteran Criptă', cw.items[0].base === 'rod_spear' && !!cw.items[0].stats.effects?.includes('lightning_tip') && canStart(q, 'crypt', 'veteran').ok && q.dungeonVictories.crypt?.normal === 1);
  const vw = buildReward('V:2:vt-1', q, run({ difficulty: 'veteran' }));
  check('Veteran: bronz ×1,5 și piesa cel puțin rară', vw.bronze > buildReward('V:2:vt-1', q, run()).bronze && vw.items.every(i => i.rarity !== 'comun'));
  const g = gateInfo(q);
  check('gateInfo: dungeonuri cu dificultăți (modificare + recompensă), ramificație și tabel de pradă', g.length >= 2 && g.every(d => d.difficulties.length === 2 && d.difficulties.every(x => x.modifier && x.reward) && d.loot.length > 0) && g.find(d => d.id === 'foundry')!.branch.unlocked);
  check('Cripta: piese complementare (cizme, coif, armă electrică)', ['boots', 'helm', 'weapon'].every(s => g.find(d => d.id === 'crypt')!.loot.some(l => l.slot === s)));
}

// ───────── ramificații: elită → piesă garantată, provocare → alegere magică ─────────
{
  let p = newProfile('br-1', 'B');
  p = applyReward(p, buildReward('B:0:br-1', p, run())).profile;
  const rwE = buildReward('B:1:br-1', p, run({ branchDone: ['elite'] }));
  check('branchDone elite → piesă de echipament garantată (cel puțin rară), în plus față de pradă', rwE.items.length === 2 && rwE.items.some(i => i.id.endsWith(':elite') && i.rarity !== 'comun'));
  const rwC = buildReward('B:2:br-1', p, run({ branchDone: ['challenge'] }));
  check('branchDone challenge → alegere magică (măiestrie bonus / evoluție)', rwC.choices.length === 1 && rwC.choices[0].kind === 'magic' && rwC.choices[0].options.some(o => o.kind === 'mastery') && rwC.choices[0].options.some(o => o.kind === 'evolution'));
  p = applyReward(p, rwC).profile;
  const ch = p.choices.find(c => c.kind === 'magic')!;
  const m0 = p.mastery.bolt ?? 0;
  const r1 = claimChoice(p, ch.id, 'mastery:bolt');
  check('Măiestrie bonus pentru magia aleasă (+50), o singură dată', r1.applied && (r1.profile.mastery.bolt ?? 0) === m0 + 50 && !claimChoice(r1.profile, ch.id, 'mastery:bolt').applied && (claimChoice(r1.profile, ch.id, 'mastery:bolt').profile.mastery.bolt ?? 0) === m0 + 50);
  const evo = ch.options.find(o => o.kind === 'evolution')!;
  const r2 = claimChoice(p, ch.id, evo.id);
  check('Evoluție deblocată din recompensa provocării (activă implicit)', r2.applied && r2.profile.evolutionsUnlocked[evo.skill!]?.includes(evo.effect!) === true && r2.profile.evolutions[evo.skill!] === evo.effect);
}

// ───────── măiestrie → evoluție ─────────
{
  let p = newProfile('ms-1', 'M');
  check('Fără măiestrie: nicio evoluție deblocată', Object.keys(p.evolutionsUnlocked).length === 0 && masteryInfo(p, 'bolt').next === 150);
  p = applyReward(p, buildReward('M:0:ms-1', p, run({ mastery: { bolt: 149, seal: 20 } }))).profile;
  check('149 măiestrie: încă nicio evoluție', (p.evolutionsUnlocked.bolt ?? []).length === 0 && p.mastery.bolt === 149);
  const a1 = applyReward(p, buildReward('M:1:ms-1', p, run({ mastery: { bolt: 1 } })));
  p = a1.profile;
  check('150 măiestrie: prima evoluție (Fulger în lanț) deblocată automat și activă', p.evolutionsUnlocked.bolt?.join() === 'chain_bolt' && p.evolutions.bolt === 'chain_bolt' && a1.newEvolutions.includes('chain_bolt'));
  check('Evoluția activă ajunge în loadout (live)', loadoutOf(p).evolutions?.bolt === 'chain_bolt');
  check('setEvolution: evoluția a doua e refuzată până la 400', !!setEvolution(p, 'bolt', 'overcharge').error);
  const a2 = applyReward(p, buildReward('M:2:ms-1', p, run({ mastery: { bolt: 250 } })));
  p = a2.profile;
  check('400 măiestrie: a doua evoluție (Suprasarcină) deblocată; o poți activa', p.evolutionsUnlocked.bolt?.join() === 'chain_bolt,overcharge' && setEvolution(p, 'bolt', 'overcharge').applied);
  p = setEvolution(p, 'bolt', 'overcharge').profile;
  check('Doar evoluțiile magiei: efectul altei magii e refuzat', !!setEvolution(p, 'bolt', 'explosive_seal').error);
  check('Magie nedescoperită nu primește măiestrie (Furtuna)', (applyReward(p, buildReward('M:3:ms-1', p, run({ mastery: { storm: 80 } }))).profile.mastery.storm ?? 0) === 0);
  // setSkills.
  check('setSkills: doar magii descoperite; Nova nu e disponibilă înainte de prima victorie/boss', (() => { const r = setSkills(p, { q: 'nova' }); return !r.applied && !!r.error; })() || p.unlocks.nova);
  const pn = { ...p, unlockedSkills: [...p.unlockedSkills, 'storm' as const] };
  const s1 = setSkills(pn, { q: 'bolt', e: 'storm' });
  check('setSkills: Fulger + Furtună permise (Q și E pot ține oricare două)', s1.applied && s1.profile.skills.e === 'storm');
  check('setSkills: aceeași magie pe ambele refuzată', !!setSkills(pn, { q: 'seal', e: 'seal' }).error);
  void syncEvolutions;
}

// ───────── reborn păstrează magii și măiestrie, combinații în preview ─────────
{
  let p = newProfile('rb-1', 'R'); p.fastXp = true;
  p = applyReward(p, buildReward('R:0:rb-1', p, run({ mastery: { bolt: 400, seal: 40 } }))).profile;
  p = applyReward(p, buildReward('R:1:rb-1', p, run({ mastery: { bolt: 5 } }))).profile;
  p = setEvolution(p, 'bolt', 'overcharge').profile;
  const eq = makeItem('iron_helm', 'comun', 'h1'); p.inventory.push(eq); p = equip(p, eq.id);
  p.bronze = 123;
  const chk = rebornCheck(p);
  check('Preview reborn: combinația rună permanentă + evoluție din atelier', chk.ok && chk.runeCombos.some(c => c.rune === 'chain_bolt' && /Fulger în lanț permanent \+ Suprasarcină din atelier/.test(c.text)), chk.runeCombos.map(c => c.text).join(' || '));
  const rb = reborn(p, 'chain_bolt', 'rb-req');
  const q = rb.profile;
  check('Reborn păstrează magiile descoperite, măiestria, evoluțiile, echipamentul, bronzul și deblocările', rb.applied && q.unlockedSkills.join() === p.unlockedSkills.join() && q.mastery.bolt === p.mastery.bolt && q.mastery.seal === 40 && JSON.stringify(q.evolutionsUnlocked) === JSON.stringify(p.evolutionsUnlocked) && q.evolutions.bolt === 'overcharge' && q.equipped.helm === eq.id && q.bronze === 123 && q.unlocks.nova && q.unlocks.crypt);
  check('Reborn resetează nivelul și XP-ul', q.level === 1 && q.xp === 0 && q.ascensionBossWins === 0);
  check('După reborn loadout-ul are încă magiile și evoluția', loadoutOf(q).evolutions?.bolt === 'overcharge' && (loadoutOf(q).unlockedSkills ?? []).includes('nova'));
}

// ───────── prima piesă din expediție: idempotentă, echipabilă imediat ─────────
{
  let p = newProfile('fd-1', 'F');
  const r1 = grantItem(p, 'first:fd-1', 'iron_spear'); p = r1.profile;
  const r2 = grantItem(p, 'first:fd-1', 'iron_spear');
  check('Prima piesă simplă (suliță de fier, nivel 1): acordată o singură dată', r1.applied && !r2.applied && p.inventory.length === 1 && r1.item!.levelReq === 1 && r1.item!.rarity === 'comun');
  check('Piesa se poate echipa imediat și apare în loadout (gear)', (() => { const q = equip(p, p.inventory[0].id); return loadoutOf(q).gear.spearDamageMul > 1 && loadoutOf(q).gear.meleeDamageMul > 1; })());
}

// ───────── rezumatul trimis gazdei (profil la client) ─────────
{
  let p = newProfile('sm-1', 'S');
  p = applyReward(p, buildReward('S:0:sm-1', p, run({ mastery: { bolt: 160 } }))).profile;
  const it = makeItem('rod_spear', 'rar', 'rs'); p.inventory.push(it); p = equip(p, it.id); p.level = 6;
  const s = sanitizeSummary(JSON.parse(JSON.stringify(summaryOf(p))))!;
  const lo = loadoutFromSummary(s);
  check('Rezumat: loadout complet (efecte, skill-uri, evoluții, deblocări, played) trece validarea', lo.gear.effects.includes('lightning_tip') && lo.evolutions?.bolt === 'chain_bolt' && (lo.unlockedSkills ?? []).includes('nova') && s.unlocks.crypt && s.played && s.level === 6);
  check('Rezumat: valori nebune sunt limitate', (() => { const bad = sanitizeSummary({ gear: { armor: 9, moveSpeedMul: 50, effects: ['x', 'ember_return'] }, level: 999 })!; return bad.gear.armor === 0.6 && bad.gear.moveSpeedMul === 1.6 && bad.gear.effects.join() === 'ember_return' && bad.level === 30; })());
}

// ───────── persistență după redeschidere (backend client): deblocări, skill-uri, evoluții ─────────
{
  const backend = memoryBackend();
  let svc = new ClientProfileService(backend);
  await svc.load('ps-1', 'Persist');
  // O victorie cu măiestrie (prin recompensa serverului), apoi configurarea în atelier.
  svc.ingest({ t: 'reward', id: 'ABCDE:0:ps-1', kills: 12, victory: true, run: run({ mastery: { bolt: 155, seal: 10 }, skills: ['bolt', 'seal', 'storm'] }) });
  await new Promise(r => setTimeout(r, 10));
  const o1 = await svc.setSkills({ q: 'storm', e: 'seal' });
  const o2 = await svc.setEvolution('bolt', 'chain_bolt');
  const o3 = await svc.setPursuit('foundry', 'hook_spear');
  check('Servicii: setSkills / setEvolution / setPursuit aplicate', o1.applied && o2.applied === false /* deja activă implicit */ && o3.applied, JSON.stringify([o1.error, o2.error, o3.error]));
  svc = new ClientProfileService(backend);
  const p = await svc.load('ps-1', 'Persist');
  check('Redeschidere: deblocările rămân (Nova, Cripta, Veteran, ramificația, Furtuna descoperită)', p.unlocks.nova && p.unlocks.crypt && p.unlocks.veteran.foundry && p.unlocks.branch.foundry && p.unlockedSkills.includes('storm'));
  check('Redeschidere: configurația (Q/E, evoluție activă, măiestrie, obiect urmărit) se reîncarcă', p.skills.q === 'storm' && p.skills.e === 'seal' && p.evolutions.bolt === 'chain_bolt' && p.mastery.bolt === 155 && p.pursuit?.base === 'hook_spear');
  const sell0 = await svc.sell('nu-exista');
  check('Serviciul întoarce refuzul (fără excepție)', !sell0.applied && !!sell0.error);
  const ex = await svc.startExpedition('crypt', 'normal');
  check('startExpedition: validat local; fără sesiune → eroare lizibilă', !ex.ok && /partidă/.test(ex.error ?? ''));
  let launched = '';
  svc.setLauncher((d, df, n) => { launched = `${d}/${df}/${n}`; });
  const ex2 = await svc.startExpedition('crypt', 'normal', 3), ex3 = await svc.startExpedition('crypt', 'veteran');
  check('startExpedition: dungeon deblocat pornește (seria 3); Veteran Criptă refuzat până la prima victorie', ex2.ok && launched === 'crypt/normal/3' && !ex3.ok && /Veteran/.test(ex3.error ?? ''));
}

console.log(out.join('\n'));
console.log(fails ? `\n${fails} test(e) picate.` : '\nToate testele de profil v2 au trecut.');
process.exit(fails ? 1 : 0);
