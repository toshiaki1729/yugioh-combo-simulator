import { expect, it } from 'vitest';
import {
  applyNode, checkActivationConditions, decodeExecutableNode, queryResponseEligibility,
  type Condition, type Selector,
} from '../../src/core';
import { evaluateNode } from '../../src/core/history/applyNode';
import { commitBareProcedure, commitMoveDraft } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { confirm, inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select, withEffects } from '../moves/draftScene';
import { monster } from '../moves/scene';
import { paperScene as scene } from './historyAuditScene';
import {
  activationDraft, directActivation, fieldMonster, fieldSpellTrap, prepareCard, spellTrapActivation,
} from './activationAuditScene';

const field: Selector = { zones: ['monster'], side: 'actor', relation: 'effectSource' };
const presence = (selector: Selector, minimum = 1): Condition => ({
  kind: 'present', selector, minimum,
});
const absence = (selector: Selector): Condition => ({ kind: 'absent', selector });
const unread = { kind: 'unsupported', sourceText: '試験用の未確認条件', evidenceId: 'unread' } as const;
const confirmed = { kind: 'satisfied' } as const;
const disproved = { kind: 'disproved', status: '条件を満たさない',
  finding: { code: 'activation-condition-unmet' } } as const;
const unknown = (code: string, status = '情報不足') =>
  ({ kind: 'undecidable' as const, status, finding: { code } });

function activate(condition: Condition, base = scene(), position:
  ReturnType<typeof fieldMonster> | (Omit<ReturnType<typeof fieldMonster>, 'face' | 'position'>
    & { face: 'down'; position: 'defense' }) = fieldMonster(0),
  additionalConditions: readonly Condition[] = []) {
  const instanceId = base.opening.hand[0].card.instanceId;
  const effect = definition([], { conditions: [condition, ...additionalConditions] });
  const route = withEffects(prepareCard(base, instanceId, position), effect);
  const source = at(route.state.cards.find(card => card.instanceId === instanceId)!);
  const node = directActivation(route.state, source.instanceId, effect);
  const assess = (evaluator = '7') => checkActivationConditions(route.state, route.catalog,
    effect, 'self', source, null, { evaluator });
  return { route, node, source, effect, assess };
}

function expectActivation(test: ReturnType<typeof activate>, expected: typeof confirmed
  | { kind: 'disproved' | 'undecidable'; status: string; finding: { code: string } }) {
  const { route, node, assess, source } = test;
  const before = structuredClone(route.state);
  expect(assess()).toMatchObject(expected);
  const refused = expected.kind === 'disproved';
  const judgment = 'finding' in expected ? { status: expected.status,
    finding: { ...expected.finding, nodeId: node.id } } : { status: '合法' };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(route.state, node, route.catalog, intent))
      .toMatchObject({ ok: !refused, judgment });
  }
  expect(evaluateNode(route.state, node, route.catalog, 'rejudge'))
    .toMatchObject({ ok: !refused, judgment });
  const draft = commitMoveDraft(route, activationDraft(route, source.instanceId));
  if (refused) {
    expect(draft).toMatchObject({ kind: 'refusal', diagnostic: 'finding' in expected
      ? expected.finding : undefined });
  } else {
    expect(draft).toMatchObject({ kind: 'complete', session: {
      nodes: [{ historical: { judgment: { ...judgment,
        ...('finding' in expected ? { finding: expected.finding } : {}) } } }],
    } });
  }
  expect(route.state).toEqual(before);
}

