import { expect, it } from 'vitest';
import { applyNode, applyOperations, decodeGameState, queryResponseEligibility, type EffectDefinition } from '../../src/core';
import { activateEffect, activateSpellTrap, catalog, openMedius, pass, reference, startBoard } from './helpers/artmageScene';
import { valueOf } from './helpers/branchRoute';
import { clause, step } from './helpers/historyNodes';
import { context, graveyard, monster, move, summon } from './helpers/reducerBoards';

it.each(['self', 'opponent'] as const)('checks intrinsic and Set-only Trap activations on the %s turn', turnPlayer => {
  const field = openMedius(startBoard([21419, 21420, 21421, 21422, 21465]));
  const state = { ...field, turnPlayer };
  for (const cid of [21486, 13631]) {
    const source = { instanceId: 'instance:trap', identity: { kind: 'known', konamiId: cid },
      owner: 'opponent', location: { zone: 'hand', player: 'opponent' } } as const;
    const definition = catalog.cards.find(row => row.konamiId === cid)!.effects[0];
    const answer = queryResponseEligibility(state, state.window!, definition, catalog, { player: 'opponent' });
    const placement = { zone: 'spellTrap', slot: 0, position: 'spellTrap', player: 'opponent',
      controller: 'opponent', face: 'up', occurrenceId: 'occurrence:trap' } as const;
    const record = activateSpellTrap(state, source, definition, 'trap', placement, 'opponent',
      cid === 13631 ? state.cards[0] : undefined);
    const node = { ...record, premises: [{ kind: 'introduce' as const, cards: [source], evidenceIds: [], assumptions: [] }] };
    const result = applyNode(state, node, catalog);
    if (cid === 21486) {
      expect(answer).toMatchObject({ kind: 'cannot', code: 'trap-hand-method-excluded', missingFacts: [] });
      expect(result).toMatchObject({ ok: false, diagnostic: { code: 'trap-hand-method-excluded' } });
    } else {
      expect(answer.kind).toBe('can');
      expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
      if (!result.ok) throw Error(result.diagnostic.reason);
      expect(applyNode(state, result.executable, catalog, 'replay')).toMatchObject({ ok: true, value: result.value });
    }
  }
});

it.each(['missing', 'empty'])('retains a %s automatic resolution after chain close and a state round trip', coverage => {
  const active = openMedius(startBoard([21419, 21420, 21421, 21422, 21465]));
  const trap = reference(21486, 'recruit-and-protect');
  const answer = (state: typeof active) =>
    queryResponseEligibility(state, state.window!, trap, catalog, { player: 'opponent' });
  expect(answer(active).kind).toBe('cannot');
  const ready = pass(active);
  const link = ready.chain!.links[0].link;
  const partial = { ...catalog, cards: catalog.cards.map(card => {
    if (card.konamiId !== link.effect.konamiId) return card;
    const previousEffects = (card.previousEffects ?? []).flatMap(effect => {
      if (effect.revision !== link.effect.revision || effect.effectKey !== link.effect.effectKey) return [effect];
      return coverage === 'empty' ? [{ ...effect, clauses: [], usage: [] }] : [];
    });
    return { ...card, previousEffects };
  }) };
  const end = step(ready, 'node:unverified', { kind: 'resolve', linkId: link.id, chainId: link.chainId });
  const result = applyNode(ready, { ...end, versions: { ...end.versions, definitions: [link.effect] } }, partial, 'replay');
  expect(result).toMatchObject({ ok: true, value: { manualNodeIds: [], unverifiedResolution: end.id } });
  const resolved = valueOf(result);
  const close = step(resolved, 'node:close', { kind: 'closeChain', chainId: link.chainId,
    opens: { kind: 'afterChain', chainId: link.chainId, id: 'window:close' } });
  const board = valueOf(applyNode(resolved, { ...close, versions: { ...close.versions, definitions: [] } }, catalog));
  expect(answer(valueOf(decodeGameState(JSON.parse(JSON.stringify(board)))))).toMatchObject({
    kind: 'undecidable', code: 'trap-hand-method-unknown',
  });
});

it('activates Mesena ② from its graveyard instance and pays the banish cost', () => {
  const start = startBoard([21419, 21486, 21422, 21420, 21421]);
  const field = valueOf(applyOperations(start, [move(start.cards[1], graveyard, 'send', 'effect'),
    summon(start.cards[2], monster(start.cards[2], 1), 'special'),
    summon(start.cards[4], { ...monster(start.cards[4], 0), player: 'opponent',
      controller: 'opponent' }, 'special')], { ...context, catalog }));
  const state = openMedius(field);
  const source = state.cards[1], target = state.cards[2];
  expect(source.location).toEqual(graveyard);
  const record = activateEffect(state, source, reference(21486, 'return-and-destroy'), 'grave-trap', [
    clause('banish', 'activation', move(source, { zone: 'banished', player: 'self', face: 'up' }, 'banish', 'cost')),
    { ...clause('target', 'activation'), choices: [{ kind: 'targets', choiceKey: 'monster', cards: [target.instanceId] }] },
  ]);
  const result = applyNode(state, record, catalog);
  expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(result).cards[1].location.zone).toBe('banished');
});

