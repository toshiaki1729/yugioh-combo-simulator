import { expect, it } from 'vitest';
import {
  applyNode, applyRecordedDeckChoice, decodeExecutableNode, prepareRecordedOperands,
  queryDeckPresence, startOpening,
  type BranchPremise, type DeckVersion, type ExecutableNode,
} from '../../src/core';
import { commitMoveDraft, startRouteSession } from '../../src/moves';
import { catalog as evidenceCatalog, valueOf } from '../core/helpers/branchRoute';
import { clause as outcome } from '../core/helpers/historyNodes';
import { clause, definition, question, select, withEffects } from '../moves/draftScene';
import { catalog, db } from '../moves/scene';
import { paperScene as scene } from './historyAuditScene';
import { directActivation, fieldMonster, prepareCard } from './activationAuditScene';

function partialOpening() {
  const base = scene(undefined, []);
  const exact = { certainty: 'exact' } as const;
  const deck: DeckVersion = { ...base.deck, registration: 'partial', mainTotal: 7,
    entries: { main: base.deck.entries.main.map(entry => ({ ...entry, ...exact })),
      extra: base.deck.entries.extra.map(entry => ({ ...entry, ...exact })), side: [] },
  };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'audit-partial',
    hand: base.opening.hand.map(({ card }) => ({
      card: { kind: 'card', konamiId: card.identity.kind === 'known' ? card.identity.konamiId : 0 },
      use: 'available',
    })) }));
  const source = opening.hand[0].card.instanceId;
  const route = valueOf(startRouteSession(deck, opening, catalog, db.getCard));
  return { route: prepareCard(route, source, fieldMonster(0)), source,
    first: opening.remaining.main[0].instanceId };
}

it('gates standalone deck assumptions by evaluator and checks their exact selection [V83.applyPremises.applyPremises.failNode.1] [V83.applyPremises.applyPremises.failNode.2] [V83.applyPremises.applyPremises.failNode.3] [V83.applyPremises.applyPremises.wrapper.Sa0fe78ccfd7d98b0]', () => {
  const { route: base, source, first } = partialOpening();
  const effect = definition([]);
  const route = withEffects(base, effect);
  const node = directActivation(route.state, source, effect);
  const premise = { kind: 'assumeDeckIdentity', instanceId: first, konamiId: 90006,
    cardName: '上級', assumptions: [], evidenceIds: [] } as const;
  const before = structuredClone(route.state);
  const record = (evaluator: string, change: Partial<typeof premise> = {}) =>
    ({ ...node, versions: { ...node.versions, evaluator }, premises: [{ ...premise, ...change }] });
  const applied = applyNode(route.state, record('6'), route.catalog, 'replay');
  expect(applied).toMatchObject({ ok: true, value: { identitySources: expect.arrayContaining([
    { instanceId: first, identity: { kind: 'known', konamiId: 90006 }, owner: 'self' },
  ]) } });
  expect(valueOf(applied).players.self.remainingDeckCount).toBe(2);
  const old = record('5');
  expect(applyNode(route.state, old, route.catalog, 'replay')).toMatchObject({ ok: false,
    judgment: { status: '自動判定未対応', finding: {
      code: 'premise-unsupported', path: ['premises', 0],
    } } });
  expect(applyNode(route.state, old, route.catalog).ok).toBe(true);
  const cases: readonly BranchPremise[] = [
    { ...premise, selection: { clauseKey: 'missing' } },
    { ...premise, instanceId: source },
  ];
  for (const invalid of cases) {
    const decoded = valueOf(decodeExecutableNode({ ...node, premises: [invalid] }));
    expect(applyNode(route.state, decoded, route.catalog)).toMatchObject({ ok: false,
      judgment: { status: 'ルール上不可能', finding: {
        code: 'deck-identity-invalid', path: ['premises', 0],
      } },
    });
  }
  expect(route.state).toEqual(before);
});

