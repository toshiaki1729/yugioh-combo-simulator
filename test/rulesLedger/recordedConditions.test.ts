import { expect, it } from 'vitest';
import { applyNode, applyOperations, assumeDeckIdentity, checkActivationConditions, decodeCatalog,
  decodeGameState, queryDeckPresence, type Condition, type Selector }
  from '../../src/core';
import { selectResponseCards } from '../../src/core/history/responseSelection';
import { activation } from '../core/helpers/historyNodes';
import { play } from '../moves/routeChoices';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { complete, draw, drawId, fromSession, grave, hand, manual }
  from '../moves/selectionScene';
import { fieldMonster, prepareCard } from './activationAuditScene';
import { findInDeck, namedDeckCard, namedSearchScene, runActivation }
  from './activationApplicabilityScene';
import { scene } from './basicAuditScene';
import { catalog } from '../core/helpers/artmageScene';
import { catalog as zoodiac } from '../fixtures/routes/zoodiacScenario';
import { valueOf } from '../core/helpers/branchRoute';
import constellar from '../../data/catalog/constellar.json';

function present(selector: Selector, minimum = 1): Condition {
  return { kind: 'present', selector, minimum };
}

function verify(result: ReturnType<typeof runActivation>, verdict: string) {
  if (verdict === '条件を満たさない') {
    expect(result.direct).toMatchObject({ ok: false, status: verdict });
    expect(result.composed).toMatchObject({ kind: 'refusal', diagnostic: { status: verdict } });
  } else {
    expect(result.direct).toMatchObject({ ok: true, judgment: { status: verdict } });
    expect(result.composed).toMatchObject({ kind: 'complete' });
    if (result.composed.kind === 'complete') {
      expect(result.composed.session.nodes.at(-1)?.historical.judgment.status).toBe(verdict);
    }
  }
}

it('[P21.DeckMinimum] [V83.evaluateConditions.evaluateDeck.object.Sce30986b7f0d8f39] counts two distinct copies in a known or partially registered deck', () => {
  const effect = definition([findInDeck(namedDeckCard)], {
    conditions: [present(namedDeckCard, 2)],
  });
  for (const [remaining, certainty, expected] of [
    [[90006, 90006], undefined, '合法'],
    [[90006], undefined, '条件を満たさない'],
    [[90006], 'minimum', '情報不足'],
  ] as const) {
    const { ready, source } = namedSearchScene([...remaining], certainty);
    const route = withEffects(ready, effect);
    const result = runActivation(route, source, effect);
    verify(result, expected);
    expect(route.state).toEqual(result.before);
  }
});

it('[P21.DeckAttributes] [C86.9807.search-on-normal-summon.r1] [V83.evaluateConditions.evaluateDeck.object.S0c673333c28854b2] requires the level cap, kind and race on the same card', () => {
  const selector: Selector = { zones: ['deck'], side: 'actor', maxLevel: 4,
    attributes: { kinds: ['monster'], race: 'warrior' } };
  const effect = definition([findInDeck(selector)], { conditions: [present(selector)] });
  for (const [races, levels, expected] of [
    [['warrior'], [3], '合法'],
    [['warrior'], [4], '合法'],
    [['warrior'], [5], '条件を満たさない'],
    [['beast'], [4], '条件を満たさない'],
    [['warrior', 'beast'], [5, 4], '条件を満たさない'],
  ] as const) {
    const { ready, source } = namedSearchScene([90006, 90008].slice(0, levels.length));
    const session = withEffects(ready, effect);
    const definitions = session.catalog.cards.map(card => {
      const index = [90006, 90008].indexOf(card.konamiId);
      return index < 0 || index >= levels.length ? card : { ...card,
        attributes: { ...card.attributes, level: levels[index], race: races[index] } };
    });
    const route = { ...session, catalog: { ...session.catalog, cards: definitions } };
    const result = runActivation(route, source, effect);
    verify(result, expected);
    expect(route.state).toEqual(result.before);
  }
  for (const [attributes, expected] of [[{}, '情報不足'],
    [{ kinds: ['spell'] }, '条件を満たさない']] as const) {
    const { ready, source } = namedSearchScene([], 'exact', attributes);
    const route = withEffects(ready, effect);
    const result = runActivation(route, source, effect);
    verify(result, expected);
    if (expected === '情報不足') {
      expect(result.direct).toMatchObject({ judgment: { finding: {
        reason: expect.stringContaining('「その他」1 枚'),
      } } });
      if (result.composed.kind !== 'complete') throw new Error(result.composed.kind);
      expect(result.composed.session.nodes.at(-1)?.historical.judgment.finding.reason)
        .toContain('「その他」1 枚');
    }
    expect(route.state).toEqual(result.before);
  }
});

