import { expect, it } from 'vitest';
import { applyNode, decodeCardDefinition, type CardDefinition, type ClauseOutcome,
  type LocatedCard } from '../../src/core';
import { commitMoveDraft, readMoveDraft, startRouteSession, type MoveDraft, type RouteSession } from '../../src/moves';
import { catalog, manualRecord, pass, placeBeast } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { clause } from '../core/helpers/historyNodes';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { faceUpExtra, graveyard, move, specify, summon } from '../core/helpers/reducerBoards';
import { academy, beast, burnish, fineMelt } from '../fixtures/routes/artmageScenario';
import { maiden, nervedo } from '../fixtures/trials/trialBook';
import { directNode, fieldMonster, prepareCard } from '../rulesLedger/activationAuditScene';
import { confirm, inspectAction } from './chainScene';
import { at, clause as entryClause, definition, select } from './draftScene';
import { manualSummonDraft } from './manualSummonProcedure';
import { instance } from './routeChoices';

const original = catalog.cards.find(card => card.konamiId === maiden)!;
type Operations = ClauseOutcome['operations'];

function openHand(target: CardDefinition, hand: number[]) {
  const deck = { ...fullDeck, mainTotal: hand.length, entries: {
    main: [...new Set(hand)].map(konamiId => ({ konamiId, copies: hand.filter(id => id === konamiId).length })),
    side: [],
    extra: [{ konamiId: target.konamiId, copies: 2 }],
  } };
  const { opening } = start(deck, specify(hand.map(konamiId => ({ kind: 'card', konamiId }))));
  const cards = catalog.cards.map(card => card === original ? target : card);
  return valueOf(startRouteSession(deck, opening, { ...catalog, cards }, () => undefined));
}

function prepare(target: CardDefinition = original) {
  const session = openHand(target, [burnish, nervedo, academy, fineMelt, beast]);
  return prepareCard(session, instance(session, nervedo), fieldMonster(0));
}

function locate(route: RouteSession, cid: number, copy = 1) {
  return at(route.state.cards.find(row => row.instanceId === instance(route, cid, copy))!);
}

function describe(route: RouteSession, source: LocatedCard, operations: Operations) {
  const base = directNode(route.state, { kind: 'procedure',
    description: { kind: 'playerDescribed', domain: 'procedure', source },
    opens: { kind: 'afterProcedure', id: 'window:procedure' } }, 'self');
  return manualRecord({ ...base, clauses: [clause('manual', 'procedure', ...operations)] }, []);
}

function checkSuccess(route: RouteSession, cid = maiden, copy = 1) {
  const source = locate(route, cid, copy);
  const discard = move(locate(route, burnish), graveyard, 'discard', 'cost');
  const release = move(locate(route, nervedo), faceUpExtra, 'release', 'cost');
  const arrival = summon(source, { zone: 'extraMonster', slot: 0, controller: 'self',
    face: 'up', position: 'attack', occurrenceId: 'occurrence:arrival' }, 'special');
  const node = describe(route, source, [discard, release, arrival]);
  const snapshot = structuredClone(node);
  const result = applyNode(route.state, node, route.catalog, 'commit');
  if (!result.ok) throw Error(JSON.stringify(result.diagnostic));
  expect(node).toEqual(snapshot);
  expect(result.judgment).toMatchObject({ status: '自動判定未対応', origin: 'manual' });
  expect(result.executable).toMatchObject({ processing: node.processing,
    versions: { definitions: [] }, usageTransitions: [], clauses: [{ choices: [] }] });
  expect(result.executable.clauses[0].effect).toBeUndefined();
  expect(result.executable.clauses[0].operations).toEqual([
    { ...discard, cause: 'rule' },
    { ...arrival, materials: [{ card: release.card, to: release.to }] },
  ]);
  expect(valueOf(applyNode(route.state, result.executable, route.catalog, 'replay'))).toEqual(result.value);
  const draft = manualSummonDraft(source.instanceId, discard.card.instanceId, release.card.instanceId, 'extra');
  const done = confirm(route, draft);
  expect(done.state.usages).toEqual(result.value.usages);
  expect(done.state.usages).toMatchObject([{ subject: { konamiId: cid }, consumed: 1 }]);
  return { source, discard, release, arrival, done };
}

function refuse(route: RouteSession, source: LocatedCard, operations: Operations,
  code: string, status?: string) {
  const node = describe(route, source, operations);
  const draft: MoveDraft = { request: { kind: 'manualProcedure', source: source.instanceId },
    answers: [{ kind: 'manual', status: 'applied', operations,
      notes: { playerChoice: 'Special Summon', evidenceNote: 'Procedure' } }] };
  const snapshot = structuredClone(route.state);
  const direct = applyNode(route.state, node, route.catalog, 'commit');
  expect(direct).toMatchObject({ ok: false, ...(status && { status }), diagnostic: { code } });
  expect(route.state).toEqual(snapshot);
  for (const check of [readMoveDraft, commitMoveDraft]) {
    const result = check(route, draft);
    expect(result).toMatchObject({ kind: 'refusal', diagnostic: {
      code, ...(status && { status }),
    } });
    expect(route.state).toEqual(snapshot);
  }
}