it('applies a deck assumption at its selected choice or operation [V83.applyPremises.applyRecordedDeckChoice.failNode.2] [V83.applyPremises.applyRecordedDeckChoice.wrapper.S583838a963d8df01] [V83.applyPremises.prepareRecordedOperands.failNode.1]', () => {
  const { route: base, source, first } = partialOpening();
  const selector = { side: 'actor', zones: ['deck'], konamiIds: [90006] } as const;
  const choose = clause('pick', { kind: 'choose' }, {
    choices: [{ kind: 'cards', key: 'copy', selector, minimum: 1, maximum: 1 }],
  });
  const effect = definition([choose]);
  const route = withEffects(base, effect);
  const request = { kind: 'activation', source } as const;
  const entry = question(route, { request, answers: [] });
  const composed = commitMoveDraft(route, { request, answers: [
    select(entry.candidates[0].id), { kind: 'name', konamiId: 90006 }, select('assumeDeckIdentity'),
  ] }, db.search);
  if (composed.kind !== 'complete') throw new Error(JSON.stringify(composed));
  const recorded = composed.session.nodes[0].executable;
  const [premise] = recorded.premises;
  if (premise.kind !== 'assumeDeckIdentity') throw new Error('Expected a deck assumption');
  expect(premise).toMatchObject({ instanceId: first, selection: { clauseKey: 'pick', choiceKey: 'copy' } });
  const committed = applyNode(route.state, recorded, route.catalog);
  expect(committed).toMatchObject({ ok: true, value: { identitySources: expect.arrayContaining([
    { instanceId: first, identity: { kind: 'known', konamiId: 90006 }, owner: 'self' },
  ]) } });
  expect(queryDeckPresence(valueOf(committed), 90006, route.catalog, 'self', 'self'))
    .toMatchObject({ presence: 'present' });
  const before = structuredClone(route.state);
  const incompatible = { ...premise, konamiId: 90101 };
  const invalidChoice = { ...recorded, premises: [incompatible] };
  const refusal = { status: 'ルール上不可能', finding: { code: 'deck-identity-invalid' } };
  expect(applyRecordedDeckChoice(route.state, recorded, 0, 0, route.catalog, [], choose)).toMatchObject({
    ok: true, premises: [premise], resolvedChoice: { cards: [first] },
  });
  expect(valueOf(applyNode(route.state, recorded, route.catalog, 'replay'))).toEqual(composed.session.state);
  expect(applyNode(route.state, invalidChoice, route.catalog))
    .toMatchObject({ ok: false, judgment: refusal });
  const moveAction = { kind: 'move', selector, to: 'hand', reason: 'addToHand', cause: 'effect' } as const;
  const moveDef = definition([clause('add', moveAction)]);
  const moveRoute = withEffects(base, moveDef);
  const add = { ...directActivation(moveRoute.state, source, moveDef), clauses: [
    outcome('add', 'activation', { kind: 'move', card: { instanceId: first,
      location: { zone: 'deck', player: 'self' } }, to: { zone: 'hand', player: 'self' },
    reason: 'addToHand', cause: 'effect' }),
  ], premises: [{ ...premise, selection: { clauseKey: 'add' } }] } satisfies ExecutableNode;
  expect(prepareRecordedOperands(moveRoute.state, add, 0, 0, moveRoute.catalog))
    .toMatchObject({ ok: true, premises: [{ instanceId: first }] });
  expect(applyNode(moveRoute.state, add, moveRoute.catalog)).toMatchObject({
    ok: true, value: { players: { self: { remainingDeckCount: 1 } } },
  });
  expect(applyNode(moveRoute.state, { ...add, premises: [{ ...incompatible, selection: { clauseKey: 'add' } }] },
    moveRoute.catalog)).toMatchObject({ ok: false, judgment: refusal });
  const entryPremise = { ...premise, selection: undefined };
  const standalone = { ...directActivation(route.state, source, definition([])), premises: [entryPremise] };
  for (const [binding, context] of [[recorded, route], [add, moveRoute],
    [standalone, withEffects(base, definition([]))]] as const) {
    const rankOnly = { ...context.catalog, cards: context.catalog.cards.map(row => row.konamiId === 90006
      ? { ...row, attributes: { kinds: ['monster'] as const, rank: 4 } } : row) };
    for (const intent of ['commit', 'replay'] as const) {
      expect(applyNode(context.state, binding, context.catalog, intent)).toMatchObject({ ok: true });
      expect(applyNode(context.state, binding, rankOnly, intent)).toMatchObject({ ok: false, judgment: refusal });
    }
  }
  expect(route.state).toEqual(before);
});