it('checks positive and negative presence for the same source [V83.evaluateConditions.evaluatePresence.expression.S7f59d49053e5fea2] [V83.evaluateConditions.evaluatePresence.object.Sfb582635bced0a8e] [V83.evaluateConditions.evaluatePresence.expression.S7c3acda057b52e79] [V83.evaluateConditions.evaluatePresence.object.S6dc1078bc4251ccf] [V83.activationConditions.checkActivationConditions.object.1] [V83.activationConditions.judgeActivationConditions.object.1] [V83.evaluateConditions.evaluateConditions.combine.S8991b3c69d70ca46] [V83.activationConditions.judgeActivationConditions.expression.S039a7cd761a0b240]', () => {
  const graveyard: Selector = { ...field, zones: ['graveyard'] };
  expectActivation(activate(presence(field)), confirmed);
  expectActivation(activate(absence(field)), disproved);
  expectActivation(activate(absence(graveyard)), confirmed);
  expectActivation(activate(presence(graveyard)), disproved);
});

it('requires a face-up monster source unless applicable card text permits the face-down source [V83.evaluateConditions.checkMonsterSourceFace.object.Sc5234ebac1fe2175] [V83.evaluateConditions.evaluateException.object.S1a190158bbe680bc] [V83.evaluateConditions.evaluateException.combine.Sd8e586cc68e79d2f] [V83.evaluateConditions.evaluateException.combine.S8bf5efc4883ae6a6] [V83.evaluateConditions.checkMonsterSourceFace.combine.S7e399d6150bfd063] [V83.evaluateConditions.checkMonsterSourceFace.combine.Sdd37c6fbe2c3d714] [V83.activationConditions.checkActivationConditions.object.1] [V83.activationConditions.judgeActivationConditions.object.1]', () => {
  const down = { ...fieldMonster(0), face: 'down', position: 'defense' } as const;
  const denied = { kind: 'disproved', status: '条件を満たさない',
    finding: { code: 'activation-source-face-down' } } as const;
  const permission = presence({ ...field, face: 'down' });
  const hand = presence({ side: 'actor', zones: ['hand'] });
  const noPermission = absence({ side: 'actor', zones: ['graveyard'] });
  expectActivation(activate(noPermission), confirmed);
  expectActivation(activate(noPermission, scene(), down), denied);
  expectActivation(activate({ kind: 'any', conditions: [permission, noPermission] }, scene(), down),
    confirmed);
  expectActivation(activate({ kind: 'all', conditions: [permission, hand] }, scene(), down),
    confirmed);
  expectActivation(activate({ kind: 'all', conditions: [permission, unread] }, scene(), down),
    unknown('activation-not-evaluated', '自動判定未対応'));
  const missesPermission = { kind: 'any', conditions: [noPermission, {
    kind: 'all', conditions: [permission, absence(field)],
  }] } as const;
  expectActivation(activate(missesPermission, scene(), down), denied);
});

it('preserves an independent requirement after face-down permission is established [V83.evaluateConditions.checkMonsterSourceFace.combine.S7e399d6150bfd063]', () => {
  const down = { ...fieldMonster(0), face: 'down', position: 'defense' } as const;
  const permission = presence({ ...field, face: 'down' });
  const emptyHand = absence({ side: 'other', zones: ['hand'] });
  const base = scene();
  const knownEmpty = { ...base, state: { ...base.state, players: { ...base.state.players,
    opponent: { ...base.state.players.opponent, registeredDeck: base.deck },
  } } };
  const otherCard = knownEmpty.opening.hand[1].card.instanceId;
  const knownOccupied = prepareCard(knownEmpty, otherCard, { zone: 'hand', player: 'opponent' });
  const empty = activate(permission, base, down, [emptyHand]);
  expectActivation(empty, confirmed);
  expect(empty.assess('6')).toMatchObject(unknown('activation-zone-unknown'));
  expectActivation(activate(permission, knownOccupied, down, [emptyHand]), disproved);
  expectActivation(activate(permission, knownEmpty, down, [emptyHand]), confirmed);
});

