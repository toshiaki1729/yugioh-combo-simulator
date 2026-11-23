import { expect, it } from 'vitest';
import { applyNode, applyOperations, createInitialState, decodeRouteArchive } from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import { readPath } from './helpers/instanceReferences';
import { context, graveyard, move } from './helpers/reducerBoards';

it('replays the T01 Medius windows, Ash landing and Ogre destruction through applyNode', () => {
  const archive = decodeRouteArchive(JSON.parse(JSON.stringify(mediusArchive)));
  if (!archive.ok) throw new Error(archive.diagnostic.reason);
  const opening = createInitialState(archive.value.openings[0]);
  const template = context.catalog.cards.find(card => card.konamiId === 90001)!;
  const catalog = { evidence: [], cards: [21419, 21423].map(konamiId => ({ ...template, konamiId })) };
  for (const branch of archive.value.branches) {
    let state = opening;
    for (const { executable, historical } of readPath(archive.value, branch.tip)) {
      const previous = structuredClone(historical);
      const result = applyNode(state, executable, catalog, 'replay');
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
      state = result.value;
      expect(historical).toStrictEqual(previous);
      if (executable.lifecycle.kind === 'activate') {
        expect(result.judgment?.origin).toBe('recomputed');
        expect(historical.judgment.origin).toBe('recorded');
        expect(state.history?.at(-1)?.usageTransitions).toEqual(executable.usageTransitions);
      }
    }
    const source = state.cards.find(card => card.instanceId === 'instance:medius')!;
    if (branch.id === 'branch:ash') {
      expect(state.history?.at(-1)?.nodeId).toBe(branch.tip);
      expect(state.chain).toBeNull();
      expect(state.window?.kind).toBe('afterChain');
      expect(state.cards.filter(card => card.location.zone === 'monster')).toEqual([source]);
    } else {
      expect(state.history?.at(-1)?.nodeId).toBe(branch.tip);
      expect(state.window?.kind).toBe('afterChain');
      expect(state.chain).toBeNull();
      expect(state.restrictions).toHaveLength(1);
      const beast = state.restrictions[0].source;
      expect(beast.instanceId).toBe('instance:beast');
      const departed = applyOperations(state, [move(beast, graveyard, 'destroy', 'effect')], { ...context, catalog });
      expect(departed).toMatchObject({ ok: true, value: { restrictions: [] } });
      expect(source.location.zone).toBe(branch.id === 'branch:ogre' ? 'graveyard' : 'monster');
    }
  }
});

it('replays all eight T01 Zoodiac nodes including the granted link whose material paid the cost', () => {
  const archive = decodeRouteArchive(JSON.parse(JSON.stringify(zoodiacArchive)));
  if (!archive.ok) throw new Error(archive.diagnostic.reason);
  let state = createInitialState(archive.value.openings[0]);
  for (const { executable } of readPath(archive.value, archive.value.index.baseline.tip)) {
    const result = applyNode(state, executable, context.catalog, 'replay');
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
    state = result.value;
    if (executable.id === 'node:wildbow') {
      expect(result.judgment).toMatchObject({ status: '情報不足', finding: { code: 'definition-missing' } });
    }
    if (executable.id === 'node:granted') {
      expect(state.chain?.links[0].link.grantSource?.location.zone).toBe('material');
      expect(state.cards.find(card => card.instanceId === 'instance:rat-a')?.location.zone).toBe('graveyard');
    }
  }
  expect(state.history).toHaveLength(8);
  expect(state.chain).toBeNull();
  expect(state.window?.kind).toBe('afterChain');
  expect(state.cards.filter(card => card.location.zone === 'monster').map(card => card.instanceId))
    .toEqual(expect.arrayContaining(['instance:wildbow', 'instance:rat-b']));
});
