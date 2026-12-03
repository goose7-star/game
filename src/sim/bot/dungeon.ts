// Auto-dungeon (Riven): planificatorul de obiective. Decide un punct-țintă și o țintă de luptă pe cadru,
// apoi pericolele semnalizate au prioritate (fuga din zonă, eschiva prin undă). Totul se transformă în InputState.
import { CFG } from '../config';
import { add, dirTo, dist, norm, rot, scale, sub } from '../math';
import type { Enemy, InputState, Vec } from '../types';
import type { Player, World } from '../world';
import { combatActions, hasSkill, pressSkill, skillReady } from './combat';
import type { BotMem } from './mem';
import { avoidStep, steer } from './nav';
import {
  RING, attackable, collectZones, enemyName, findSafe, isThreat, pickByPref, safeSpot, waveIncoming, zoneAt,
} from './perception';

const HR = CFG.hero.radius;

export interface Plan { move: Vec; aim: Vec; melee: boolean; spear: boolean; dash: boolean; /** Magia de pe Q / E. */ q: boolean; e: boolean; status: string }

/** Ținta în auto-dungeon: amenințările din apropiere după preferință, apoi obiectivele (supape, manechine), apoi orice. */
export function dungeonTarget(w: World, p: Player, mem: BotMem, near = 420): Enemy | null {
  const h = p.hero;
  const threats = w.enemies.filter(e => isThreat(e) && dist(e.pos, h.pos) <= near);
  // Clopotarul care leagă aliați: separă-l întâi (Cârligul îl trage afară; altfel lovit din flanc).
  const ringer = threats.find(e => e.variant === 'bellringer' && (e.ai.bound ?? 0) > 0);
  let t = ringer ?? pickByPref(threats, h.pos, p.botPrefs.target, mem.targetId);
  if (!t) {
    const obj = w.enemies.filter(e => attackable(e) && e.kind === 'dummy');
    t = pickByPref(obj, h.pos, 'nearest', mem.targetId);
  }
  if (!t) t = pickByPref(w.enemies.filter(isThreat), h.pos, 'nearest', mem.targetId);
  mem.targetId = t ? t.id : null;
  return t;
}

/** Punctul de luptă față de țintă (stilul suliței: cu sulița afară, treci de partea cealaltă a țintei). */
function fightSpot(p: Player, t: Enemy): Vec | null {
  const h = p.hero, s = p.spear;
  if (s.state === 'embedded' || s.state === 'flying') {
    const away = dist(s.pos, t.pos) > 1 ? dirTo(s.pos, t.pos) : dirTo(t.pos, h.pos);
    return add(t.pos, scale(away, t.radius + HR + (t.returnOnly ? 120 : 45)));
  }
  const d = dist(h.pos, t.pos);
  // Țintă scutită din față (Clopotar cu aliați legați): atac din flanc, față de e.facing.
  if (t.variant === 'bellringer' && (t.ai.bound ?? 0) > 0 && d < 260) {
    const n = { x: -t.facing.y, y: t.facing.x };
    const side = (h.pos.x - t.pos.x) * n.x + (h.pos.y - t.pos.y) * n.y >= 0 ? 1 : -1;
    return add(t.pos, scale(n, side * (t.radius + HR + 30)));
  }
  if (t.returnOnly) {
    if (d >= 150 && d <= 380) return null; // stai pe loc și aruncă
    return add(t.pos, scale(dirTo(t.pos, h.pos), 230));
  }
  return add(t.pos, scale(dirTo(t.pos, h.pos), t.radius + HR + 32));
}