it('preserves the evaluator 4 activation bypass and checks the same condition in evaluator 5 [V83.activationConditions.judgeActivationConditions.wrapper.Sfb1fee4a64b268e1] [V83.bindClauses.isActivation.decider.S8da04bfb169fe838]', () => {
  const { route, node } = activate(absence(field));
  const before = structuredClone(route.state);
  const recorded = (evaluator: string) => valueOf(decodeExecutableNode({
    ...node, versions: { ...node.versions, evaluator },
  }));
  expect(applyNode(route.state, recorded('4'), route.catalog, 'replay')).toMatchObject({
    ok: true, judgment: { status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } },
  });
  const refusal = { ok: false, judgment: { status: '条件を満たさない',
    finding: { code: 'activation-condition-unmet' } } };
  expect(applyNode(route.state, recorded('5'), route.catalog, 'replay')).toMatchObject(refusal);
  expect(applyNode(route.state, recorded('4'), route.catalog)).toMatchObject(refusal);
  expect(evaluateNode(route.state, recorded('4'), route.catalog, 'rejudge')).toMatchObject(refusal);
  expect(route.state).toEqual(before);
});

it('records unconfirmed current trigger timing without claiming activation was verified [V83.bindClauses.isActivation.decider.S8da04bfb169fe838]', () => {
  const effect = definition([], { conditions: [presence(field)],
    timing: { phases: ['main1'], opportunity: 'trigger' } });
  const route = withEffects(scene(), effect);
  const source = route.opening.hand[0].card.instanceId;
  const summoned = valueOf(commitBareProcedure(route, {
    kind: 'normal', card: source, destination: monster(0), materials: [],
  }));
  const state = summoned.state;
  expect(state.window?.kind).toBe('afterProcedure');
  expect(state.pendingTriggers).toEqual([]);
  const card = state.cards.find(row => row.instanceId === source)!;
  const ordered = { ...state, pendingTriggers: [{ source: at(card), effect: reference(effect) }] };
  const before = structuredClone(state);
  const node = directActivation(state, source, effect);
  const expected = { status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } };
  for (const intent of ['commit', 'replay'] as const) {
    expect(applyNode(state, node, route.catalog, intent))
      .toMatchObject({ ok: true, executable: { versions: { evaluator: '7' } }, judgment: expected });
    expect(applyNode(ordered, node, route.catalog, intent))
      .toMatchObject({ ok: true, judgment: { status: '合法', finding: { code: 'binding-complete' } } });
  }
  expect(evaluateNode(state, node, route.catalog, 'rejudge'))
    .toMatchObject({ ok: true, judgment: expected });
  expect(state).toEqual(before);
});

it('records current auxiliary and premise conditions as unverified at activation [V83.bindClauses.isActivation.decider.S8da04bfb169fe838]', () => {
  const { route: main, node, source, effect } = activate(presence(field));
  const unchecked = absence(field);
  const auxiliary = definition([], { effectKey: 'auxiliary', conditions: [unchecked],
    timing: { phases: ['main1'], opportunity: 'continuous' } });
  const route = withEffects(main, effect, auxiliary);
  const introduced = { instanceId: 'instance:audit-opposing-hand', owner: 'opponent',
    location: { zone: 'hand', player: 'opponent' }, identity: { kind: 'known', konamiId: 90001 },
  } as const;
  const required = { kind: 'introduce', cards: [introduced], assumptions: [], evidenceIds: [],
    requiredConditions: [unchecked],
  } as const;
  const withAuxiliary = { ...node, versions: { ...node.versions,
    definitions: [reference(effect), reference(auxiliary)],
  } };
  const expected = { status: '自動判定未対応', finding: { code: 'activation-not-evaluated' } };
  const before = structuredClone(route.state);
  expect(checkActivationConditions(route.state, route.catalog, effect, 'self', source, null))
    .toEqual(confirmed);
  for (const intent of ['commit', 'replay'] as const) {
    for (const recorded of [withAuxiliary, { ...node, premises: [required] }]) {
      expect(applyNode(route.state, recorded, route.catalog, intent))
        .toMatchObject({ ok: true, judgment: expected });
    }
    for (const recorded of [node, { ...node, premises: [{ ...required, requiredConditions: [] }] }]) {
      expect(applyNode(route.state, recorded, route.catalog, intent))
        .toMatchObject({ ok: true, judgment: { status: '合法', finding: { code: 'binding-complete' } } });
    }
  }
  expect(route.state).toEqual(before);
});

