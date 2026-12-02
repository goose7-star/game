// Teste Atlas: doi jucători în aceeași simulare.
import { World } from '../../src/sim/world';
import { emptyInput } from '../../src/sim/world';

export default async function (t: any) {
  const { check, DT } = t;
  const inp = (o: any = {}) => ({ ...emptyInput(), ...o });
  {
    const w = new World(7, { players: [{ id: 'A', name: 'Flavius' }, { id: 'B', name: 'Prieten' }] });
    w.debugSkipTo('arena');
    w.enemies = [];
    const A = w.player('A')!, B = w.player('B')!;
    check('Duo: doi eroi distincți, poziții diferite', w.players.length === 2 && (A.hero.pos.x !== B.hero.pos.x || A.hero.pos.y !== B.hero.pos.y));
    const before = { ...B.hero.pos };
    for (let i = 0; i < 30; i++) w.step(DT, { A: inp({ aim: { x: 0, y: 0 } }), B: inp({ move: { x: 1, y: 0 }, aim: { x: 0, y: 0 } }) });
    check('Duo: fiecare erou primește propriul input', B.hero.pos.x > before.x + 50 && Math.abs(A.hero.pos.x - 290) < 2);
    // Ambii lovesc același inamic: viața scade cumulat și e aceeași stare pentru toți.
    const e = w.spawnEnemy('grunt', { x: 340, y: 210 });
    e.ai.cd = 99;
    A.hero.pos = { x: 300, y: 210 }; B.hero.pos = { x: 380, y: 210 };
    w.step(DT, { A: inp({ aim: e.pos, meleePressed: true }), B: inp({ aim: e.pos, meleePressed: true }) });
    const hits = w.drainEvents().filter(x => x.type === 'hit' && x.enemyId === e.id).map(x => x.pid);
    check('Duo: ambii jucători lovesc același inamic, atribuit corect', hits.includes('A') && hits.includes('B'), `pid=${hits}`);
    // Sulița lui B lovește la retur, independent de A.
    const w2 = new World(8, { players: [{ id: 'A', name: 'a' }, { id: 'B', name: 'b' }] });
    w2.debugSkipTo('arena');
    w2.enemies = [];
    const B2 = w2.player('B')!;
    B2.hero.pos = { x: 0, y: 300 };
    const d = w2.spawnEnemy('dummy', { x: 250, y: 300 });
    const aim = { x: 250, y: 60 };
    w2.step(DT, { B: inp({ aim, spearPressed: true }) });
    for (let i = 0; i < 50; i++) w2.step(DT, { B: inp({ aim }) });
    B2.hero.pos = { x: 250, y: 470 }; // repoziționare: ținta e acum între suliță și erou
    w2.step(DT, { B: inp({ aim, spearPressed: true }) });
    let srcs: string[] = [];
    for (let i = 0; i < 60; i++) { w2.step(DT, { B: inp({ aim }) }); for (const x of w2.drainEvents()) if (x.type === 'hit') srcs.push(x.source + ':' + x.pid); }
    check('Duo: sulița jucătorului B lovește ținta doar la retur', d.hp < d.maxHp && srcs.every(s => s === 'return:B') && srcs.length > 0, srcs.join(','));
    check('Duo: sulița lui A a rămas în mână', w2.player('A')!.spear.state === 'held');
  }
  {
    // Înfrângere doar când ambii eroi cad.
    const w = new World(9, { players: [{ id: 'A', name: 'a' }, { id: 'B', name: 'b' }] });
    w.player('A')!.hero.alive = false;
    w.step(DT, {});
    check('Duo: un erou căzut nu înseamnă înfrângere', w.phase !== 'defeat');
    w.player('B')!.hero.alive = false;
    w.step(DT, {});
    check('Duo: ambii căzuți → înfrângere', w.phase === 'defeat');
  }
}
