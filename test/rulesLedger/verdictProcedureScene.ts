import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import { startOpening, type DeckVersion, type ExecutableNode } from '../../src/core';
import { commitBareProcedure, commitMoveDraft, startRouteSession, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { clause, definition, drive, select, withEffects } from '../moves/draftScene';
import { monster, scene, spellTrap } from '../moves/scene';

export function prepareVerdictProcedures(seed: RouteSession = scene()) {
  const route = { ...seed, deck: { ...seed.deck, context: { format: 'OCG' as const } } };
  const ordinary = (kind: 'normal' | 'monsterSet') => valueOf(commitBareProcedure(route, {
    kind, card: route.opening.hand[0].card.instanceId, destination: monster(0), materials: [],
  })).nodes[0].executable;
  const normal = ordinary('normal');
  const monsterSet = ordinary('monsterSet');
  const trapSet = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet',
    card: route.opening.hand[3].card.instanceId, destination: spellTrap(0),
  })).nodes[0].executable;
  return { route, normal, monsterSet, trapSet };
}

export function getUnauthorizedProcedures() {
  const cards: CardData[] = [
    { konamiId: 6960, name: 'ジェネティック・ワーウルフ', kinds: ['monster'],
      monsterTypes: ['normal'], level: 4 },
    { konamiId: 4080, name: '岩石の巨兵', kinds: ['monster'], monsterTypes: ['normal'], level: 3 },
    { konamiId: 4041, name: 'ブラック・マジシャン', kinds: ['monster'], monsterTypes: ['normal'], level: 7 },
    { konamiId: 5210, name: '強欲な瓶', kinds: ['trap'], property: 'normal' },
  ];
  const db = createCardDb({ version: 1, generatedAt: 'verdict-audit', cards,
    specialSummonList: { checkedAt: '2026-12-01', count: 0 } });
  const catalog = assembleCatalog(cards.map(card => card.konamiId), db, { cards: [], evidence: [] }).catalog;
  const deck: DeckVersion = { deckId: 'verdict-procedures', revision: '1', mainTotal: 7,
    context: { format: 'OCG' }, registration: 'full',
    entries: { main: [{ konamiId: 6960, copies: 1 }, { konamiId: 4080, copies: 3 },
      { konamiId: 4041, copies: 2 }, { konamiId: 5210, copies: 1 }], extra: [], side: [] },
  };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'verdict',
    hand: [6960, 4080, 4041, 5210, 4041].map(konamiId =>
      ({ card: { kind: 'card', konamiId }, use: 'available' })) }));
  const seed = valueOf(startRouteSession(deck, opening, catalog, db.getCard));
  const { route, normal, monsterSet, trapSet } = prepareVerdictProcedures(seed);
  const ordinary = normal.clauses[0].operations[0];
  const monster = monsterSet.clauses[0].operations[0];
  const trap = trapSet.clauses[0].operations[0];
  if (ordinary.kind !== 'summon' || monster.kind !== 'summon' || trap.kind !== 'move') {
    throw new Error('Expected a summon, a monster Set and a Trap Set');
  }
  function withOperations(node: ExecutableNode, ...operations: ExecutableNode['clauses'][number]['operations']) {
    return { ...node, clauses: [{ ...node.clauses[0], operations }] };
  }
  const extraDraw = withOperations(normal, ordinary, { kind: 'draw', player: 'self',
    results: [{ kind: 'specified', instanceId: route.opening.remaining.main[0].instanceId }] });
  const freeSpecial = withOperations(normal, { ...ordinary, method: 'special' });
  const wrongMonsterSet = withOperations(monsterSet, { ...monster, method: 'special' });
  const wrongTrapSet = withOperations(trapSet, { ...trap, cause: 'effect' });
  return { route, controls: { normal, monsterSet, trapSet },
    nodes: { extraDraw, freeSpecial, wrongMonsterSet, wrongTrapSet } };
}

export function prepareAuthoredNormal() {
  const { route } = getUnauthorizedProcedures();
  const source = route.opening.hand[0].card.instanceId;
  const effect = definition([clause('normal', { kind: 'summon', method: 'normal',
    selector: { side: 'actor', zones: ['hand'] } }, { phase: 'procedure' })],
  { konamiId: 6960, domain: 'procedure', timing: { opportunity: 'procedure', phases: ['main1'] } });
  const prepared = withEffects(route, effect);
  const draft = drive(prepared, { request: { kind: 'procedure', procedure: 'normal' }, answers: [] },
    question => question.kind === 'source' ? select(source) : select(question.candidates[0].id));
  const committed = commitMoveDraft(prepared, draft.draft);
  if (committed.kind !== 'complete') throw new Error('Expected a recorded authored Normal Summon');
  const record = committed.session.nodes[0];
  const outcome = record.executable.clauses[0];
  const summon = outcome.operations[0];
  if (summon.kind !== 'summon' || summon.to.zone !== 'monster') {
    throw new Error('Expected a Main Monster Zone summon');
  }
  const wrongPosition: ExecutableNode = { ...record.executable, clauses: [{ ...outcome,
    operations: [{ ...summon, to: { ...summon.to, position: 'defense' } }],
  }] };
  return { prepared, record, wrongPosition };
}
