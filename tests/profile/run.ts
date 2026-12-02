// Teste pentru regulile de progres (XP, loot, echipament, reborn, idempotență). Rulează: npm run test:profile
import {
  applyReward, buildReward, makeItem, equip, gearStats, loadoutOf, newProfile, reborn, rebornCheck, PROGRESSION, xpToNext,
} from '../../src/profile/progression';

let fails = 0; const out: string[] = [];
const check = (n: string, ok: boolean, d = '') => { out.push(`${ok ? 'TRECUT' : 'PICAT '}  ${n}${d ? '  — ' + d : ''}`); if (!ok) fails++; };

let p = newProfile('char-1', 'Flavius');
check('Profil nou: nivel 1, fără rebornuri', p.level === 1 && p.rebirths === 0 && p.inventory.length === 0);

// Recompensă idempotentă.
const r1 = buildReward('m1:e1:char-1', p, 10, true);
let a = applyReward(p, r1); p = a.profile;
check('Victoria dă XP și loot personal', a.applied && p.inventory.length >= 1 && p.totalBossWins === 1);
const inv = p.inventory.length, xp = p.xp, lvl = p.level;
a = applyReward(p, r1); p = a.profile;
check('Aceeași recompensă aplicată de două ori nu dublează nimic', !a.applied && p.inventory.length === inv && p.xp === xp && p.level === lvl && p.totalBossWins === 1);
check('Primul talisman e echipat automat și are efect', !!p.equipped.talisman && (gearStats(p).sealDurationMul > 1 || gearStats(p).boltCdMul < 1));

// A doua victorie oferă celălalt talisman pentru comparație.
a = applyReward(p, buildReward('m1:e2:char-1', p, 8, true)); p = a.profile;
const bases = new Set(p.inventory.map(i => i.base));
check('După a doua victorie ai ambele talismane (alegere cu efect)', bases.has('soot_talisman') && bases.has('spark_talisman'), [...bases].join(','));
const soot = p.inventory.find(i => i.base === 'soot_talisman')!, spark = p.inventory.find(i => i.base === 'spark_talisman')!;
p.level = Math.max(p.level, 3);
const gSoot = gearStats(equip(p, soot.id)), gSpark = gearStats(equip(p, spark.id));
check('Talismanul de funingine prelungește sigiliul', gSoot.sealDurationMul > 1 && gSoot.boltCdMul === 1);
check('Talismanul scânteii scurtează reîncărcarea fulgerului', gSpark.boltCdMul < 1 && gSpark.sealDurationMul === 1);

// Reborn: condiții.
let q = newProfile('char-2', 'Test');
check('Reborn refuzat sub nivel și fără victorie', !rebornCheck(q).ok && rebornCheck(q).reasons.length === 2);
q.fastXp = true;
let n = 0;
while (q.level < PROGRESSION.rebornLevel && n < 50) { q = applyReward(q, buildReward('fast:' + n++, q, 5, false)).profile; }
check('Mod de test cu XP accelerat atinge nivelul de reborn rapid', q.level >= PROGRESSION.rebornLevel, `${n} recompense`);
check('Fără victorie în ascensiune, rebornul tot e refuzat', !rebornCheck(q).ok);
q = applyReward(q, buildReward('fast:win1', q, 5, true)).profile;
const hot = makeItem('hot_ring', 'rar', 'test-hot-ring', 1); // cere nivelul 4
q = { ...q, inventory: [...q.inventory, hot] };
q = equip(q, hot.id);
const chk = rebornCheck(q);
check('Reborn permis: arată exact ce se întâmplă', chk.ok && chk.preview.length >= 5 && chk.runeChoices.length === 2, chk.preview[0]);
const keepInv = q.inventory.length;
let rb = reborn(q, 'chain_bolt', 'req-1');
check('Reborn 1: nivel 1, XP 0, +1 reborn, rună permanentă aleasă, echipament păstrat',
  rb.applied && rb.profile.level === 1 && rb.profile.xp === 0 && rb.profile.rebirths === 1 && rb.profile.permanentRunes.join() === 'chain_bolt' && rb.profile.inventory.length === keepInv && JSON.stringify(rb.profile.equipped) === JSON.stringify(q.equipped));
if (hot) {
  const before = JSON.stringify(gearStats(q)), after = gearStats(rb.profile);
  const only = equip(newProfile('y', 'y'), ''); // fără echipament
  check('Bonusul obiectului cu cerință de nivel se oprește după reborn și revine la nivelul cerut',
    before !== JSON.stringify(after) && JSON.stringify(gearStats({ ...rb.profile, level: hot.levelReq })) === before, `${hot.name} nivel ${hot.levelReq}`);
  void only;
}
const again = reborn(rb.profile, 'chain_bolt', 'req-1');
check('Dublu clic pe reborn (aceeași cerere) nu dă două rebornuri', !again.applied && again.profile.rebirths === 1);
q = rb.profile;
check('Reborn 2 cere din nou victoria contra bossului', !rebornCheck(q).ok);
n = 0;
while (q.level < PROGRESSION.rebornLevel && n < 50) { q = applyReward(q, buildReward('fast2:' + n++, q, 5, false)).profile; }
q = applyReward(q, buildReward('fast2:win', q, 5, true)).profile;
check('Reborn 2 oferă doar runa rămasă', rebornCheck(q).runeChoices.join() === 'explosive_seal');
rb = reborn(q, null, 'req-2');
check('Reborn 2: ambele rune permanente, 2 rebornuri', rb.applied && rb.profile.rebirths === 2 && rb.profile.permanentRunes.length === 2);
check('Loadout-ul trimis în partidă conține runele permanente', loadoutOf(rb.profile).permanentRunes.length === 2);
check('Treapta 3 nu există în prototip', !rebornCheck(rb.profile).ok);
check('Curba de XP crește cu nivelul', xpToNext(2) > xpToNext(1));

console.log(out.join('\n'));
console.log(fails ? `\n${fails} test(e) picate.` : '\nToate testele de progres au trecut.');
process.exit(fails ? 1 : 0);
