import { expect, expectTypeOf, it } from 'vitest';
import { failAbsentDeckCard, nameDiagnosticCard, routeMessages } from '../../src/core';
import { failNode } from '../../src/core/history/historyMessages';
import { failDeckOperation, failOperation, failPlacement, failUnknownFact }
  from '../../src/core/operations/operationMessages';
import { failRoute } from '../../src/core/route/routeMessages';
import { draftProblem } from '../../src/moves/draftQuestions';
import { moveMessages, refuseMove } from '../../src/moves/moveMessages';
import { scene } from './scene';
import { checkReadableReason as checkReason } from './readableReason';

const historyCodes = [
  'deck-identity-invalid', 'hand-activation-placement', 'trap-hand-method-excluded', 'trap-hand-method-unknown',
  'description-needs-manual', 'description-processed', 'description-restriction',
  'description-placement', 'permission-condition-unmet', 'permission-condition-manual',
  'permission-zone-unknown', 'future-set-turn', 'set-slot-invalid', 'set-turn-invalid',
  'set-turn-unknown', 'response-source-invalid', 'grant-source-missing', 'manual-required',
  'monster-response-forbidden', 'response-priority-required', 'pendulum-zone-required',
  'manual-record-invalid', 'manual-clause-mismatch', 'turn-end-invalid',
  'usage-transition-invalid', 'usage-limit-reached', 'declaration-repeated',
  'target-occurrence-mismatch', 'target-occurrence-unknown', 'definition-pin-mismatch',
  'procedure-not-evaluated', 'binding-complete', 'binding-unsupported', 'definition-missing',
  'definition-ambiguous', 'clause-unbound', 'clause-missing', 'clause-repeated',
  'clause-choice-invalid', 'choice-not-recorded', 'clause-quantity-invalid',
  'clause-operation-invalid', 'effect-timing-invalid', 'assumption-invalid',
  'invalid-link-window', 'chain-cleanup-unbound', 'pass-actor-invalid', 'chain-cleanup-missing',
  'history-prefix-invalid', 'history-phase-invalid', 'window-mismatch', 'link-mismatch',
  'resolution-order-invalid', 'chain-close-invalid', 'trigger-order-invalid',
  'history-card-missing', 'source-mismatch', 'card-activation-face-up',
  'premise-card-invalid', 'premise-unsupported',
  'clause-phase-invalid', 'clause-outcome-invalid', 'activation-not-evaluated', 'clause-applied',
  'link-activation-negated', 'link-effect-negated', 'instance-effects-negated',
  'response-originals-refused',
] as const;
const operationCodes = [
  'deck-selection-unknown', 'deck-choice-origin-unknown', 'hand-selection-unknown', 'hand-choice-origin-unknown',
  'field-entry-unsupported', 'field-entry-record-mismatch', 'field-entry-missing',
  'restriction-violated', 'restriction-record-invalid', 'selector-fact-unknown',
  'selector-mismatch', 'declaration-name-replaced', 'reserved-summon-material',
  'reserved-hand-cost', 'reserved-hand-choice',
  'replacement-mismatch', 'replacement-not-evaluated', 'layout-history-unknown',
  'placement-selector-unknown', 'card-owner-unknown', 'pending-link-missing',
  'negated-card-disposal', 'negation-source-missing', 'deck-size-unknown', 'deck-count-invalid', 'shuffle-order-invalid',
  'deck-outcome-invalid', 'result-id-used', 'observation-invalid', 'observation-missing',
  'instance-not-in-origin', 'field-slot-invalid', 'field-slot-occupied',
  'field-occurrence-invalid', 'destination-owner-mismatch', 'location-unchanged',
  'normal-summon-exhausted', 'summon-location-invalid', 'summon-position-invalid', 'summon-material-invalid',
  'summon-limit-reached', 'summon-policy-violated', 'fusion-materials-mismatch',
  'life-point-payment-invalid', 'material-host-invalid', 'material-not-attached',
  'material-host-left', 'pendulum-must-enter-extra', 'extra-deck-destination-invalid',
  'pendulum-type-unknown', 'pendulum-scale-type-invalid', 'replacement-evidence-missing',
  'monster-treatment-unconfirmed', 'operation-unsupported', 'side-deck-in-duel',
  'return-destination-invalid', 'extra-deck-type-unknown', 'move-action-invalid', 'extra-deck-main-zone-invalid',
  'summon-materials-missing', 'summon-type-invalid', 'summon-type-unknown', 'summon-link-type-unknown',
  'material-host-type-invalid', 'material-host-type-unknown', 'duel-ended',
] as const;