it('separates false and unknown for all and any [V83.evaluateConditions.combine.expression.S5f3bc3a0bbc11662] [V83.evaluateConditions.combine.expression.S8d37cd5d899ea827] [V83.evaluateConditions.combine.object.Se9600797fda28be1]', () => {
  for (const [condition, expected] of [
    [{ kind: 'all', conditions: [presence(field), presence(field)] }, confirmed],
    [{ kind: 'all', conditions: [unread, absence(field)] }, disproved],
    [{ kind: 'any', conditions: [unread, presence(field)] }, confirmed],
    [{ kind: 'any', conditions: [absence(field), absence(field)] }, disproved],
    [{ kind: 'any', conditions: [unread, absence(field)] },
      unknown('activation-not-evaluated', '自動判定未対応')],
  ] as const) expectActivation(activate(condition), expected);
});

it('reports an unrecorded opposing hand, without confusing it with a known empty field [V83.evaluateConditions.evaluatePresence.object.Sd847018c31d22c80] [V83.activationConditions.checkActivationConditions.object.Sd72a399c68fa53e7] [V83.activationConditions.checkActivationConditions.object.3] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d]', () => {
  const hand = activate(absence({ side: 'other', zones: ['hand'] }));
  expectActivation(hand, confirmed);
  expect(hand.assess('6')).toMatchObject(unknown('activation-zone-unknown'));
  expectActivation(activate(absence({ side: 'other', zones: ['monster'] })), confirmed);
});

it('reports missing selector facts even with known zone occupancy [V83.evaluateConditions.evaluatePresence.object.S549253fea0d6ffbe] [V83.evaluateConditions.evaluatePresence.object.S4e7602642fa904f8] [V83.evaluateConditions.evaluateConditions.combine.S8991b3c69d70ca46] [V83.activationConditions.checkActivationConditions.object.3] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d]', () => {
  expectActivation(activate(presence({ ...field, relation: 'declaredName' })),
    unknown('selector-fact-unknown'));
  const board = scene();
  const cards = board.catalog.cards.map(card => card.konamiId === 90001
    ? { ...card, attributes: { ...card.attributes, level: undefined } } : card);
  const missingLevel = presence({ ...field, attributes: { level: 4 } });
  expectActivation(activate(missingLevel, { ...board, catalog: { ...board.catalog, cards } }),
    unknown('selector-fact-unknown'));
  expectActivation(activate(missingLevel), confirmed);
  expectActivation(activate(presence({ ...field, attributes: { level: 5 } })), disproved);
});

it('uses the acting player for a no-cards condition [V83.evaluateConditions.evaluate.object.Sbed97a3c40ac829c]', () => {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const which = base.opening.hand[1].card.instanceId;
  // 発動元は手札に置き、場の占有だけ比較します。
  const effect = definition([], { conditions: [{ kind: 'controlsNoCards' }] });
  for (const actor of ['opponent', 'self'] as const) {
    const route = withEffects(prepareCard(base, which, fieldMonster(0, actor)), effect);
    const card = route.state.cards.find(card => card.instanceId === source)!;
    const expected = actor === 'opponent' ? confirmed : disproved;
    expect(checkActivationConditions(route.state, route.catalog, effect, 'self', at(card), null))
      .toMatchObject(expected);
    const result = applyNode(route.state, directActivation(route.state, source, effect), route.catalog);
    expect(result).toMatchObject(actor === 'opponent' ? { ok: true, judgment: { status: '合法' } }
      : { ok: false, judgment: { status: disproved.status, finding: disproved.finding } });
  }
});

