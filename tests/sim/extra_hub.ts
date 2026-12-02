// Teste Atlas: piața refugiului (locație jucabilă).
import { World, emptyInput } from '../../src/sim/world';
import { HUB } from '../../src/sim/hub';

export default async function (t: any) {
  const { check, DT } = t;
  const inp = (o: any = {}) => ({ ...emptyInput(), ...o });
  const w = new World(21, { players: [{ id: 'A', name: 'Flavius' }] });
  w.enterHub();
  w.drainEvents();
  const A = w.player('A')!;
  check('Piață: faza hub, fără inamici ostili, 3 ținte în curte', w.phase === 'hub' && w.enemies.length === 3 && w.enemies.every(e => e.ai.target === 1));
  // Mers până la fierărie cu aceleași comenzi.
  const smith = HUB.npcs.find(n => n.id === 'smith')!;
  for (let i = 0; i < 300; i++) {
    const dx = smith.pos.x - A.hero.pos.x, dy = smith.pos.y - A.hero.pos.y, d = Math.hypot(dx, dy);
    if (d < 60) break;
    w.step(DT, { A: inp({ move: { x: dx / d, y: dy / d }, aim: smith.pos }) });
  }
  w.drainEvents();
  w.step(DT, { A: inp({ skill2Pressed: true, aim: smith.pos }) });
  const ev = w.drainEvents();
  check('Piață: E lângă fierar deschide fierăria (fără să lanseze magia)', ev.some(e => e.type === 'interact' && e.npc === 'smith' && e.pid === 'A') && !ev.some(e => e.type === 'sealPlace'));
  check('Piață: clic pe un NPC departe e refuzat de server', !w.interact('A', 'gate'));
  // În curte, E lansează magia (Sigiliul pe E implicit) și ținta nu moare.
  A.hero.pos = { x: 400, y: -300 };
  const tg = w.enemies[0];
  w.step(DT, { A: inp({ skill2Pressed: true, aim: tg.pos }) });
  for (let i = 0; i < 60; i++) w.step(DT, { A: inp({ aim: tg.pos }) });
  const ev2 = w.drainEvents();
  check('Curte: E lansează magia echipată pe ținte', ev2.some(e => e.type === 'sealPlace'));
  check('Curte: țintele nu mor', w.enemies.length === 3 && w.enemies.every(e => e.alive && e.hp === e.maxHp));
  // Efecte: aceeași rună din două surse se aplică o dată.
  A.runes = ['chain_bolt']; A.evolutions.bolt = 'chain_bolt';
  const act = w.activeEffects(A);
  check('Efecte: aceeași rună din două surse apare o singură dată, cu ambele surse', act.filter(x => x.id === 'chain_bolt').length === 1 && act[0].sources.length === 2);
}
