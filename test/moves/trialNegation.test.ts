import { expect, it } from 'vitest';
import handTraps from '../../data/catalog/hand-traps.json';
import { applyNode, decodeCatalog, decodeGameState, introduceHandCard, type ActiveRestriction,
  type ExecutableNode } from '../../src/core';
import type { RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { veiler } from '../fixtures/trials/trialBook';
import { drawOne, prepareIgnition } from '../rulesLedger/activationApplicabilityScene';
import { activation, expectDirectRefusal, expectDraftRefusal, fieldMonster, prepareCard,
  resolution } from '../rulesLedger/activationAuditScene';
import { replayAction } from '../rulesLedger/basicAuditScene';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, hand, select, selectorChoice, withEffects } from './draftScene';

function prepareVeiler(ready: RouteSession) {
  const traps = valueOf(decodeCatalog(handTraps));
  const catalog = { cards: [...ready.catalog.cards, ...traps.cards],
    evidence: [...ready.catalog.evidence, ...traps.evidence] };
  const window = { kind: 'afterProcedure', id: 'window:prepared-summon' } as const;
  const state = { ...ready.state, window };
  const issuer = { instanceId: 'instance:veiler', location: { zone: 'hand', player: 'opponent' } } as const;
  expect(introduceHandCard(state, { ...issuer, owner: 'opponent',
    identity: { kind: 'known', konamiId: veiler } }, catalog)).toBeUndefined();
  return { route: { ...ready, catalog, state }, issuer, actor: 'opponent' as const };
}

function prepareSynthetic({ ready, effect }: ReturnType<typeof prepareIgnition>) {
  const instanceId = ready.opening.hand[1].card.instanceId;
  const selector = { side: 'actor', zones: ['monster'], face: 'up', forEffectNegation: true } as const;
  const negate = definition([
    clause('select', { kind: 'choose' }, { choices: [{
      ...selectorChoice('target', selector), kind: 'targets',
    }] }),
    clause('negate', { kind: 'negateInstance', selector, duration: 'endOfTurn',
      resetsWhenFaceDown: true }, { phase: 'resolution', subjectChoice: 'target' }),
  ], { konamiId: 90006, activationContract: { obligation: 'optional', evidenceIds: ['evidence'],
    requirement: { kind: 'process', clauseKey: 'negate',
      binding: { kind: 'target', clauseKey: 'select', choiceKey: 'target' } } } });
  const issuer = { instanceId, location: fieldMonster(1) };
  const route = prepareCard(withEffects(ready, effect, negate), issuer.instanceId, issuer.location);
  return { route, issuer, actor: 'self' as const };
}

type Negator = 'veiler' | 'synthetic';

function preparePaidFieldEffect(negator: Negator, cost = clause('payment', { kind: 'move', selector: hand,
  reason: 'discard', cause: 'cost', to: 'graveyard' })) {
  const scene = prepareIgnition([
    cost, drawOne,
  ], { usage: [{ key: 'once', scope: 'cardName', period: 'turn', limit: 1,
    reserveAt: 'activation', consumeOn: 'use' }] });
  const { ready, source } = scene;
  const payment = ready.opening.hand[2].card.instanceId;
  const { route, issuer, actor } = negator === 'veiler' ? prepareVeiler(ready) : prepareSynthetic(scene);
  const start = confirm(route, inspectAction(route, { ...activation, actor, source: issuer.instanceId },
    question => question.kind === 'targets' ? select(source) : undefined).draft);
  if (negator === 'veiler') {
    expect(start.nodes.at(-1)!.executable.clauses[0].operations).toMatchObject([{
      kind: 'move', card: issuer, cause: 'cost', reason: 'send', to: { zone: 'graveyard', player: 'opponent' },
    }]);
  }
  const negated = confirm(start, inspectAction(start, resolution).draft);
  expect(replayAction(route, negated)).toEqual(negated.state);
  const startsAt = negated.nodes.at(-2)!.executable.id;
  const provenance = { source: issuer, startsAt };
  expect(negated.state.negatedEffects).toEqual([{ ...provenance, duration: 'endOfTurn',
    turn: negated.state.turn, resetsWhenFaceDown: true,
    ...(negator === 'veiler' && { negatesPendingAfterDeparture: true }),
    occurrence: { instanceId: source, occurrenceId: fieldMonster(0).occurrenceId } }]);
  expect(valueOf(decodeGameState(negated.state))).toEqual(negated.state);
  return { negated, source, payment, provenance };
}