it('excludes a still-placed card pending chain-close disposal from a no-cards condition [V83.evaluateConditions.evaluate.object.Sbed97a3c40ac829c]', () => {
  const base = scene();
  const source = base.opening.hand[0].card.instanceId;
  const trap = base.opening.hand[3].card.instanceId;
  const ordinary = definition([], { effectKey: 'ordinary' });
  const continuousTrap = { ...spellTrapActivation(90003, 'spellTrap', 'linkResponse'),
    canActivateOnSetTurn: true,
  };
  const counter = definition([clause('negate', { kind: 'negateActivation', link: 'respondedLink' },
    { phase: 'resolution' })], { effectKey: 'counter',
    timing: { phases: ['main1'], opportunity: 'linkResponse' },
  });
  const route = withEffects(prepareCard(base, trap, fieldSpellTrap(0, 'down'), 1),
    ordinary, continuousTrap, counter);
  const first = confirm(route, activationDraft(route, source));
  const second = confirm(first, activationDraft(first, trap));
  const third = confirm(second, activationDraft(second, source, 'self', question => {
    if (question.kind === 'effect') {
      return select(question.candidates.find(candidate => candidate.effect?.effectKey === counter.effectKey)!.id);
    }
  }));
  const afterNegation = confirm(third, inspectAction(third, { kind: 'resolution' }).draft);
  const effect = definition([], { conditions: [{ kind: 'controlsNoCards' }] });
  for (const [current, expected] of [[third, disproved], [afterNegation, confirmed]] as const) {
    const before = structuredClone(current.state);
    const actor = current.state.cards.find(card => card.instanceId === source)!;
    expect(current.state.cards.find(card => card.instanceId === trap)?.location)
      .toEqual(fieldSpellTrap(0, 'up'));
    expect(checkActivationConditions(current.state, route.catalog, effect, 'self', at(actor), null))
      .toMatchObject(expected);
    expect(current.state).toEqual(before);
  }
  expect(afterNegation.state.chain?.links[1]).toMatchObject({
    status: 'activationNegated', cleanupSource: { instanceId: trap },
  });
});

it('checks exact deck presence and separates missing facts from unsupported selector shapes [V83.evaluateConditions.evaluateDeck.object.S0c673333c28854b2] [V83.evaluateConditions.evaluateDeck.object.Sce30986b7f0d8f39] [V83.evaluateConditions.evaluateDeck.expression.S4922bfc47030a152] [V83.evaluateConditions.evaluateDeck.object.Sd090ecf60d5cd501] [V83.evaluateConditions.evaluateDeck.object.S15c7cef084b49a13] [V83.evaluateConditions.evaluateConditions.combine.S8991b3c69d70ca46] [V83.activationConditions.checkActivationConditions.object.3] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d]', () => {
  const deck = { side: 'actor', zones: ['deck'], konamiIds: [90001] } as const;
  const base = scene(undefined, [90001]);
  expectActivation(activate(presence(deck), base), confirmed);
  expectActivation(activate(absence(deck), base), disproved);
  const minimum = activate(presence(deck, 2), base);
  const level = activate(presence({ ...deck, attributes: { level: 4 } }), base);
  const other = activate(presence({ ...deck, side: 'other' }), base);
  expectActivation(minimum, disproved);
  expectActivation(level, confirmed);
  expectActivation(other, disproved);
  expect(minimum.assess('6')).toMatchObject(unknown('activation-zone-unknown'));
  expect(level.assess('6')).toMatchObject(unknown('activation-not-evaluated', '自動判定未対応'));
  expect(other.assess('6')).toMatchObject(unknown('deck-presence-unknown'));
});

