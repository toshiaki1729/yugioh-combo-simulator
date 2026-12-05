import { expect, it } from 'vitest';
import { applyNode, queryResponseEligibility, type RecordedOperation } from '../../src/core';
import { commitMoveDraft } from '../../src/moves';
import { activation, clause as outcome, step } from '../core/helpers/historyNodes';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, hand, reference, select, withEffects } from './draftScene';
import { scene } from './scene';
import { complete, fromSession, hand as handLocation, main, manual } from './selectionScene';

const drawId = 'instance:ambiguous-reservation';
const drawn = { instanceId: drawId, location: handLocation } as const;
const timing = { phases: ['main1'], opportunity: 'response' } as const;
const sourceEffect = definition([], { konamiId: 90006, timing });
const costEffect = definition([clause('discard', { kind: 'move', cause: 'cost', reason: 'discard',
  selector: { ...hand, konamiIds: [90006] }, to: 'graveyard' })], { timing });
const discard = { kind: 'move', cause: 'cost', reason: 'discard', card: drawn,
  to: { zone: 'graveyard', player: 'self' } } as const;
const material = { kind: 'move', cause: 'summonMaterial', reason: 'material', card: drawn,
  to: { zone: 'graveyard', player: 'self' } } as const;

it('refuses an indistinguishable reserved original as a source, a cost or a material [V83.advanceLifecycle.checkSources.checkReservedInstance.S97b90a6057cd179d] [V83.moveRules.checkReservedCost.checkReservedInstance.S70496d7752693329]', () => {
  for (const swap of [false, true]) {
    const route = withEffects(scene([90006, 90006, 90001, 90003, 90004], [90002], [Number(swap)]),
      sourceEffect, costEffect);
    const [one, two, source] = route.state.cards;
    const [held, free] = swap ? [two, one] : [one, two];
    const candidates = swap ? [free.instanceId, held.instanceId] : [held.instanceId, free.instanceId];
    const witness = { kind: 'manualProcedure', source: source.instanceId } as const;
    const preparation = manual(route, [
      ...[one, two].map(card => ({ kind: 'move' as const, cause: 'effect' as const,
        reason: 'return' as const, card, to: main })),
      { kind: 'shuffle', player: 'self', outcome: 'specified', order: {
        knownTop: [free.instanceId], knownBottom: [], unordered: [held.instanceId,
          route.opening.remaining.main[0].instanceId] } },
      { kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drawId, candidates }] },
    ]);
    const shuffled = complete(fromSession(route), { ...preparation, request: witness });
    const { session } = shuffled;
    expect(session.state.cards.find(card => card.instanceId === drawId)?.possibleInstances)
      .toMatchObject({ actual: [free.instanceId], self: expect.arrayContaining(candidates) });
    function verifyActivation(current: typeof session, usesSource: boolean, isKnown: boolean) {
      const { state, catalog } = current;
      const before = structuredClone(state);
      const effect = usesSource ? sourceEffect : costEffect;
      const located = usesSource ? drawn : source;
      const id = 'reserved-copy';
      const node = activation(state, id, located);
      const pin = reference(effect);
      const executable = { ...node, versions: { ...node.versions, definitions: [pin] },
        lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } },
        clauses: usesSource ? [] : [outcome('discard', 'activation', discard)] };
      const answer = queryResponseEligibility(state, state.window!, pin, catalog,
        { player: 'self', source: located });
      expect(answer.kind).toBe(isKnown ? 'can' : 'undecidable');
      const draft = inspectAction(current, { kind: 'activation', source: located.instanceId },
        question => question.kind === 'operand' ? select(question.candidates.find(candidate =>
          candidate.card?.instanceId === drawId)!.id) : undefined);
      if (isKnown) {
        expect(applyNode(state, executable, catalog)).toMatchObject({
          ok: true, judgment: { status: '合法' },
        });
        expect(confirm(current, draft.draft).nodes.at(-1)?.historical.judgment.status).toBe('合法');
      } else {
        const code = usesSource ? 'reserved-hand-choice' : 'reserved-hand-cost';
        expect(applyNode(state, executable, catalog)).toMatchObject({
          ok: false, status: '条件を満たさない', diagnostic: { code },
        });
        expect(applyNode(state, { ...executable, versions: { ...executable.versions, evaluator: '6' } },
          catalog, 'replay')).toMatchObject({ ok: true, judgment: { status: '合法' } });
        expect(commitMoveDraft(current, draft.draft)).toMatchObject({
          kind: 'refusal', diagnostic: { code, status: '条件を満たさない' },
        });
      }
      expect(state).toEqual(before);
    }
    verifyActivation(session, true, false);
    verifyActivation(session, false, false);
    const reveal: RecordedOperation = { kind: 'reveal', card: drawn,
      observedInstanceId: free.instanceId, toPlayer: 'self' };
    const revealed = complete(shuffled, { ...manual(session, [reveal]), request: witness }).session;
    verifyActivation(revealed, true, true);
    verifyActivation(revealed, false, true);
    for (const [current, isKnown] of [[session, false], [revealed, true]] as const) {
      const passing = step(current.state, 'node:before-material', {
        kind: 'pass', window: current.state.window!,
      }, { actor: 'opponent' });
      const state = valueOf(applyNode(current.state, passing, current.catalog));
      const before = structuredClone(state);
      const direct = step(state, 'node:reserved-material', { kind: 'procedure',
        opens: { kind: 'afterProcedure', id: 'window:material' } }, {
        clauses: [outcome('material', 'procedure', material)],
      });
      const draft = { ...manual(current, [material]), request: witness };
      const result = applyNode(state, { ...direct, versions: { ...direct.versions, definitions: [] } },
        current.catalog);
      expect(result).toMatchObject(isKnown ? { ok: true } : { ok: false, status: '条件を満たさない',
        diagnostic: { code: 'reserved-hand-choice' } });
      expect(commitMoveDraft(current, draft)).toMatchObject(isKnown ? { kind: 'complete' }
        : { kind: 'refusal', diagnostic: { code: 'reserved-hand-choice',
          status: '条件を満たさない' } });
      expect(state).toEqual(before);
    }
  }
  const route = withEffects(scene([90006, 90001, 90002, 90003, 90004], [90002], [0]), sourceEffect);
  const field = { ...route.state.cards[0], location: { zone: 'monster', slot: 0, player: 'self',
    controller: 'self', face: 'up', position: 'attack', occurrenceId: 'occurrence:reserved' } } as const;
  const state = { ...route.state, cards: [field, ...route.state.cards.slice(1)],
    window: { kind: 'afterProcedure', id: 'window:field-reservation' } } as const;
  const node = activation(state, 'reserved-field', field);
  const pin = reference(sourceEffect);
  expect(applyNode(state, { ...node, versions: { ...node.versions, definitions: [pin] },
    lifecycle: { ...node.lifecycle, link: { ...node.lifecycle.link, effect: pin } } }, route.catalog))
    .toMatchObject({ ok: false, status: '条件を満たさない',
      diagnostic: { code: 'reserved-hand-choice' } });
  const open = { ...state, window: null };
  const asMaterial = step(open, 'node:field-material', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:material' } }, {
    clauses: [outcome('material', 'procedure', { ...material, card: field })],
  });
  const recorded = { ...asMaterial, versions: { ...asMaterial.versions, definitions: [] } };
  expect(applyNode(open, recorded, route.catalog)).toMatchObject({
    ok: false, status: '条件を満たさない', diagnostic: { code: 'reserved-summon-material' },
  });
  expect(applyNode(open, { ...recorded, versions: { ...recorded.versions, evaluator: '6' } },
    route.catalog, 'replay')).toMatchObject({ ok: true });
});