it('requires the described source, ordered payment and release before a manual Special Summon', () => {
  const route = prepare();
  const { source, discard, release, arrival } = checkSuccess(route);
  const wrongPayment = move(locate(route, fineMelt), graveyard, 'discard', 'cost');
  const lowLevel = move(locate(route, beast), graveyard, 'release', 'cost');
  const policy = 'summon-policy-violated';
  refuse(route, source, [arrival], policy);
  refuse(route, source, [release, arrival], policy);
  refuse(route, source, [discard, arrival], policy);
  refuse(route, source, [release, discard, arrival], policy);
  refuse(route, source, [{ ...discard, cause: 'effect' }, release, arrival], policy);
  refuse(route, source, [discard, { ...release, cause: 'effect' }, arrival], policy);
  refuse(route, locate(route, maiden, 2), [discard, release, arrival], policy);
  refuse(route, source, [discard, release, arrival, { kind: 'payLifePoints', amount: 100, player: 'self' }], policy);
  refuse(route, source, [wrongPayment, release, arrival], 'selector-mismatch');
  refuse(route, source, [discard, lowLevel, arrival], 'selector-mismatch');
  refuse(route, source, [discard, release, { ...arrival, method: 'fusion' }], 'summon-materials-missing');
});

it('checks the material name against the Graveyard after the discard', () => {
  const copy = JSON.parse(JSON.stringify(original));
  const procedure = copy.effects.find((effect: { effectKey: string }) => effect.effectKey === 'discard-and-release');
  procedure.clauses[0].action.selector.attributes = { kinds: ['monster'] };
  procedure.clauses[1].choices[0].selector.excludeNamesInOwnGraveyard = true;
  const route = openHand(valueOf(decodeCardDefinition(copy)), [nervedo, nervedo, fineMelt, burnish, academy]);
  const before = structuredClone(route.state);
  const source = locate(route, maiden);
  const release = move(locate(route, nervedo, 2), graveyard, 'release', 'cost');
  const arrival = summon(source, { zone: 'extraMonster', slot: 0, controller: 'self',
    face: 'up', position: 'attack', occurrenceId: 'occurrence:arrival' }, 'special');
  for (const payment of [fineMelt, nervedo]) {
    const discard = move(locate(route, payment), graveyard, 'discard', 'cost');
    const automatic = inspectAction(route, { kind: 'specialProcedure' }, question => {
      switch (question.kind) {
        case 'source': return select(source.instanceId);
        case 'operand': return select(discard.card.instanceId);
        case 'cards': return select(release.card.instanceId);
        case 'slot': return select('extraMonster/false/0');
        case 'position': return select('attack');
      }
    });
    const draft = manualSummonDraft(source.instanceId, discard.card.instanceId, release.card.instanceId, 'graveyard');
    const preview = readMoveDraft(route, { ...draft, answers: draft.answers.slice(0, -2) });
    const committed = commitMoveDraft(route, draft);
    const node = describe(route, source, [discard, release, arrival]);
    const direct = applyNode(route.state, node, route.catalog, 'commit');
    if (payment === nervedo) {
      const diagnostic = { code: 'selector-mismatch' };
      expect(automatic.read).toMatchObject({ kind: 'refusal', diagnostic });
      expect.soft(preview).toMatchObject({ kind: 'refusal', diagnostic });
      expect.soft(committed).toMatchObject({ kind: 'refusal', diagnostic });
      expect.soft(direct).toMatchObject({ ok: false, diagnostic });
    } else {
      expect(automatic.read.kind).toBe('complete');
      expect(preview).toMatchObject({ kind: 'question', question: { kind: 'manualClause' } });
      expect(committed.kind).toBe('complete');
      expect(direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
    }
    expect(route.state).toEqual(before);
  }
});

it('accepts the release as a summon material exactly once', () => {
  const route = prepare();
  const { source, discard, release, arrival, done } = checkSuccess(route);
  const withMaterial = { ...arrival, materials: [{ card: release.card, to: release.to }] };
  const direct = describe(route, source, [discard, withMaterial]);
  const separate = describe(route, source, [discard, release, arrival]);
  expect(applyNode(route.state, direct, route.catalog, 'commit'))
    .toEqual(applyNode(route.state, separate, route.catalog, 'commit'));
  const answers = [select('move'), select('discard'), select('cost'), select(discard.card.instanceId),
    select('summon'), select('special'), select(source.instanceId), select(release.card.instanceId),
    select('extraMonster/false/0'), select('attack'), select('extra'), select('finish'),
    { kind: 'notes', notes: { playerChoice: 'Special Summon', evidenceNote: 'Procedure' } }] as const;
  expect(confirm(route, { request: { kind: 'manualProcedure', source: source.instanceId }, answers }).state)
    .toEqual(done.state);
  refuse(route, source, [discard, release, withMaterial], 'summon-policy-violated');
});

it('checks the release destination, summon position, Extra Monster Zone and revival', () => {
  const route = prepare();
  const { source, discard, release, arrival } = checkSuccess(route);
  refuse(route, source, [discard, { ...release, to: graveyard }, arrival], 'pendulum-must-enter-extra');
  refuse(route, source, [discard, release, { ...arrival,
    to: { ...fieldMonster(0), face: 'down', position: 'defense' } }], 'summon-policy-violated');
  const occupied = prepareCard(route, instance(route, maiden, 2),
    { zone: 'extraMonster', slot: 1, controller: 'self', face: 'up', position: 'attack',
      occurrenceId: 'occurrence:occupied' });
  refuse(occupied, source, [discard, release, arrival], 'summon-location-invalid');
  const revival = prepareCard(route, source.instanceId, graveyard);
  const fromGraveyard = locate(revival, maiden);
  refuse(revival, fromGraveyard, [discard, release, summon(fromGraveyard, fieldMonster(0), 'special')],
    'selector-mismatch');
});

it.each([
  { fact: 'Level', attributes: { level: undefined }, code: 'selector-fact-unknown' },
  { fact: 'Pendulum type', attributes: { monsterTypes: ['effect'], hasCompleteMonsterTypes: false },
    code: 'pendulum-type-unknown' },
])('requires the $fact of the released monster on the recorded board', ({ attributes, code }) => {
  const route = prepare();
  const { source, discard, release, arrival } = checkSuccess(route);
  const cards = route.catalog.cards.map(card => card.konamiId === nervedo
    ? { ...card, attributes: { ...card.attributes, ...attributes } } : card);
  refuse({ ...route, catalog: { ...route.catalog, cards } }, source, [discard, release, arrival],
    code, '情報不足');
});

it('shares the summon limit between two copies after a manual summon', () => {
  const route = prepare();
  const first = manualSummonDraft(instance(route, maiden), instance(route, academy),
    instance(route, fineMelt), 'graveyard', 'monster/self/1');
  const summoned = confirm(route, first);
  const used = { ...summoned, state: pass(summoned.state) };
  const control = { ...used, state: { ...used.state, usages: [] } };
  const { source, discard, release, arrival } = checkSuccess(control, maiden, 2);
  refuse(used, source, [discard, release, arrival], 'summon-limit-reached');
});

function reassign(minLevel = 7) {
  const keys = new Map<string | number, string | number>([
    [maiden, 90094], ['fusion-materials', 'recipe'], ['discard-and-release', 'self-summon'],
    ['tribute', 'material'], ['discard', 'payment'], ['special-summon', 'arrival'],
    ['summon-once', 'limit'],
  ]);
  const copy = JSON.parse(JSON.stringify(original), (key, value) => {
    if (key === 'minLevel') return minLevel;
    return key === 'reason' ? value : keys.get(value) ?? value;
  });
  return valueOf(decodeCardDefinition(copy));
}

it('recognizes reassigned keys and CID and enforces the Beast restriction on non-Fusion Monsters', () => {
  const target = reassign();
  for (const isFusion of [true, false]) {
    const route = prepare(isFusion ? target : { ...target,
      attributes: { ...target.attributes, monsterTypes: ['synchro'] } });
    const { source, discard, release, arrival, done } = checkSuccess(route, target.konamiId);
    expect(done.state.usages[0].subject).toMatchObject({ policyKey: 'limit' });
    if (isFusion) refuse(prepare(reassign(11)), source, [discard, release, arrival], 'selector-mismatch');
    const locked = { ...route, state: placeBeast(route.state, locate(route, beast), 1) };
    if (isFusion) checkSuccess(locked, target.konamiId);
    else refuse(locked, source, [discard, release, arrival], 'restriction-violated');
  }
});

it.each(['choice', 'usage'])('still requires the field-entry %s after recognizing the procedure', binding => {
  const target = reassign();
  const { source, discard, release, arrival } = checkSuccess(prepare(target), target.konamiId);
  const lock = { key: 'lock', starts: 'fieldEntry', duration: 'whileFaceUp', action: 'summon',
    forbidden: { side: 'actor', zones: ['extra'] } } as const;
  const entry = definition([entryClause('entry', { kind: 'restrict', restriction: lock }, {
    phase: 'procedure', choices: binding === 'choice'
      ? [{ key: 'choose', kind: 'option', optionKeys: ['one', 'two'] }] : [],
  })], { konamiId: target.konamiId, timing: { opportunity: 'continuous', phases: ['main1'] },
    usage: binding === 'usage' ? [{ key: 'once', scope: 'cardName', limit: 1, period: 'turn',
      reserveAt: 'procedure', consumeOn: 'use' }] : [] });
  const blocked = prepare({ ...target, effects: [...target.effects, entry] });
  refuse(blocked, source, [discard, release, arrival], 'field-entry-missing');
});