it('enforces the location and uniqueness of an introduced opponent card [V83.applyPremises.applyPremises.failNode.4] [V83.applyPremises.applyPremises.failNode.5]', () => {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const effect = definition([]);
  const route = withEffects(prepareCard(base, source, fieldMonster(0)), effect);
  const node = directActivation(route.state, source, effect);
  const card = { instanceId: 'instance:opponent-audit', owner: 'opponent',
    identity: { kind: 'known', konamiId: 90001 }, location: { zone: 'hand', player: 'opponent' } } as const;
  const introduce = (...cards: Extract<BranchPremise, { kind: 'introduce' }>['cards']) =>
    ({ ...node, premises: [{ kind: 'introduce', cards, assumptions: [], evidenceIds: [] }] } as const);
  const before = structuredClone(route.state);
  expect(valueOf(applyNode(route.state, introduce(card), route.catalog)).cards)
    .toContainEqual(expect.objectContaining(card));
  const hidden = { ...card, location: { zone: 'graveyard', player: 'opponent' } } as const;
  expect(applyNode(route.state, introduce(hidden), route.catalog)).toMatchObject({ ok: false,
    judgment: { status: '自動判定未対応', finding: {
      code: 'premise-unsupported', path: ['premises', 0, 'cards', 0],
    } } });
  expect(applyNode(route.state, introduce({ ...card, instanceId: source }), route.catalog)).toMatchObject({
    ok: false, judgment: { status: 'ルール上不可能', finding: {
      code: 'premise-card-invalid', path: ['premises', 0, 'cards', 0],
    } },
  });
  expect(route.state).toEqual(before);
});

it('refines an anonymous card while rejecting missing, unsourced or incompatible attributes [V83.applyPremises.assumeAttributes.failNode.1] [V83.applyPremises.assumeAttributes.failNode.2] [V83.applyPremises.assumeAttributes.failNode.3] [V83.applyPremises.assumeAttributes.wrapper.S2f4be9596a577574]', () => {
  const { route: base, source, first } = partialOpening();
  const effect = definition([]);
  const route = withEffects(base, effect);
  const node = directActivation(route.state, source, effect);
  const [precedent] = evidenceCatalog.evidence;
  const catalog = { ...route.catalog, evidence: [precedent] };
  const premise = { kind: 'assumeAttributes', instanceId: first,
    attributes: { kinds: ['spell'] }, assumptions: [], evidenceIds: [precedent.id] } as const;
  const level = { ...premise, attributes: { level: 4 } };
  const before = structuredClone(route.state);
  for (const intent of ['commit', 'replay'] as const) {
    const refined = valueOf(applyNode(route.state, { ...node, premises: [premise] }, catalog, intent));
    expect(refined.cards).toContainEqual(expect.objectContaining({ instanceId: first,
      identity: { kind: 'anonymous', attributes: { kinds: ['spell'] } },
    }));
    expect(valueOf(applyNode(route.state, { ...node, premises: [level] }, catalog, intent)).cards)
      .toContainEqual(expect.objectContaining({ instanceId: first,
        identity: { kind: 'anonymous', attributes: { level: 4, kinds: ['monster'] } },
      }));
    for (const [premises, code, index] of [
      [[{ ...premise, instanceId: 'instance:missing' }], 'history-card-missing', 0],
      [[{ ...premise, evidenceIds: ['missing'] }], 'assumption-invalid', 0],
      [[premise, level], 'assumption-invalid', 1],
    ] as const) {
      expect(applyNode(route.state, { ...node, premises }, catalog, intent)).toMatchObject({
        ok: false, judgment: { status: 'ルール上不可能', finding: { code, path: ['premises', index] } },
      });
    }
  }
  expect(route.state).toEqual(before);
});

it.each(['link', 'fusion', 'synchro', 'xyz', 'rank', 'arrows', 'level'] as const)(
  'checks %s evidence before refining a Main Deck card or a newly introduced hand card', fact => {
    const { route: base, source, first } = partialOpening();
    const effect = definition([]);
    const [precedent] = evidenceCatalog.evidence;
    const route = withEffects({ ...base, catalog: { ...base.catalog, evidence: [precedent] } }, effect);
    const introduced = { instanceId: 'instance:unnamed-response', owner: 'opponent',
      location: { zone: 'hand', player: 'opponent' }, identity: { kind: 'anonymous', attributes: {} } } as const;
    const attributes = fact === 'rank' ? { rank: 4 } : fact === 'level' ? { level: 4 }
      : fact === 'arrows' ? { linkArrows: ['up'] } : { monsterTypes: [fact] };
    const handOpening = valueOf(startOpening(base.deck, { method: 'specified', id: 'unnamed-hand',
      hand: base.opening.hand.map(({ card, use }, index) => ({
        card: index === 4 || card.identity.kind !== 'known' ? { kind: 'unregistered' }
          : { kind: 'card', konamiId: card.identity.konamiId }, use,
      })) })).opening;
    const handRoute = valueOf(startRouteSession(base.deck, handOpening, route.catalog, db.getCard));
    const hand = handOpening.hand[4].card.instanceId;
    for (const [instanceId, state] of [[first, route.state], [hand, handRoute.state],
      [introduced.instanceId, route.state]] as const) {
      const premises: BranchPremise[] = [];
      if (instanceId === introduced.instanceId) {
        premises.push({ kind: 'introduce', cards: [introduced], assumptions: [], evidenceIds: [] });
      }
      premises.push({ kind: 'assumeAttributes', instanceId, attributes,
        assumptions: [], evidenceIds: [precedent.id] });
      const snapshot = structuredClone(state);
      const activation = directActivation(state, source, effect);
      const variants = [premises];
      if (instanceId === introduced.instanceId) {
        variants.push([{ kind: 'introduce', cards: [{ ...introduced,
          identity: { kind: 'anonymous', attributes } }], assumptions: [], evidenceIds: [] }]);
      }
      for (const trial of variants) for (const intent of ['commit', 'replay'] as const) {
        const result = applyNode(state, { ...activation, premises: trial }, route.catalog, intent);
        if (fact === 'level') expect(result).toMatchObject({ ok: true, judgment: { status: '合法' } });
        else expect(result).toMatchObject({ ok: false, status: 'ルール上不可能',
          diagnostic: { code: 'extra-deck-main-zone-invalid', nodeId: activation.id } });
      }
      expect(state).toEqual(snapshot);
    }
  });

