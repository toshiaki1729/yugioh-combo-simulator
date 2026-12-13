import { expect, it } from 'vitest';
import {
  applyOperations, decodeLanding, forkBranch, projectLanding, replayBranch, startOpening,
  type DeckVersion, type GameState, type Location,
} from '../../src/core';
import { advance, alternative, catalog, enterRoute, passWindow, readSaved, valueOf, writeArchive } from './helpers/branchRoute';
import { chainId, clause, step } from './helpers/historyNodes';
import { monster, summon } from './helpers/reducerBoards';

it('projects comparison zones, material hosts, consumed usages, restrictions and declarations without replay history', () => {
  const { route } = enterRoute();
  const field = { zone: 'extraMonster', slot: 0, controller: 'self', position: 'attack',
    face: 'up', occurrenceId: 'occurrence:host' } as const;
  const host = { instanceId: 'instance:host', occurrenceId: field.occurrenceId } as const;
  const locations: Location[] = [field, { zone: 'material', host }, { zone: 'material', host },
    { zone: 'spellTrap', player: 'self', slot: 0, controller: 'self', face: 'up',
      position: 'pendulum', occurrenceId: 'occurrence:scale' },
    { zone: 'banished', player: 'self', face: 'down' }, { zone: 'banished', player: 'opponent', face: 'up' },
    { zone: 'extra', player: 'self', face: 'up' }, { zone: 'graveyard', player: 'opponent' },
    { zone: 'extra', player: 'self', face: 'down' }, { zone: 'side', player: 'self' },
    { zone: 'deck', player: 'opponent' }];
  const state: GameState = { ...route.state, manualNodeIds: ['node:unrelated'],
    cards: locations.map((location, i) => ({ instanceId: i === 0 ? host.instanceId : `instance:${i}`,
      identity: { kind: 'known', konamiId: 90101 }, owner: 'self', knownTo: ['self'], location })),
    usages: [{ subject: { scope: 'player', player: 'self', policyKey: 'once' }, turn: 1,
      reservations: [{ linkId: 'link:pending' }], consumed: 1 },
    { subject: { scope: 'player', player: 'self', policyKey: 'pending' }, turn: 1,
      reservations: [{ linkId: 'link:pending' }], consumed: 0 }],
    restrictions: [{ id: 'lock', definition: { key: 'extra', forbidden: { zones: ['extra'], side: 'actor' },
      starts: 'application', duration: 'endOfTurn', action: 'summon' },
      player: 'self', source: { instanceId: host.instanceId, location: field }, startsAt: route.branch.tip }],
    declarations: [{ historyKey: 'different-names', player: 'self', turn: 1, konamiId: 90001 }],
  };
  const landing = projectLanding({ ...route, state }, route.branch, catalog);
  expect(landing.cards.map(card => card.location)).toStrictEqual(locations.slice(0, 8));
  expect(landing.cards[0].displayName).toBe(catalog.cards.find(card => card.konamiId === 90101)?.name);
  expect(landing).toMatchObject({ usages: [{ ...state.usages[0], reservations: [] }], restrictions: state.restrictions,
    declarations: state.declarations, manualNodeIds: [] });
  expect(valueOf(decodeLanding(JSON.parse(JSON.stringify(landing))))).toStrictEqual(landing);
});

it('describes single and combined attribute premises on the landing and preserves free text', () => {
  const { route } = enterRoute();
  const [node] = route.path;
  const premise = { kind: 'assumeAttributes', instanceId: route.state.cards[0].instanceId,
    evidenceIds: [], assumptions: [], attributes: { attribute: 'dark' } } as const;
  const path = [{ ...node, premises: [premise, { ...premise, attributes: { kinds: ['monster'] as const,
    level: 4, hasCompleteMonsterTypes: false } }, { ...premise, assumptions: ['記録者の説明'] }] }];
  expect(projectLanding({ ...route, path }, route.branch, catalog).unresolved).toEqual([
    'このカードの属性が闇であると仮定しています。',
    'このカードの種類がモンスターであると仮定しています。このカードのレベルが 4 であると仮定しています。'
      + 'このカードのモンスターの種類に未確認のものがあり得ると仮定しています。',
    '記録者の説明',
  ]);
});

it('preserves a known name and both possible original instances of an unknown draw', () => {
  const { route } = enterRoute();
  const passed = passWindow(route);
  const candidates = passed.state.cards.filter(card => card.location.zone === 'deck'
    && card.identity.kind === 'known' && card.identity.konamiId === 90003).map(card => card.instanceId);
  expect(candidates).toHaveLength(2);
  const drawn = advance(passed, step(passed.state, 'node:unknown-copy',
    { kind: 'resolve', chainId, linkId: 'link:draw' }, { clauses: [clause('draw', 'resolution', {
      kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: 'instance:result', candidates }],
    })] }));
  const landing = projectLanding(drawn, drawn.branch, catalog);
  expect(landing.cards.find(card => card.instanceId === 'instance:result')).toMatchObject({ identity: { kind: 'known', konamiId: 90003 },
    instanceId: 'instance:result', candidateInstances: candidates });
  expect(valueOf(decodeLanding(landing))).toStrictEqual(landing);
});