const session = scene();
const card = session.state.cards[0];
const nodeId = 'node:move-12749';
const clauseKey = 'internal-clause-probe';
const path = ['nodes', nodeId, 'clauses', clauseKey] as const;

it('covers every history and operation diagnostic code', () => {
  expectTypeOf<typeof historyCodes[number]>().toEqualTypeOf<Parameters<typeof failNode>[0]>();
  expectTypeOf<typeof operationCodes[number]>().toEqualTypeOf<Parameters<typeof failOperation>[0]>();
});

it.each(historyCodes)('history reason %s keeps its record coordinates', code => {
  const detail = code === 'permission-zone-unknown' ? 'hand' : card.instanceId;
  for (const key of [clauseKey, undefined]) {
    const { diagnostic } = failNode(code, nodeId, path, detail, key);
    expect(diagnostic).toMatchObject({ code, nodeId, path, detail });
    checkReason(diagnostic);
    checkReason(nameDiagnosticCard(diagnostic, session.state, session.catalog));
  }
});

it.each(operationCodes)('operation reason %s keeps technical details out of the sentence', code => {
  function exercise() {
    if (code === 'deck-size-unknown' || code === 'shuffle-order-invalid') {
      return failDeckOperation(code, 'self', path);
    }
    if (code === 'selector-fact-unknown') return failUnknownFact(card.instanceId, 'level', path);
    if (code === 'field-slot-invalid') return failPlacement({ zone: 'monster', player: 'self',
      controller: 'self', occurrenceId: 'occurrence:move-12749', slot: 9, face: 'up', position: 'attack' });
    if (code === 'life-point-payment-invalid') return failOperation(code, '81 / 80', path);
    if (code === 'deck-count-invalid') return failOperation(code, '2', path);
    return failOperation(code, card.instanceId, path);
  }
  const { diagnostic } = exercise();
  expect(diagnostic.code).toBe(code);
  checkReason(diagnostic);
  checkReason(nameDiagnosticCard(diagnostic, session.state, session.catalog));
});

it('checks every route, composer, manual input and landing reason', () => {
  for (const [code, message] of Object.entries(routeMessages)) {
    if (code === 'attribute-premise') {
      checkReason({ code, reason: routeMessages[code](card.instanceId, '種類が魔法である', 'evidence:12749') });
    } else if (code === 'deck-identity-premise') {
      expect(routeMessages[code]('下級')).toBe('仮定:「その他」の 1 枚が下級');
    } else if (code === 'draw-correction-recheck') {
      for (const player of ['self', 'opponent'] as const) {
        checkReason({ code, reason: routeMessages[code](3, 2, player) });
      }
    } else if (typeof message === 'function') {
      checkReason(failRoute(code as Parameters<typeof failRoute>[0], path, nodeId, 'window:12749').diagnostic);
    } else if (code === 'landing-viewer-mismatch') checkReason({ code, reason: message });
  }
  for (const code of Object.keys(moveMessages.problems) as (keyof typeof moveMessages.problems)[]) {
    checkReason(refuseMove(code, path, '下級').diagnostic);
  }
  const frame = { session, state: session.state, operations: [], manual: {}, legend: { source: card, clauseKey } };
  for (const code of Object.keys(moveMessages.draftProblems) as (keyof typeof moveMessages.draftProblems)[]) {
    checkReason(draftProblem(frame, code));
  }
  for (const [code, reason] of Object.entries({ ...moveMessages.clauseReasons, ...moveMessages.checked })) {
    checkReason({ code, reason });
  }
  for (const reason of [moveMessages.deckSlotUnknown('その他'), failAbsentDeckCard('self', 90001, '下級').diagnostic.reason,
    moveMessages.deckRegistrationHint, moveMessages.manualClause, moveMessages.landingRecordInvalid]) {
    checkReason({ code: 'move', reason });
  }
});