function checkPaidFieldEffect(negator: Negator) {
  const scene = preparePaidFieldEffect(negator);
  const { negated, source, payment, provenance } = scene;
  const request = { ...activation, source };
  const active = confirm(negated, inspectAction(negated, request,
    question => question.kind === 'operand' ? select(payment) : undefined).draft);
  const [pass, activate] = active.nodes.slice(negated.nodes.length).map(row => row.executable);
  const { catalog } = active;
  const before = valueOf(applyNode(negated.state, pass, catalog));
  const accepted = applyNode(before, activate, catalog);
  expect(accepted).toMatchObject({ ok: true, judgment: { status: '合法' } });
  expect(valueOf(accepted)).toEqual(active.state);
  expect(active.state.chain?.links).toMatchObject([{ status: 'pending', link: {
    source: { instanceId: source }, committedAt: activate.id } }]);
  expect(activate.clauses[0].operations).toMatchObject([{ kind: 'move', cause: 'cost',
    reason: 'discard', card: { instanceId: payment } }]);
  expect(activate.usageTransitions.map(row => row.transition)).toEqual(['reserve', 'consume']);
  const closed = confirm(active, inspectAction(active, resolution).draft);
  const [passLink, resolve] = closed.nodes.slice(active.nodes.length).map(row => row.executable);
  const passed = valueOf(applyNode(active.state, passLink, catalog));
  expect(applyNode(passed, resolve, catalog)).toMatchObject({ ok: true, resolution: 'instanceNegated',
    judgment: { checkedStates: [{ kind: 'negation', startsAt: provenance.startsAt }] },
    clauses: [{ status: 'skipped', operations: [] }] });
  expect(replayAction(active, closed, 'replay')).toEqual(closed.state);
  expect(closed.state.cards.find(card => card.instanceId === payment)?.location.zone).toBe('graveyard');
  expect(closed.state.players.self.remainingDeckCount).toBe(1);
  expect(closed.state.usages).toMatchObject([{ consumed: 1, reservations: [] }]);
  checkProhibitedActivation(scene, pass, activate);
}

function checkProhibitedActivation({ negated, source, provenance }: ReturnType<typeof preparePaidFieldEffect>,
  pass: ExecutableNode, activate: ExecutableNode) {
  const { catalog } = negated;
  const restriction: ActiveRestriction = { ...provenance, id: 'restriction:lock', player: 'self',
    definition: { key: 'lock', action: 'activate', forbidden: { side: 'actor', zones: ['monster'] },
      starts: 'application', duration: 'endOfTurn' } };
  const blocked = { ...negated, state: { ...negated.state, restrictions: [restriction] } };
  const attempt = inspectAction(blocked, { ...activation, source });
  expect(attempt.questions.map(question => question.kind)).toEqual(['effect']);
  expectDraftRefusal(blocked, attempt.draft, 'restriction-violated');
  const afterPass = valueOf(applyNode(blocked.state, pass, catalog));
  expect(applyNode(afterPass, activate, catalog)).toMatchObject({ ok: false,
    judgment: { checkedStates: [{ kind: 'restriction', id: restriction.id, startsAt: restriction.startsAt }] } });
  expectDirectRefusal({ ...blocked, state: afterPass }, activate, 'restriction-violated');
}

function checkSelfRelease(negator: Negator) {
  const scene = preparePaidFieldEffect(negator, clause('release', {
    kind: 'move', reason: 'release', cause: 'cost', to: 'graveyard',
    selector: { side: 'actor', zones: ['monster'], relation: 'effectSource' },
  }));
  const { negated, source, provenance } = scene;
  const active = confirm(negated, inspectAction(negated, { ...activation, source },
    question => question.kind === 'operand' ? select(source) : undefined).draft);
  const [pass, activate] = active.nodes.slice(negated.nodes.length).map(row => row.executable);
  const { catalog } = active;
  const before = valueOf(applyNode(negated.state, pass, catalog));
  const accepted = applyNode(before, activate, catalog);
  expect(valueOf(accepted)).toEqual(active.state);
  expect(active.state.cards.find(card => card.instanceId === source)?.location.zone).toBe('graveyard');
  expect(active.state.negatedEffects).toEqual([]);
  const restored = valueOf(decodeGameState(JSON.parse(JSON.stringify(active.state))));
  expect(restored).toEqual(active.state);
  const closed = confirm(active, inspectAction(active, resolution).draft);
  const [passLink, resolve] = closed.nodes.slice(active.nodes.length).map(row => row.executable);
  const passed = valueOf(applyNode(restored, passLink, catalog));
  const result = applyNode(passed, resolve, catalog);
  expect(result).toMatchObject({ ok: true, resolution: 'instanceNegated',
    clauses: [{ status: 'skipped', operations: [] }] });
  const checkedStates = [{ kind: 'negation', occurrenceId: fieldMonster(0).occurrenceId,
    startsAt: provenance.startsAt }];
  expect.soft(accepted).toMatchObject({ judgment: { checkedStates } });
  expect.soft(result).toMatchObject({ judgment: { checkedStates } });
  expect(active.nodes.at(-1)!.historical.judgment.checkedStates).toEqual(checkedStates);
  expect(closed.nodes.at(-2)!.historical.judgment.checkedStates).toEqual(checkedStates);
  expect(closed.state.departedNegatedOccurrences).toBeUndefined();
  expect(replayAction(negated, closed, 'replay')).toEqual(closed.state);
  checkProhibitedActivation(scene, pass, activate);
}

it('T1-R02 T3-R04 Paid field effect under synthetic targeted negation pays and uses its limit [P25]',
  () => checkPaidFieldEffect('synthetic'));
it('T1-R02 carries the same negation start through a self-release cost and resolution [P25]',
  () => checkSelfRelease('synthetic'));
it('T3-R04 Veiler permits a later activation, discard and usage but negates the draw',
  () => checkPaidFieldEffect('veiler'));
it('T3-R04 Veiler still negates the field effect when its own activation cost releases the monster',
  () => checkSelfRelease('veiler'));