it('reads legacy tip notes and keeps them local when two branches still share the same tip', () => {
  const { route, archive, entries, window } = enterRoute();
  const landing = { ...projectLanding(route, archive.index.baseline, catalog),
    interruptionDetails: ['original'], unresolved: ['old note'], stopReason: 'original stop' };
  const nodes = entries.nodes.map(node => ({ ...node, historical: { ...node.historical, landing } }));
  const read = readSaved(writeArchive(route.branch, { ...entries, nodes }));
  const branch = valueOf(replayBranch(read, route.branch, catalog));
  expect(projectLanding(branch, read.index.baseline, catalog)).toStrictEqual(landing);
  const fork = valueOf(forkBranch(read, route.branch, alternative, window, catalog));
  const both = readSaved(writeArchive(route.branch, { ...entries, nodes }, [fork.branch]));
  const projected = projectLanding(valueOf(replayBranch(both, alternative, catalog)), both.index.baseline, catalog);
  expect(projected).toMatchObject({ interruptionDetails: [], unresolved: [] });
  expect(projected).not.toHaveProperty('stopReason');
});

it('projects a private transfer from each viewer and preserves both views through JSON', () => {
  const { route } = enterRoute();
  const source = route.state.cards.find(card => card.location.zone === 'deck')!;
  const to = { zone: 'hand', player: 'opponent' } as const;
  const state = valueOf(applyOperations(route.state, [{ kind: 'move', reason: 'addToHand', cause: 'effect',
    card: { instanceId: source.instanceId, location: source.location }, to }],
    { catalog, nodeId: 'node:transfer', evaluator: '6' }));
  const actual = state.cards.find(card => card.instanceId === source.instanceId)!;
  expect(actual.knownTo).toEqual(['opponent']);
  for (const viewer of ['self', 'opponent'] as const) {
    const projection = projectLanding({ ...route, state }, route.branch, catalog, viewer);
    const landing = valueOf(decodeLanding(JSON.parse(JSON.stringify(projection))));
    expect(landing.viewer).toBe(viewer);
    const transfer = landing.cards.find(card => card.location.zone === 'hand' && card.location.player === 'opponent')!;
    if (viewer === 'self') {
      expect(actual.possibleInstances!.self.length).toBeGreaterThan(1);
      expect(transfer.identity).toEqual({ kind: 'unresolved', candidates: actual.possibleInstances!.self });
      expect(transfer.instanceId).not.toBe(source.instanceId);
      expect(transfer.displayName).toBe('不明なカード');
    } else {
      expect(transfer.identity).toEqual(source.identity);
    }
  }
});

it('preserves the sole original instance and known attributes of an anonymous drawn card in JSON', () => {
  const { route } = enterRoute();
  const attributes = { kinds: ['trap'] } as const;
  const deck: DeckVersion = { deckId: 'anonymous', revision: '1', context: { format: 'MD' },
    registration: 'partial', mainTotal: 6, entries: { main: [
      { konamiId: 90001, copies: 3, certainty: 'exact' }, { konamiId: 90002, copies: 2, certainty: 'exact' },
      { attributes, copies: 1, certainty: 'exact' }], extra: [], side: [] } };
  const opened = valueOf(startOpening(deck, { method: 'sampled', id: 'anonymous', random: () => 0 }));
  const original = opened.opening.remaining.main[0].instanceId;
  const state = valueOf(applyOperations(opened.state, [{ kind: 'draw', player: 'self', results: [
    { kind: 'unknown', resultId: 'instance:anonymous-draw', candidates: [original] }] }], { catalog, nodeId: 'node:draw' }));
  const landing = projectLanding({ ...route, state }, route.branch, catalog);
  expect(valueOf(decodeLanding(JSON.parse(JSON.stringify(landing)))).cards.at(-1)).toMatchObject({
    instanceId: 'instance:anonymous-draw', identity: { kind: 'anonymous', attributes },
    displayName: '不明なカード', candidateInstances: [original] });
});

it('distinguishes an active instance negation by occurrence and duration after JSON decoding', () => {
  const { route } = enterRoute();
  const card = route.state.cards[0];
  const to = monster(card);
  const context = { catalog, nodeId: 'node:field' as const };
  const field = valueOf(applyOperations(route.state, [summon(card, to, 'normal')], context));
  const occurrence = { instanceId: card.instanceId, occurrenceId: to.occurrenceId };
  const negated = valueOf(applyOperations(field, [{ kind: 'negateInstance', occurrence,
    duration: 'endOfTurn', resetsWhenFaceDown: true }], context));
  const before = projectLanding({ ...route, state: field }, route.branch, catalog);
  const after = projectLanding({ ...route, state: negated }, route.branch, catalog);
  expect(before.negatedEffects).toEqual([]);
  expect(after.negatedEffects).toEqual([{ occurrence, duration: 'endOfTurn', resetsWhenFaceDown: true,
    turn: 1, startsAt: context.nodeId, source: route.state.chain!.links[0].link.source }]);
  expect({ ...after, negatedEffects: [] }).toStrictEqual(before);
  expect(valueOf(decodeLanding(JSON.parse(JSON.stringify(after))))).toStrictEqual(after);
});