it('preserves earlier list attributes when a compatible premise adds a value [V83.applyPremises.assumeAttributes.wrapper.S2f4be9596a577574]', () => {
  const base = scene();
  const [source, handCard] = base.opening.hand.map(row => row.card.instanceId);
  const link = base.opening.remaining.extra.find(card =>
    card.identity.kind === 'known' && card.identity.konamiId === 90101)!;
  const field = prepareCard(base, source, fieldMonster(0));
  const [precedent] = evidenceCatalog.evidence;
  for (const [key, original, added] of [
    ['monsterTypes', 'effect', 'tuner'],
    ['archetypes', 'test-first', 'test-second'],
    ['linkArrows', 'left', 'right'],
  ] as const) {
    const subject = key === 'linkArrows' ? link.instanceId : handCard;
    const prepared = prepareCard(field, subject, { zone: 'graveyard', player: 'self' });
    const effect = definition([], { conditions: [{ kind: 'present', minimum: 1,
      selector: { side: 'actor', zones: ['graveyard'], attributes: { [key]: [original, added] } } },
    ] });
    const route = withEffects(prepared, effect);
    const catalog = { ...route.catalog, evidence: [precedent] };
    const board = (earlier: readonly string[]) => ({ ...route.state,
      cards: route.state.cards.map(card => card.instanceId !== subject ? card : { ...card,
        identity: { kind: 'anonymous', attributes: { kinds: ['monster'],
          ...(earlier.length && { [key]: earlier }),
        } } as const,
      }),
    });
    const withPrior = board([original]);
    const withoutPrior = board([]);
    const premise = { kind: 'assumeAttributes', instanceId: subject, attributes: { [key]: [added] },
      assumptions: [], evidenceIds: [precedent.id],
    } as const;
    for (const [state, known] of [[withPrior, true], [withoutPrior, false]] as const) {
      const before = structuredClone(state);
      const node = { ...directActivation(state, source, effect), premises: [premise] };
      const judgment = known ? { status: '合法', finding: { code: 'binding-complete' } }
        : { status: '情報不足', finding: { code: 'unnamed-cards',
          detail: subject } };
      for (const intent of ['commit', 'replay'] as const) {
        const result = applyNode(state, node, catalog, intent);
        expect(result).toMatchObject({ ok: true, judgment });
        expect(valueOf(result).cards.find(card => card.instanceId === subject)?.identity)
          .toEqual({ kind: 'anonymous', attributes: {
            kinds: ['monster'], [key]: known ? [original, added] : [added],
          } });
      }
      expect(state).toEqual(before);
    }
  }
});

it('rejects an absent instance before recording an unbound choice origin [V83.applyPremises.applyRecordedDeckChoice.failNode.1]', () => {
  const { route: base, source } = partialOpening();
  const effect = definition([]);
  const route = withEffects(base, effect);
  const node = directActivation(route.state, source, effect);
  const before = structuredClone(route.state);
  const recorded = (id: typeof source) => ({ ...node, clauses: [{ ...outcome('pick', 'activation'),
    choices: [{ kind: 'cards', choiceKey: 'copy', cards: [id] }] as const,
  }] });
  expect(applyRecordedDeckChoice(route.state, recorded(source), 0, 0,
    route.catalog, [], undefined, true, true)).toMatchObject({
    ok: true, resolvedChoice: { cards: [source] },
  });
  expect(applyRecordedDeckChoice(route.state, recorded('instance:missing'), 0, 0,
    route.catalog, [], undefined, true, true)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: {
      code: 'history-card-missing', path: ['clauses', 0, 'choices', 0],
    },
  });
  expect(route.state).toEqual(before);
});
