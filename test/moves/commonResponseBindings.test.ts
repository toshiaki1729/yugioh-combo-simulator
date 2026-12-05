import { expect, it } from 'vitest';
import { applyNode, queryResponseEligibility, type GameState,
  type IdentityLayout, type LocatedCard } from '../../src/core';
import { getLayouts, projectCards } from '../../src/core/state/identityLayouts';
import { projectCandidates } from '../../src/core/state/layoutBounds';
import { activation } from '../core/helpers/historyNodes';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, hand, reference, select, selectorChoice, withEffects } from './draftScene';
import { scene } from './scene';

const opponentHand = { zone: 'hand', player: 'opponent' } as const;
const after = { kind: 'afterProcedure', id: 'window:binding-test' } as const;

it('uses the same target and fixed opponent discard even when the first target differs', () => {
  const cost = clause('pay', { kind: 'move', cause: 'cost', reason: 'discard', to: 'graveyard',
    selector: { ...hand, konamiIds: [90007] } });
  const options = { side: 'other', zones: ['hand'], konamiIds: [90006, 90008, 90004] } as const;
  const target = clause('pick', { kind: 'choose' }, { choices: [
    { ...selectorChoice('chosen', options), kind: 'targets' },
  ] });
  const effect = definition([cost, target], { timing: { phases: ['main1'], opportunity: 'response' } });
  const route = withEffects(scene([90006, 90008, 90004, 90003, 90002], [90002, 90003]), effect);
  const values = [
    ['instance:source-first', 90001], ['instance:source-second', 90001], ['instance:payment', 90007],
  ] as const;
  const extras = values.map(([instanceId, konamiId]) => ({ instanceId,
    identity: { kind: 'known' as const, konamiId }, owner: 'opponent' as const, location: opponentHand,
    knownTo: ['opponent'] as const }));
  const seed = { ...route.state, cards: [...route.state.cards, ...extras], window: after };
  const sourceIndex = route.state.cards.length;
  const [first, second, common] = seed.cards;
  const source = { instanceId: 'instance:drawn-source', location: opponentHand } as const;
  const base = getLayouts(seed, 'actual')[0];
  const bindings = base.bindings.map((row, slot) => slot === sourceIndex ? [source.instanceId] : row);
  const identitySources = seed.cards.map(({ instanceId, identity, owner }) =>
    ({ instanceId, identity, owner: owner! }));
  function history(which: 'first' | 'second', hasCommon: boolean): IdentityLayout {
    const domains = base.domains.map(row => [...row]);
    const hidden = which === 'first' ? 1 : 0;
    [domains[hidden], domains[5]] = [domains[5], domains[hidden]];
    if (!hasCommon) [domains[2], domains[6]] = [domains[6], domains[2]];
    if (which === 'second') {
      [domains[sourceIndex], domains[sourceIndex + 1]] =
        [domains[sourceIndex + 1], domains[sourceIndex]];
    }
    return { ...base, domains, bindings };
  }
  function board(actual: IdentityLayout, seen: IdentityLayout[]): GameState {
    const state = { ...seed, identitySources, layouts: { actual: [actual], self: [actual],
      opponent: seen }, players: { ...seed.players },
    cards: seed.cards.map((card, slot) => slot === sourceIndex ? { ...card, ...source }
      : slot === sourceIndex + 1 ? { ...card, instanceId: 'instance:source-spare' as const } : card) };
    projectCards(state, { actual: actual.domains, self: actual.domains,
      opponent: projectCandidates(seen) });
    return state;
  }
  function activate(state: GameState, chosen: LocatedCard) {
    const step = activation(state, 'common-choice', source, 'opponent');
    const pin = reference(effect);
    return { ...step, lifecycle: { ...step.lifecycle, link: { ...step.lifecycle.link, effect: pin } },
      versions: { ...step.versions, definitions: [pin] },
      clauses: [{ clauseKey: cost.key, phase: 'activation', status: 'applied', choices: [],
        operations: [{ kind: 'move', cause: 'cost', reason: 'discard',
          card: { instanceId: extras[2].instanceId, location: opponentHand },
          to: { zone: 'graveyard', player: 'opponent' } }] },
      { clauseKey: target.key, phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'chosen', cards: [chosen.instanceId] }] }] } as const;
  }
  const query = (state: GameState) => queryResponseEligibility(state, after, effect, route.catalog,
    { player: 'opponent', source });
  for (const hasCommon of [true, false]) {
    const histories = [history('first', hasCommon), history('second', hasCommon)];
    const targetsByHistory = histories.map(actual => [first, second, common].filter(choice => {
      const state = board(actual, [actual]);
      const result = applyNode(state, activate(state, choice), route.catalog);
      return result.ok && result.judgment?.status === '合法';
    }));
    expect(targetsByHistory.map(targets => targets[0]?.instanceId))
      .toEqual([first.instanceId, second.instanceId]);
    const shared = targetsByHistory[0].filter(target => targetsByHistory[1].includes(target));
    expect(shared.map(card => card.instanceId)).toEqual(hasCommon ? [common.instanceId] : []);
    for (const seen of [histories, [...histories].reverse()]) {
      const state = board(seen[0], seen);
      const snapshot = structuredClone(state);
      const selected = hasCommon ? common : first;
      const session = { ...route, state };
      const result = query(state);
      expect(result).toMatchObject(hasCommon ? { kind: 'can', facts: { clauses: [
        { operations: [{ card: { instanceId: extras[2].instanceId } }] },
        { choices: [{ cards: [common.instanceId] }] },
      ] } } : { kind: 'undecidable' });
      if (hasCommon) {
        const draft = inspectAction(session, { kind: 'activation', source: source.instanceId,
          actor: 'opponent' }, prompt => prompt.kind === 'targets' ? select(common.instanceId)
          : prompt.kind === 'operand' ? select(prompt.candidates.find(row =>
            row.card?.instanceId === extras[2].instanceId)!.id) : undefined);
        const { executable, historical } = confirm(session, draft.draft).nodes.at(-1)!;
        expect(historical.judgment.status).toBe('合法');
        expect(applyNode(state, executable, route.catalog, 'replay')).toMatchObject({
          ok: true, judgment: { status: '合法' },
        });
      }
      expect(applyNode(state, activate(state, selected), route.catalog)).toMatchObject(
        hasCommon ? { ok: true, judgment: { status: '合法' } } : { ok: false, status: '情報不足' });
      expect(state).toEqual(snapshot);
    }
  }
});