export function planDungeon(w: World, p: Player, mem: BotMem, dt: number): Plan {
  const h = p.hero, D = w.dungeon;
  const plan: Plan = { move: { x: 0, y: 0 }, aim: add(h.pos, h.facing), melee: false, spear: false, dash: false, q: false, e: false, status: '' };
  if (mem.roomId !== D.roomId) { mem.roomId = D.roomId; mem.routeIdx = 0; mem.targetId = null; mem.escape = null; }

  const zs = collectZones(w, p);
  let goal: Vec | null = null, stopAt = 8, status = '', target: Enemy | null = null;
  let wantSpearBack = false;
  let forceBolt: Enemy | null = null;

  const mate = w.players.find(q => q !== p && q.connected && !q.hero.alive);
  const relic = w.pickups.find(k => k.kind === 'relic' && k.t > -1);
  const altar = D.altar;
  const nearThreat = () => pickByPref(w.enemies.filter(e => isThreat(e) && dist(e.pos, h.pos) < 300), h.pos, p.botPrefs.target, mem.targetId);

  if (mate) {
    goal = mate.hero.pos; stopAt = 30; status = 'Ridică colegul';
    target = nearThreat();
  } else if (relic) {
    goal = relic.pos; stopAt = 2; status = 'Ridică relicva';
    target = nearThreat();
  } else if (altar && !altar.chosen[p.id]) {
    goal = add(altar.pos, scale(dirTo(altar.pos, h.pos), 46 + HR + 18)); stopAt = 6; status = 'Spre altar';
  } else if (altar && !altar.hit[p.id]) {
    const tg = w.enemies.find(e => e.alive && e.ai.target);
    status = 'Lovește ținta';
    if (tg) {
      // Ținta altarului cere Fulger sau Sigiliu (vezi director): fără Fulger, sigiliul se pune de mai aproape.
      const reach = hasSkill(p, 'bolt') ? CFG.skills.bolt.range : CFG.skills.seal.range;
      if (dist(tg.pos, h.pos) > reach - 40) { goal = tg.pos; stopAt = reach - 80; }
      forceBolt = tg;
    }
  } else if (D.gateOpen && D.gatePos) {
    // Ramificație: ieșirea după preferință (implicit elita).
    const want = p.botPrefs.branch ?? 'elite';
    const ex = D.exits?.find(x => x.kind === want) ?? D.exits?.[0];
    const gp = ex ? ex.pos : D.gatePos, gr = ex ? ex.radius : D.gateZoneRadius;
    goal = gp; wantSpearBack = true;
    const inZone = dist(h.pos, gp) <= gr - 4;
    stopAt = inZone ? gr * 0.6 : 10;
    status = inZone && D.inGate < D.needed ? 'Așteaptă colegul' : 'Spre poartă';
    target = nearThreat();
  } else {
    target = dungeonTarget(w, p, mem);
    if (target) {
      goal = fightSpot(p, target);
      if (!goal) { goal = h.pos; stopAt = 1e9; }
      status = target.kind === 'boss' ? 'Luptă cu Turnătorul' : `Atacă: ${enemyName(target)}`;
    } else {
      const r = D.route;
      if (r.length) {
        const last = D.gatePos ? r.length - 2 : r.length - 1;
        while (mem.routeIdx < last && dist(h.pos, r[mem.routeIdx]) < 50) mem.routeIdx++;
        goal = r[Math.max(0, Math.min(mem.routeIdx, last))];
        stopAt = 20;
      }
      status = 'Caută ținte';
    }
  }

  // Globuri de viață când e rănit și drumul e scurt.
  if (!mate && h.hp < h.maxHp * 0.55 && !forceBolt) {
    const heal = w.pickups.find(k => k.kind === 'heal' && k.t > -1 && dist(k.pos, h.pos) < 260);
    if (heal) { goal = heal.pos; stopAt = 2; }
  }

  // Deplasarea spre obiectiv (ocolind obstacolele și fără a păși în zone active).
  let move: Vec = { x: 0, y: 0 };
  if (goal && dist(h.pos, goal) > stopAt) move = avoidStep(zs, h.pos, steer(w, h.pos, goal));

  // Pericole: fuga din zona semnalizată are prioritate.
  let escaping = false;
  const here = zoneAt(zs, h.pos, 2);
  if (here) {
    if (!mem.escape || !safeSpot(w, mem.escape, zs, 4)) mem.escape = findSafe(w, zs, h.pos, goal);
    if (mem.escape) {
      escaping = true;
      const de = dist(h.pos, mem.escape);
      move = norm(sub(mem.escape, h.pos));
      status = here.label;
      // Eschiva de urgență: mersul nu mai ajunge la timp, iar invulnerabilitatea acoperă impactul.
      const walkT = de / (CFG.hero.speed * h.speedMul) + 0.06;
      if (here.label !== RING && h.dashCd <= 0 && h.dashT <= 0 && walkT > here.tti && here.tti < 0.22 && (here.tti > 0.02 || de <= 150)) {
        // Eschiva trebuie să aterizeze într-un loc sigur (altfel duce eroul în zona vecină).
        const dd = dashDir(w, zs, h.pos, move);
        if (dd) { plan.dash = true; move = dd; }
      }
    }
  } else mem.escape = null;

  // Unda clopotului: eschivează prin ea (spre centru, unde banda e deja trecută).
  const wave = waveIncoming(w, p, dt);
  if (wave) {
    status = 'Evită unda';
    if (h.dashCd <= 0 && h.dashT <= 0) {
      plan.dash = true;
      // Spre centru (prin bandă); dacă un stâlp/clopotul blochează, cea mai „interioară” direcție liberă.
      const inDir = dirTo(h.pos, wave.center);
      let best = inDir, bs = -Infinity;
      // (Fără direcții tangențiale: lângă clopot, alunecarea pe margine l-ar duce odată cu banda; apăsat în clopot rămâne pe loc.)
      for (const a of [0, 0.35, -0.35, 0.7, -0.7]) {
        const dd = rot(inDir, a);
        if (!safeSpot(w, add(h.pos, scale(dd, 70)), [], 0)) continue;
        const sc = Math.cos(a);
        if (sc > bs) { bs = sc; best = dd; }
      }
      move = best;
    }
  }

  // Lupta.
  const act = combatActions(w, p, mem, forceBolt ? null : target, { noMelee: escaping || plan.dash, wantSpearBack });
  if (forceBolt) {
    act.aim = forceBolt.pos;
    act.q = act.e = false;
    if (skillReady(p, 'bolt') && dist(forceBolt.pos, h.pos) <= CFG.skills.bolt.range) pressSkill(p, act, 'bolt');
    else if (!hasSkill(p, 'bolt') && skillReady(p, 'seal') && dist(forceBolt.pos, h.pos) <= CFG.skills.seal.range) pressSkill(p, act, 'seal');
    else if (!hasSkill(p, 'bolt') && !hasSkill(p, 'seal') && skillReady(p, 'storm')) pressSkill(p, act, 'storm');
  }
  plan.move = move;
  plan.aim = act.aim ?? (target ? target.pos : len2(move) > 0 ? add(h.pos, scale(move, 100)) : add(h.pos, scale(h.facing, 100)));
  plan.melee = act.melee; plan.spear = act.spear; plan.q = act.q; plan.e = act.e;
  plan.status = status;
  return plan;
}

const len2 = (v: Vec) => v.x * v.x + v.y * v.y;

/** Direcția de eschivă cu aterizare sigură, cât mai aproape de `pref` (sau null). */
function dashDir(w: World, zs: ReturnType<typeof collectZones>, from: Vec, pref: Vec): Vec | null {
  const L = CFG.hero.dashSpeed * CFG.hero.dashTime + CFG.hero.speed * 0.05;
  let best: Vec | null = null, bs = -Infinity;
  for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 12;
    const d = { x: Math.cos(a), y: Math.sin(a) };
    let ok = true;
    for (const f of [0.55, 1]) if (!safeSpot(w, add(from, scale(d, L * f)), zs, 4)) { ok = false; break; }
    if (!ok) continue;
    const sc = d.x * pref.x + d.y * pref.y;
    if (sc > bs) { bs = sc; best = d; }
  }
  return best;
}

export function planToInput(plan: Plan): InputState {
  return {
    move: plan.move, aim: plan.aim, meleePressed: plan.melee, spearPressed: plan.spear, dashPressed: plan.dash,
    skill1Pressed: plan.q, skill2Pressed: plan.e,
  };
}