it('uses the referenced target selector with a known, absent or unidentified target [V83.evaluateConditions.evaluate.evaluate.S18271c0c009b7189]', () => {
  const selector: Selector = { zones: ['monster'], side: 'other', attributes: { level: 4 } };
  const effect = definition([clause('choose', { kind: 'choose' }, {
    choices: [{ kind: 'targets', key: 'target', minimum: 1, maximum: 1, selector }],
  })], { conditions: [{ kind: 'targetAvailable', clauseKey: 'choose', choiceKey: 'target' }] });
  const { route: prepared, source } = activate(presence(field));
  const initial = withEffects(prepared, effect);
  const target = initial.opening.hand[1].card.instanceId;
  const route = prepareCard(initial, target, fieldMonster(0, 'opponent'));
  const occupied = route.state.cards.find(card => card.instanceId === target)!;
  const before = structuredClone(route.state);
  const sourceCard = route.state.cards.find(card => card.instanceId === source.instanceId)!;
  const check = (session: typeof route) => checkActivationConditions(session.state, session.catalog,
    effect, 'self', at(sourceCard), null);
  expect(check(initial)).toMatchObject(disproved);
  expect(check(route)).toEqual(confirmed);
  const anonymous = { ...route, state: { ...route.state, cards: route.state.cards.map(card =>
    card === occupied ? { ...card, identity: { kind: 'anonymous', attributes: {} } as const } : card) } };
  expect(check(anonymous)).toMatchObject(unknown('unnamed-cards'));
  const selected = commitMoveDraft(route, activationDraft(route, source.instanceId, 'self',
    question => question.kind === 'targets' ? select(target) : undefined));
  if (selected.kind !== 'complete') throw new Error('Expected target selection');
  const record = selected.session.nodes[0].executable;
  expect(applyNode(route.state, record, route.catalog))
    .toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(commitMoveDraft(initial, activationDraft(initial, source.instanceId)))
    .toMatchObject({ kind: 'refusal', diagnostic: disproved.finding });
  expect(route.state).toEqual(before);
});

it('reports a missing source-location fact only at the direct input boundary [V83.evaluateConditions.evaluateConditions.object.Sa4303132567f117e]', () => {
  const { route, source, node, effect } = activate(absence({ side: 'other', zones: ['monster'] }));
  const before = structuredClone(route.state);
  expect(checkActivationConditions(route.state, route.catalog, effect, 'self', source, null))
    .toEqual(confirmed);
  for (const factKey of ['face', 'zone'] as const) {
    const location = { ...source.location };
    Reflect.deleteProperty(location, factKey);
    const check = checkActivationConditions(route.state, route.catalog, effect, 'self', { ...source, location }, null);
    expect(check).toMatchObject({ kind: 'undecidable', status: '情報不足',
      finding: { code: 'selector-fact-unknown', factKey,
        path: ['lifecycle', 'link', 'source', 'location', factKey] },
    });
    if (node.lifecycle.kind !== 'activate') throw new Error('Expected activation');
    expect(decodeExecutableNode({ ...node, lifecycle: { ...node.lifecycle,
      link: { ...node.lifecycle.link, source: { ...source, location } },
    } }).ok).toBe(false);
  }
  expect(route.state).toEqual(before);
});

it('returns disproved conditions before combining the face-down permission', () => {
  const down = { ...fieldMonster(0), face: 'down', position: 'defense' } as const;
  const permission = presence({ ...field, face: 'down' });
  expectActivation(activate(permission, scene(), down), confirmed);
  expectActivation(activate({ kind: 'all', conditions: [permission, absence(field)] },
    scene(), down), disproved);
  expectActivation(activate(absence({ side: 'other', zones: ['graveyard'] }), scene(), down),
    { kind: 'disproved', status: '条件を満たさない', finding: { code: 'activation-source-face-down' } });
});