it('[B05.HiddenTraits] checks a printed Level on a face-up monster and refuses it face down', () => {
  const selector = { zones: ['monster'], side: 'other', maxLevel: 4 } as const;
  const targetChoice = { kind: 'targets', key: 'target', selector, minimum: 1, maximum: 1 } as const;
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [targetChoice] })]);
  for (const face of ['up', 'down'] as const) {
    const ready = withEffects(scene(), effect);
    const [source, target] = ready.opening.hand.map(row => row.card.instanceId);
    const route = prepareCard(ready, target, { ...fieldMonster(0, 'opponent'), face });
    const result = runActivation(route, source, effect,
      question => question.kind === 'targets' ? select(target) : undefined, [{
        clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'targets', choiceKey: 'target', cards: [target] }],
      }]);
    verify(result, face === 'up' ? '合法' : '条件を満たさない');
    expect(route.state).toEqual(result.before);
  }
});

it('[P06.BanishedMonster] excludes a face-down banished card from a two-monster requirement', () => {
  const selector = { zones: ['banished'], side: 'actor', attributes: { kinds: ['monster'] } } as const;
  const choice = { kind: 'cards', key: 'materials', selector, minimum: 2, maximum: 2 } as const;
  const effect = definition([clause('pick', { kind: 'choose' }, { choices: [choice] })]);
  const ready = withEffects(scene([90001, 90001, 90006, 90002, 90003]), effect);
  const [source, first, second] = ready.opening.hand.map(row => row.card.instanceId);
  const zone = { zone: 'banished', player: 'self' } as const;
  const one = prepareCard(ready, first, { ...zone, face: 'up' });
  for (const face of ['up', 'down'] as const) {
    const route = prepareCard(one, second, { ...zone, face });
    const result = runActivation(route, source, effect,
      question => question.kind === 'cards' ? select(first, second) : undefined, [{
        clauseKey: 'pick', phase: 'activation', status: 'applied', operations: [],
        choices: [{ kind: 'cards', choiceKey: 'materials', cards: [first, second] }],
      }]);
    verify(result, face === 'up' ? '合法' : '条件を満たさない');
    expect(route.state).toEqual(result.before);
  }
});

it('[C86.9807.search-on-normal-summon.r1] [C86.9807.search-on-normal-summon.r1.condition:2] [C86.9807.search-on-normal-summon.r1.activation] checks Sheratan’s recorded search pool', () => {
  const cid = 9807, ram = 12753;
  const added = valueOf(decodeCatalog(constellar));
  const definitions = { cards: [...new Map([...catalog.cards, ...zoodiac.cards, ...added.cards]
    .map(card => [card.konamiId, card])).values()],
    evidence: [...new Map([...catalog.evidence, ...zoodiac.evidence, ...added.evidence]
      .map(row => [row.id, row])).values()] };
  const effect = definitions.cards.find(card => card.konamiId === cid)!.effects.find(row =>
    row.effectKey === 'search-on-normal-summon')!;
  for (const [remaining, expected] of [
    [cid, '自動判定未対応'], [ram, '条件を満たさない'],
  ] as const) {
    const route = { ...scene([cid, 12753, 12749, 21421, 21469], [remaining]), catalog: definitions };
    const source = route.opening.hand[0].card.instanceId;
    const trigger = remaining === cid ? { source, effect: effect.effectKey } : undefined;
    const ready = play(route, { kind: 'procedure', procedure: 'normal' },
      { source, slot: 0, trigger });
    const result = runActivation(ready, source, effect);
    verify(result, expected);
    expect(ready.state).toEqual(result.before);
  }
});

it('[V85.Query.HiddenTarget] shares a card between predicates and names both uncertain selections (C12)', () => {
  const one = { zones: ['hand'], side: 'actor', konamiIds: [90001] } as const;
  const monster = { zones: ['hand'], side: 'actor', attributes: { kinds: ['monster'] } } as const;
  const effect = definition([], { conditions: [{ kind: 'all',
    conditions: [present(one), present(monster)] }] });
  const route = withEffects(scene([90001, 90002, 90003, 90004, 90004]), effect);
  const source = route.state.cards[0];
  expect(checkActivationConditions(route.state, route.catalog, effect, 'self', source, null))
    .toMatchObject({ kind: 'satisfied' });
  const link = activation(route.state, 'count', source).lifecycle.link;
  expect(selectResponseCards(route.state, one, 2, route.catalog, link))
    .toMatchObject({ ok: false, diagnostic: { code: 'activation-target-missing' } });
  const cards = route.state.cards.map((card, index) => index === 1 || index === 2
    ? { ...card, identity: { kind: 'anonymous' as const, attributes: {} } } : card);
  const state = { ...route.state, cards, identitySources: undefined,
    players: { ...route.state.players, self: { ...route.state.players.self, registeredDeck: null } } };
  const answer = selectResponseCards(state, one, 2, route.catalog, link);
  expect(answer).toMatchObject({ ok: false, status: '情報不足',
    diagnostic: { code: 'unnamed-cards' } });
  if (answer.ok || !answer.diagnostic.detail) throw Error('Expected the missing card IDs');
  expect(answer.diagnostic.detail.split('、')).toEqual(cards.slice(1, 3).map(card => card.instanceId));
  expect(answer.diagnostic.unnamedCardIds).toEqual(cards.slice(1, 3).map(card => card.instanceId));
  expect(answer.diagnostic.reason).toContain('「その他」2 枚');
  expect(answer.diagnostic.reason).not.toContain('instance:');
  expect(queryDeckPresence(state, 90103, route.catalog)).toEqual({ presence: 'absent' });
});

