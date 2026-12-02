// Turnătorul (Nyx): mini-bossul. Două atacuri care alternează:
//  (a) lovitura frontală: slamWindup (telegraph rect) → bossSlam → slamRecover (ciocan înfipt, vulnerable)
//  (b) lovirea clopotului: toBell → bellWindup (telegraph ring) → bellToll + undă → stunned (vulnerable)
// Stări (e.state): spawn | approach | slamWindup | slamRecover | toBell | bellWindup | stunned
// Randarea citește e.state, e.telegraph, e.vulnerable și e.ai.phase2 (1 sub 50% HP).
import { CFG } from './config';
import { copy, dirTo, dist, dot, len, scale, sub, add } from './math';
import type { Enemy, Vec } from './types';
import { damageHero, type World } from './world';

export const BOSS = {
  speed: 92, bellSpeed: 150,
  spawnTime: 1.4,
  slamRange: 190, approachMax: 3.2,
  slamWindup: 0.9, slamTrack: 0.5, slamLength: 240, slamWidth: 150, slamDamage: 28, slamRecover: 1.4,
  bellWindup: 1.0, bellRingExtra: 34,
  waveSpeed: 330, waveThickness: 46, waveDamage: 24,
  stunTime: 2.2,
  phase2Hp: 0.5, addsMin: 2, addsMax: 3,
} as const;

export function initBoss(e: Enemy) {
  e.state = 'spawn';
  e.ai = { cycle: 0, phase2: 0, sawSlam: 0, sawBell: 0, dx: 1, dy: 0 };
}

function setSt(e: Enemy, s: string) { e.state = s; e.stateT = 0; }

function toward(e: Enemy, dir: Vec, speed: number, dt: number) {
  e.pos.x += dir.x * speed * dt;
  e.pos.y += dir.y * speed * dt;
  e.vel = scale(dir, speed);
}

function say(w: World, text: string, duration = 4.5) { w.emit({ type: 'message', text, duration }); }

export function updateBoss(w: World, e: Enemy, dt: number) {
  const h = w.hero;
  const A = e.ai;
  if (!A.phase2 && e.hp <= e.maxHp * BOSS.phase2Hp) {
    A.phase2 = 1;
    say(w, 'Turnătorul se înfurie! Clopotul cheamă ajutoare.', 4);
  }
  const toHero = dirTo(e.pos, h.pos);

  switch (e.state) {
    case 'spawn': {
      e.vulnerable = false;
      if (e.stateT >= BOSS.spawnTime) { A.cycle = 0; setSt(e, 'approach'); }
      break;
    }
    case 'approach': {
      e.vulnerable = false;
      e.facing = toHero;
      const d = dist(e.pos, h.pos);
      if (d > BOSS.slamRange * 0.8) toward(e, toHero, BOSS.speed, dt);
      const bellTurn = A.cycle % 3 === 2;
      if (bellTurn) { setSt(e, 'toBell'); break; }
      if (d <= BOSS.slamRange || e.stateT >= BOSS.approachMax) {
        setSt(e, 'slamWindup');
        A.dx = toHero.x; A.dy = toHero.y;
        e.telegraph = { kind: 'rect', origin: copy(e.pos), dir: toHero, length: BOSS.slamLength, width: BOSS.slamWidth, progress: 0 };
        w.emit({ type: 'telegraph', pos: copy(e.pos), kind: 'rect', enemyId: e.id });
        if (!A.sawSlam) {
          A.sawSlam = 1;
          say(w, 'Ciocanul cade în dreptunghi: ieși într-o parte sau eschivează (Spațiu). Apoi e deschis!');
        }
      }
      break;
    }
    case 'slamWindup': {
      const tg = e.telegraph;
      if (!tg || tg.kind !== 'rect') { setSt(e, 'approach'); break; }
      tg.progress = Math.min(1, e.stateT / BOSS.slamWindup);
      tg.origin = copy(e.pos);
      if (e.stateT < BOSS.slamTrack) { tg.dir = toHero; A.dx = toHero.x; A.dy = toHero.y; }
      e.facing = tg.dir;
      if (e.stateT >= BOSS.slamWindup) {
        const dir = { x: A.dx, y: A.dy };
        const rel = sub(h.pos, e.pos);
        const fwd = dot(rel, dir);
        const lat = Math.abs(rel.x * -dir.y + rel.y * dir.x);
        if (fwd > -h.radius * 0.5 && fwd < BOSS.slamLength + h.radius * 0.5 && lat < BOSS.slamWidth / 2 + h.radius * 0.5) {
          damageHero(w, BOSS.slamDamage, 'slam', e.pos);
        }
        w.emit({ type: 'bossSlam', pos: add(e.pos, scale(dir, BOSS.slamLength * 0.7)), dir: copy(dir) });
        e.telegraph = null;
        setSt(e, 'slamRecover');
        e.vulnerable = true;
        A.cycle++;
      }
      break;
    }
    case 'slamRecover': {
      e.vulnerable = true;
      if (e.stateT >= BOSS.slamRecover) { e.vulnerable = false; setSt(e, 'approach'); }
      break;
    }
    case 'toBell': {
      e.vulnerable = false;
      const stand = CFG.arena.bellRadius + e.radius + 10;
      const dBell = len(e.pos);
      e.facing = dirTo(e.pos, { x: 0, y: 0 });
      if (dBell > stand) toward(e, e.facing, BOSS.bellSpeed, dt);
      if (dBell <= stand + 6 || e.stateT > 4) {
        setSt(e, 'bellWindup');
        e.telegraph = { kind: 'ring', center: { x: 0, y: 0 }, radius: CFG.arena.bellRadius + BOSS.bellRingExtra, progress: 0 };
        w.emit({ type: 'telegraph', pos: { x: 0, y: 0 }, kind: 'ring', enemyId: e.id });
        if (!A.sawBell) {
          A.sawBell = 1;
          say(w, 'Clopotul bate: eschivează PRIN undă (Spațiu) exact când te atinge. Apoi e amețit!');
        }
      }
      break;
    }
    case 'bellWindup': {
      const tg = e.telegraph;
      if (tg && tg.kind === 'ring') tg.progress = Math.min(1, e.stateT / BOSS.bellWindup);
      if (e.stateT >= BOSS.bellWindup) {
        w.emit({ type: 'bellToll', pos: { x: 0, y: 0 }, strong: true });
        w.hazards.push({
          kind: 'wave', center: { x: 0, y: 0 }, r: CFG.arena.bellRadius, thickness: BOSS.waveThickness,
          speed: BOSS.waveSpeed, maxR: CFG.arena.radius + 60, damage: BOSS.waveDamage, hitHero: false,
        });
        if (A.phase2) {
          const n = BOSS.addsMin + (w.rng() < 0.5 ? 1 : 0);
          const alive = w.enemies.filter(o => o.alive && o.kind === 'grunt').length;
          for (let i = 0; i < Math.min(n, Math.max(0, 5 - alive)); i++) {
            const ang = Math.atan2(h.pos.y, h.pos.x) + Math.PI + (i - 1) * 0.5;
            const r = CFG.arena.radius - 40;
            w.spawnEnemy('grunt', { x: Math.cos(ang) * r, y: Math.sin(ang) * r });
          }
        }
        e.telegraph = null;
        setSt(e, 'stunned');
        e.vulnerable = true;
        A.cycle++;
      }
      break;
    }
    case 'stunned': {
      e.vulnerable = true;
      if (e.stateT >= BOSS.stunTime) { e.vulnerable = false; setSt(e, 'approach'); }
      break;
    }
    default: setSt(e, 'approach');
  }
}