it('considers an unsupported continuous effect only while its banished source is face up', () => {
  const start = startBoard([21419, 21420, 21421, 21422, 21465]);
  const board = openMedius(start);
  const source = board.cards[1];
  const provider: EffectDefinition = { ...catalog.cards.find(card => card.konamiId === 21420)!.effects[0],
    effectKey: 'permission', timing: { phases: ['main1'], opportunity: 'continuous' },
    conditions: [{ kind: 'present', minimum: 1, selector: { side: 'actor', zones: ['banished'], relation: 'effectSource' } }],
    clauses: [{ key: 'permit', phase: 'resolution', isMandatory: true, choices: [], capability: 'unsupported',
      sourceText: '未確認', evidenceId: 'evidence' }] };
  for (const face of ['down', 'up'] as const) {
    const state = valueOf(applyOperations(board, [move(source, { zone: 'banished', player: 'self', face },
      'banish', 'effect')], { ...context, catalog }));
    for (const effects of [[], [provider]]) {
      const cards = catalog.cards.map(card => card.konamiId === provider.konamiId ? { ...card, effects } : card);
      expect(queryResponseEligibility(state, state.window!, reference(21486, 'recruit-and-protect'),
        { ...catalog, cards }, { player: 'opponent' }).kind).toBe(face === 'up' && effects.length ? 'undecidable' : 'cannot');
    }
  }
});

it('keeps both Set-only and ambiguous placements undecidable when the source kind is missing', () => {
  const state = openMedius(startBoard([21419, 21420, 21421, 21422, 21465]));
  const base = catalog.cards.find(card => card.konamiId === 21486)!;
  const effect = base.effects[0];
  const ambiguous: EffectDefinition = { ...effect, clauses: [{ ...effect.clauses[0], capability: 'supported',
    choices: [], action: { kind: 'move', selector: { side: 'actor', zones: ['hand'] },
      reason: 'place', cause: 'rule', to: 'spellTrap' } }] };
  for (const definition of [effect, ambiguous]) {
    const cards = catalog.cards.map(card => card === base ? { ...card, attributes: {}, effects: [definition] } : card);
    expect(queryResponseEligibility(state, state.window!, definition, { ...catalog, cards }, { player: 'opponent' }))
      .toMatchObject({ kind: 'undecidable', code: 'trap-hand-method-unknown' });
  }
});

it('refuses Impermanence with no legal target even when an external hand method is possible', () => {
  const active = openMedius(startBoard([21419, 12950, 21421, 21422, 21465]));
  const card = active.cards[1];
  const field = { ...monster(card, 1), player: 'opponent', controller: 'opponent' } as const;
  const occupied = valueOf(applyOperations(active, [summon(card, field, 'special')], { ...context, catalog }));
  const possible = { ...occupied, manualNodeIds: ['node:prior' as const] };
  const answer = (state: typeof active) => queryResponseEligibility(state, state.window!,
    reference(13631, 'negate-monster'), catalog, { player: 'opponent' });
  expect(answer(occupied).kind).toBe('cannot');
  expect(answer(possible)).toMatchObject({ kind: 'undecidable', code: 'trap-hand-method-unknown' });
  const noTarget = valueOf(applyOperations(possible, [move(active.cards[0], graveyard, 'send', 'effect')], { ...context, catalog }));
  expect(answer(noTarget)).toMatchObject({ kind: 'cannot', code: 'activation-condition-unmet' });
});

it.each([['spellTrap'], ['hand', 'spellTrap']] as const)(
  'does not infer a hand effect from a self cost paid after an unbound placement (%s)', (...zones) => {
  const state = openMedius(startBoard([21419, 21420, 21421, 21422, 21465]));
  const ref = reference(21486, 'recruit-and-protect');
  const base = catalog.cards.find(card => card.konamiId === ref.konamiId)!.effects[0];
  const shared = { phase: 'activation', isMandatory: true, capability: 'supported', choices: [], evidenceId: 'evidence' } as const;
  const definition: EffectDefinition = { ...base, requiresSourceCleanup: false, usage: [], clauses: [
    { ...shared, key: 'place', action: { kind: 'move', selector: { side: 'actor', zones: ['hand'] },
      to: 'spellTrap', cause: 'rule', reason: 'place' } },
    { ...shared, key: 'pay', action: { kind: 'move', selector: { side: 'actor', zones, relation: 'effectSource' },
      to: 'graveyard', cause: 'cost', reason: 'send' } },
  ] };
  const cards = catalog.cards.map(card => card.konamiId === ref.konamiId ? { ...card, effects: [definition] } : card);
  const configured = { ...catalog, cards };
  expect.soft(queryResponseEligibility(state, state.window!, ref, configured, { player: 'opponent' }))
    .toMatchObject({ kind: 'undecidable', code: 'trap-hand-method-unknown' });
  const source = { instanceId: 'instance:trap', owner: 'opponent', identity: { kind: 'known', konamiId: ref.konamiId },
    location: { zone: 'hand', player: 'opponent' } } as const;
  const field = { zone: 'spellTrap', player: 'opponent', controller: 'opponent', slot: 0, position: 'spellTrap',
    face: 'up', occurrenceId: 'occurrence:trap' } as const;
  const record = activateEffect(state, source, ref, 'trap', [
    clause('place', 'activation', move(source, field, 'place', 'rule')),
    clause('pay', 'activation', move({ ...source, location: field }, { zone: 'graveyard', player: 'opponent' }, 'send', 'cost')),
  ], 'opponent');
  expect(applyNode(state, { ...record, usageTransitions: [],
    premises: [{ kind: 'introduce', cards: [source], evidenceIds: [], assumptions: [] }] }, configured))
    .toMatchObject({ ok: true, judgment: { status: '情報不足', finding: { code: 'trap-hand-method-unknown' } } });
});