it('settles a downstream deck condition after a single copy-limited T53 assumption', () => {
  const effect = definition([findInDeck(namedDeckCard)], {
    conditions: [present(namedDeckCard, 2)],
  });
  const { ready, source } = namedSearchScene([90006], 'minimum');
  const route = withEffects(ready, effect);
  const before = runActivation(route, source, effect);
  verify(before, '情報不足');
  expect(route.state).toEqual(before.before);
  const slot = route.state.cards.find(card => card.location.zone === 'deck'
    && card.identity.kind === 'anonymous')!;
  const premise = { kind: 'assumeDeckIdentity', instanceId: slot.instanceId, konamiId: 90006,
    cardName: '上級', assumptions: [], evidenceIds: [] } as const;
  const assumed = assumeDeckIdentity(route.state, premise, route.catalog, '7')!;
  const after = runActivation({ ...route, state: assumed }, source, effect);
  verify(after, '合法');
  expect(assumed.players.self.remainingDeckCount).toBe(route.state.players.self.remainingDeckCount);
  expect(assumeDeckIdentity(assumed, premise, route.catalog, '7')).toBeUndefined();
});

it('discards an unnamed card without naming it and replays the next action', () => {
  const selector = { zones: ['hand'], side: 'actor' } as const;
  const cost = clause('discard', { kind: 'move', selector, to: 'graveyard', reason: 'discard',
    cause: 'cost' });
  const effect = definition([cost]);
  const route = withEffects(scene(undefined, [90006, 90008]), effect);
  const drawn = complete(fromSession(route), manual(route, [draw(route)]));
  const source = route.opening.hand[0].card.instanceId;
  const operation = { kind: 'move', card: { instanceId: drawId, location: hand },
    to: grave, reason: 'discard', cause: 'cost' } as const;
  const started = play(drawn.session, { kind: 'activation', source },
    { effect: effect.effectKey, cards: { discard: drawId }, timing: 'pass' });
  expect(started.nodes.at(-1)?.historical.judgment.status).toBe('合法');
  const following = play(started, { kind: 'resolution' });
  const replayed = following.nodes.slice(drawn.session.nodes.length)
    .reduce((state, { executable }) =>
      valueOf(applyNode(state, executable, following.catalog, 'replay')), drawn.session.state);
  expect(replayed).toEqual(following.state);
  expect(replayed.cards.find(card => card.instanceId === operation.card.instanceId))
    .toMatchObject({ identity: { kind: 'unresolved' }, location: grave });
});

it('keeps deck membership when shuffled and counts a redrawn card once', () => {
  const route = scene(undefined, [90006, 90008]);
  const [first, other] = route.opening.remaining.main;
  const original = first.instanceId;
  const drew = 'instance:draw-a', redrew = 'instance:draw-b';
  const deck = { zone: 'deck', player: 'self' } as const;
  const context = { nodeId: 'node:recorded-redraw', catalog: route.catalog, evaluator: '7' } as const;
  const firstDraw = valueOf(applyOperations(route.state, [{
    kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: drew,
      candidates: [original] }],
  }], context));
  const back = valueOf(applyOperations(firstDraw, [{
    kind: 'move', reason: 'return', cause: 'effect', card: { instanceId: drew, location: hand },
    to: deck,
  }, { kind: 'shuffle', player: 'self', outcome: 'unknown' }], context));
  expect(back.players.self.recordedDeckOrder).toMatchObject({ knownTop: [], knownBottom: [] });
  expect(queryDeckPresence(back, 90006, route.catalog)).toEqual({ presence: 'present' });
  expect(queryDeckPresence(back, 90006, route.catalog, 'self', 'self', undefined, [drew]))
    .toMatchObject({ presence: 'undetermined', diagnostic: { unnamedCardIds: [drew] } });
  const second = valueOf(applyOperations(back, [{
    kind: 'draw', player: 'self', results: [{ kind: 'unknown', resultId: redrew,
      candidates: [original] }],
  }], context));
  const decoded = valueOf(decodeGameState(JSON.parse(JSON.stringify(second))));
  expect(decoded.cards.find(card => card.instanceId === redrew)?.recordedAliases)
    .toEqual([redrew]);
  expect(decoded.retiredDeckResults).toEqual([drew]);
  expect(decoded.cards.find(card => card.instanceId === other.instanceId)?.location).toEqual(deck);
  const condition = present({ zones: ['hand', 'deck'], side: 'actor', konamiIds: [90006] }, 2);
  const effect = definition([], { conditions: [condition] });
  expect(checkActivationConditions(decoded, route.catalog, effect, 'self', decoded.cards[0], null))
    .toMatchObject({ kind: 'disproved' });
});