it('distinguishes an unspecified Battle Phase step from Main Phase 1 [V83.evaluateConditions.evaluate.expression.Scce09cc80aa9093f] [V83.evaluateConditions.evaluate.object.S305c0e91ab8691d5] [V83.evaluateConditions.evaluateConditions.combine.S8991b3c69d70ca46] [V83.activationConditions.checkActivationConditions.object.3] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d]', () => {
  const condition = { kind: 'outsideDamageStep' } as const;
  const { route, source, effect: initial } = activate(condition);
  const effect = { ...initial, timing: { opportunity: 'response', phases: ['main1', 'battle'] } } as const;
  const catalog = withEffects(route, effect).catalog;
  const window = { kind: 'afterProcedure', id: 'window:opened' } as const;
  for (const phase of ['main1', 'battle'] as const) {
    const state = { ...route.state, window, phase };
    const expected = phase === 'main1' ? confirmed : unknown('battle-step-unknown');
    const before = structuredClone(state);
    expect(checkActivationConditions(state, catalog, effect, 'self', source, null)).toMatchObject(expected);
    expect(queryResponseEligibility(state, window, reference(effect), catalog, { player: 'self', source }))
      .toMatchObject(phase === 'main1' ? { kind: 'can' } : { kind: 'undecidable', code: 'battle-step-unknown' });
    const node = directActivation(state, source.instanceId, effect);
    for (const intent of ['commit', 'replay'] as const) {
      expect(applyNode(state, node, catalog, intent)).toMatchObject({ ok: true,
        judgment: 'finding' in expected ? { status: expected.status, finding: expected.finding }
          : { status: '合法' },
      });
    }
    expect(state).toEqual(before);
  }
});

it('uses the responded card type and pinned effect to report separate missing facts [V83.evaluateConditions.evaluateConditions.combine.S8991b3c69d70ca46] [V83.activationConditions.checkActivationConditions.object.3] [V83.activationConditions.judgeActivationConditions.expression.S18fab83eac9ef08d]', () => {
  const trap = { ...spellTrapActivation(90003, 'spellTrap', 'open'), canActivateOnSetTurn: true };
  const base = scene();
  const [source, , , priorTrap] = base.opening.hand.map(entry => entry.card.instanceId);
  const board = prepareCard(prepareCard(base, source, fieldMonster(0)), priorTrap, fieldSpellTrap(0, 'down'), 1);
  for (const [condition, code] of [
    [{ kind: 'outsideCounterTrapResponse' }, 'trap-subtype-unknown'],
    [{ kind: 'respondedResolution', actions: [{ kind: 'draw' }] }, 'responded-resolution-unknown'],
  ] as const) {
    const effect = definition([], { conditions: [condition],
      timing: { phases: ['main1'], opportunity: 'linkResponse' } });
    const originalTrap = code === 'trap-subtype-unknown' ? trap : { ...trap, clauses: [...trap.clauses, {
      key: 'unread', phase: 'resolution', capability: 'unsupported', choices: [],
      isMandatory: true, evidenceId: 'unread', sourceText: '試験用の未確認処理',
    } as const] };
    const initial = withEffects(board, originalTrap, effect);
    const opened = commitMoveDraft(initial, activationDraft(initial, priorTrap));
    if (opened.kind !== 'complete') throw new Error(JSON.stringify(opened));
    const route = opened.session;
    const known = { ...route.catalog, cards: route.catalog.cards.map(card => card.konamiId === trap.konamiId
      ? { ...card, isCounterTrap: false, effects: [code === 'trap-subtype-unknown' ? trap : {
        ...trap, clauses: [...trap.clauses, clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
      }] } : card) };
    const unresolved = { ...route.catalog, cards: route.catalog.cards.map(card => card.konamiId === trap.konamiId
      ? { ...card, isCounterTrap: undefined } : card) };
    const node = directActivation(route.state, source, effect, 'self', [], 'response');
    const sourceCard = at(route.state.cards.find(card => card.instanceId === source)!);
    const expected = unknown(code);
    const before = structuredClone(route.state);
    expect(checkActivationConditions(route.state, unresolved, effect, 'self', sourceCard, null))
      .toMatchObject(expected);
    expect(checkActivationConditions(route.state, known, effect, 'self', sourceCard, null))
      .toEqual(confirmed);
    expect(applyNode(route.state, node, known)).toMatchObject({ ok: true, judgment: { status: '合法' } });
    expect(applyNode(route.state, node, unresolved)).toMatchObject({ ok: true, judgment: {
      status: '情報不足', finding: { code, path: ['chain', 'links', 0] },
    } });
    expect(route.state).toEqual(before);
  }
});
