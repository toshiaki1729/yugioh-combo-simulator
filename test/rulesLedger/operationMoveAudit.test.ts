import { expect, it } from 'vitest';
import { checkMoveRules, type FieldPlacement, type GameState, type RecordedOperation } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { activation } from '../core/helpers/historyNodes';
import { faceUpExtra, graveyard, hand, move } from '../core/helpers/reducerBoards';
import { at } from '../moves/draftScene';
import { monster, scene } from '../moves/scene';
import type { MoveReason } from '../../src/core';
import { addToHandRedirectOrigins, causes, moveReasonRules, zones } from './moveReasonDomain';
import {
  assertMovePreviews, expectedMoveReason, moveCellLabel, paperMoveFinding, previewCell, readMoveCell,
} from './moveReasonEvidence';
import { operationFrame, preview } from './operationAuditScene';

const field: FieldPlacement = { ...monster(0), controller: 'self', position: 'attack', face: 'up',
  occurrenceId: 'occurrence:operation-move' };
const scale = { zone: 'spellTrap', slot: 0, player: 'self', controller: 'self', face: 'up',
  position: 'pendulum', occurrenceId: field.occurrenceId } as const;
const anonymous = { kind: 'anonymous', attributes: {} } as const;
const xyz = { kind: 'known', konamiId: 90103 } as const;
const pendulum = { kind: 'known', konamiId: 90008 } as const;
const downExtra = { ...faceUpExtra, face: 'down' } as const;

it('checks accepted origins and destinations for each intrinsic move reason [V83.moveRules.checkMoveRules.failOperation.1]', () => {
  const { catalog } = scene();
  const reasons = Object.keys(moveReasonRules) as MoveReason[];
  let checked = 0;
  const findings = new Map<string, number>();
  const mismatches: string[] = [];
  for (const reason of reasons) {
    for (const from of zones) {
      for (const to of zones) {
        for (const cause of causes) {
          const cell = { reason, from, to, cause };
          const finding = paperMoveFinding(cell);
          if (finding) {
            findings.set(finding, (findings.get(finding) ?? 0) + 1);
            continue;
          }
          const expected = expectedMoveReason(cell);
          checked++;
          const diagnostic = readMoveCell(cell, catalog);
          const matches = expected === 'admitted' ? diagnostic?.code !== 'move-action-invalid'
            : diagnostic?.code === expected && diagnostic.status === 'ルール上不可能';
          if (!matches) mismatches.push(`${moveCellLabel(cell)}: ${expected}; ${diagnostic?.code ?? 'accepted'}`);
        }
      }
    }
  }
  expect(mismatches.length, mismatches.slice(0, 10).join('\n')).toBe(0);
  expect(Object.fromEntries(findings)).toEqual({
    'F-T112-MOVE-TRIBUTE-ZONES': 45,
    'F-T112-MOVE-RETURN-ZONE-AUTHORITY': 20,
    'F-T112-MOVE-EX-DESTRUCTION-AUTHORITY': 30,
    'F-T112-MOVE-ADD-TO-HAND-EXTRA-REDIRECT': 20,
  });
  expect(checked).toBe(14_465);
  assertMovePreviews();
});

it.fails.each([
  ['fieldSpellUp', 'graveyard'],
  ['fieldSpellDown', 'graveyard'],
  ['pendulum', 'extraUp'],
] as const)('refuses an ordinary Tribute from %s to %s (F-T112-MOVE-TRIBUTE-ZONES)', (from, to) => {
  const { result } = previewCell({ reason: 'release', from, to, cause: 'cost' });
  expect(result).toMatchObject({ ok: false, status: 'ルール上不可能' });
});

it.fails.each(addToHandRedirectOrigins)(
  'redirects addToHand from %s to the face-down Extra Deck (F-T112-MOVE-ADD-TO-HAND-EXTRA-REDIRECT)',
  from => {
    const { result, target } = previewCell({ reason: 'addToHand', from, to: 'extraDown', cause: 'effect' }, xyz);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.value.cards[0].location).toEqual(target);
  },
);

it('classifies the move reason and Pendulum placement against the recorded origin [V83.moveRules.checkMoveRules.failOperation.1] [V83.moveRules.checkMoveRules.failOperation.10] [V83.moveRules.checkMoveRules.failOperation.3] [V83.moveRules.checkMoveRules.wrapper.S48ac8a60e6241650]', () => {
  const route = scene();
  const source = route.state.cards[0];
  const check = (identity: typeof source.identity, to: typeof scale | typeof faceUpExtra,
    cause: 'effect' | 'rule' = 'effect') => checkMoveRules({ ...source, identity }, to, 'place', route.catalog, cause);
  expect(check(pendulum, scale)).toBeUndefined();
  expect(check(pendulum, faceUpExtra)).toBeUndefined();
  expect(check(pendulum, faceUpExtra, 'rule')).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'move-action-invalid' } });
  for (const to of [scale, faceUpExtra]) {
    expect(check(anonymous, to)).toMatchObject({ status: '情報不足', diagnostic: { code: 'pendulum-type-unknown' } });
  }
  expect(check(source.identity, scale)).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'pendulum-scale-type-invalid' } });
  expect(check(source.identity, faceUpExtra)).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'extra-deck-destination-invalid' } });
});

it('requires an Extra Deck monster to return face-down and preserves unknown source facts [V83.moveRules.checkMoveRules.failOperation.4] [V83.moveRules.checkMoveRules.failOperation.5] [V83.moveRules.checkMoveRules.wrapper.S48ac8a60e6241650] [V83.moveRules.checkMoveRules.failOperation.6]', () => {
  const route = scene();
  const source = { ...route.state.cards[0], identity: xyz, location: field };
  const evaluate = (card: typeof route.state.cards[number], to: typeof hand | typeof downExtra | typeof faceUpExtra,
    reason: 'return' | 'material') => checkMoveRules(card, to, reason, route.catalog, 'effect');
  expect(evaluate(source, downExtra, 'return')).toBeUndefined();
  expect(evaluate(source, downExtra, 'material')).toBeUndefined();
  for (const to of [hand, faceUpExtra]) {
    expect(evaluate(source, to, 'return')).toMatchObject({ status: 'ルール上不可能',
      diagnostic: { code: 'return-destination-invalid' } });
  }
  expect(evaluate({ ...source, identity: anonymous }, hand, 'return')).toMatchObject({ status: '情報不足',
    diagnostic: { code: 'extra-deck-type-unknown' } });
  expect(evaluate({ ...source, identity: anonymous }, downExtra, 'material')).toMatchObject({ status: '情報不足',
    diagnostic: { code: 'extra-deck-type-unknown' } });
});

it('requires a field Pendulum card sent toward the graveyard to enter the face-up Extra Deck [V83.moveRules.checkMoveRules.failOperation.11] [V83.moveRules.checkMoveRules.failOperation.2] [V83.moveRules.checkMoveRules.failOperation.12] [V83.moveRules.checkMoveRules.failOperation.7] [V83.moveRules.checkMoveRules.wrapper.S48ac8a60e6241650]', () => {
  const route = scene();
  const source = { ...route.state.cards[0], location: field };
  const check = (card: typeof route.state.cards[number], to: typeof graveyard | typeof faceUpExtra) =>
    checkMoveRules(card, to, 'send', route.catalog, 'effect');
  expect(check({ ...source, identity: pendulum }, faceUpExtra)).toBeUndefined();
  expect(check({ ...source, identity: pendulum }, graveyard)).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'pendulum-must-enter-extra' } });
  expect(check({ ...source, identity: anonymous }, graveyard)).toMatchObject({ status: '情報不足',
    diagnostic: { code: 'pendulum-type-unknown' } });
  expect(check(source, graveyard)).toBeUndefined();
  expect(check(source, faceUpExtra)).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'extra-deck-destination-invalid' } });
  expect(check({ ...source, location: hand, identity: pendulum }, graveyard)).toBeUndefined();
  expect(check({ ...source, location: hand, identity: pendulum }, faceUpExtra)).toMatchObject({
    status: 'ルール上不可能', diagnostic: { code: 'extra-deck-destination-invalid' } });
});

it('rejects a stale origin, side-deck access, unchanged location and a foreign graveyard [V83.relocateCard.relocateCard.failOperation.1] [V83.relocateCard.relocateCard.failOperation.2] [V83.relocateCard.relocateCard.failOperation.3] [V83.relocateCard.relocateCard.failOperation.5] [V83.relocateCard.commitLocation.wrapper.S381b1e1cc26b68d3] [V83.deckObservations.selectLocatedInstance.wrapper.S4f44dfe9800bb663] [V83.relocateCard.relocateCard.failOperation.4]', () => {
  const { state } = scene();
  const source = state.cards[0];
  const cost = move(source, graveyard, 'discard', 'cost');
  const paid = valueOf(preview(state, [cost]));
  expect(paid.cards[0].location).toEqual(graveyard);
  const side = { zone: 'side', player: 'self' } as const;
  const cases: [GameState, RecordedOperation, string][] = [
    [state, { ...cost, card: { ...cost.card, location: graveyard } }, 'instance-not-in-origin'],
    [state, { ...cost, to: side }, 'side-deck-in-duel'],
    [paid, move(paid.cards[0], graveyard, 'send', 'effect'), 'location-unchanged'],
    [state, { ...cost, to: { ...graveyard, player: 'opponent' } }, 'destination-owner-mismatch'],
  ];
  for (const [board, operation, code] of cases) {
    expect(preview(board, [operation])).toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code } });
  }
  const banished = { ...source, location: { zone: 'banished', face: 'down', player: null } as const,
    owner: null, identity: anonymous };
  const target = { ...state, cards: [banished, ...state.cards.slice(1)] };
  expect(preview(target, [move(banished, graveyard, 'send', 'effect')])).toMatchObject({ ok: false,
    status: '情報不足', diagnostic: { code: 'card-owner-unknown' } });
});

it('requires the same field occurrence and prohibits reusing an occurrence that left [V83.relocateCard.checkPlacement.wrapper.S942de8bc03876c50] [V83.relocateCard.checkPlacement.failOperation.2]', () => {
  const { state } = scene();
  const source = state.cards[0];
  const summon = { kind: 'summon', card: at(source), method: 'normal', materials: [], to: field } as const;
  const onField = valueOf(preview(state, [summon]));
  const change = move(onField.cards[0], { ...field, position: 'defense' }, 'place', 'effect');
  expect(valueOf(preview(onField, [change])).cards[0].location).toEqual(change.to);
  expect(preview(onField, [{ ...change, to: { ...change.to, occurrenceId: 'occurrence:incorrect' } }]))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'field-occurrence-invalid' } });
  const departed = valueOf(preview(onField, [move(onField.cards[0], graveyard, 'destroy', 'effect')]));
  const returned = { ...summon, card: at(departed.cards[0]), method: 'special' } as const;
  expect(preview(departed, [returned])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'field-occurrence-invalid' } });
  const fresh = { ...field, occurrenceId: 'occurrence:new' } as const;
  expect(valueOf(preview(departed, [{ ...returned, to: fresh }])).cards[0].location).toEqual(fresh);
});

function withNegatedActivation() {
  const { state } = scene();
  const trap = state.cards[3];
  const location = { ...scale, position: 'spellTrap' } as const;
  const { lifecycle } = activation(state, 'negation', trap);
  const source = { ...trap, location };
  const board: GameState = { ...state, cards: state.cards.map(card => card === trap ? source : card),
    chain: { id: lifecycle.link.chainId, links: [{ link: lifecycle.link, status: 'pending',
      activationPlacement: location }] } };
  const negate = { kind: 'negateActivation', linkId: lifecycle.link.id } as const;
  const negated = valueOf(preview(board, [negate]));
  return { source, board, negated, negate, occurrence: { instanceId: source.instanceId,
    occurrenceId: location.occurrenceId } };
}

it('marks negation only on a pending link and on the matching face-up occurrence [V83.negatedCardActivation.applyLinkNegation.wrapper.S56bf0215a9c9620e] [V83.negatedCardActivation.applyLinkNegation.failOperation.1] [V83.applyOperations.applyInstanceNegation.wrapper.S70e5dc2c9ec0ac9d] [V83.applyOperations.applyInstanceNegation.failOperation.1] [V83.applyOperations.applyInstanceNegation.failOperation.2]', () => {
  const { board, negated, negate, occurrence, source } = withNegatedActivation();
  expect(negated.chain?.links[0]).toMatchObject({ status: 'activationNegated',
    cleanupSource: occurrence, disposalNode: operationFrame.nodeId });
  expect(preview(negated, [negate])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'pending-link-missing', path: ['operations', 0, 'linkId'] } });
  const instance = { kind: 'negateInstance', duration: 'endOfTurn', occurrence } as const;
  expect(valueOf(preview(board, [instance])).negatedEffects).toEqual([
    { duration: 'endOfTurn', occurrence, turn: board.turn, source: at(source),
      startsAt: operationFrame.nodeId },
  ]);
  expect(preview(board, [{ ...instance, occurrence: { ...occurrence, occurrenceId: 'occurrence:missing' } }]))
    .toMatchObject({ ok: false, status: 'ルール上不可能', diagnostic: { code: 'negation-source-missing' } });
  expect(preview(negated, [instance])).toMatchObject({ ok: false, status: 'ルール上不可能',
    diagnostic: { code: 'negated-card-disposal', path: ['operations', 0, 'occurrence'] } });
});

it('allows the negating operation and chain-close disposal only at their own milestone [V83.negatedCardActivation.checkDisposalOperation.wrapper.Sa37437cf3f7bff4b] [V83.negatedCardActivation.checkDisposalOperation.failOperation.1] [V83.moveRules.checkMoveRules.failOperation.9] [V83.moveRules.checkMoveRules.failOperation.8] [V83.moveRules.checkMoveRules.wrapper.S48ac8a60e6241650]', () => {
  const { source, board, negated, negate } = withNegatedActivation();
  const destroy = move(source, graveyard, 'destroy', 'effect');
  expect(valueOf(preview(board, [destroy], { nodeId: 'node:lower' })).cards[3].location).toEqual(graveyard);
  expect(valueOf(preview(negated, [destroy])).cards[3].location).toEqual(graveyard);
  expect(preview(negated, [destroy], { nodeId: 'node:lower' })).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'negated-card-disposal' } });
  const historic = valueOf(preview(board, [negate], { evaluator: '5' }));
  expect(historic.chain?.links[0]).not.toHaveProperty('disposalNode');
  expect(preview(historic, [destroy], { evaluator: '5', nodeId: 'node:lower' }).ok).toBe(true);
  const cleanup = move(source, graveyard, 'send', 'rule');
  expect(preview(negated, [cleanup], { phase: 'chainClose' })).toMatchObject({ ok: false,
    status: 'ルール上不可能', diagnostic: { code: 'negated-card-disposal' } });
  const chain = negated.chain!;
  const closed = { ...negated, chain: { ...chain, links: chain.links.map(entry => ({ ...entry, status: 'resolved' as const })) } };
  expect(valueOf(preview(closed, [cleanup], { phase: 'chainClose' })).cards[3].location).toEqual(graveyard);
  const check = (to: typeof graveyard | typeof faceUpExtra, reason: 'send' | 'destroy', cause: 'rule' | 'effect') =>
    checkMoveRules(source, to, reason, operationFrame.catalog, cause, undefined, negated);
  expect(check(graveyard, 'send', 'rule')).toBeUndefined();
  expect(check(graveyard, 'destroy', 'effect')).toBeUndefined();
  expect(check(graveyard, 'send', 'effect')).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'negated-card-disposal' } });
  expect(check(faceUpExtra, 'send', 'rule')).toMatchObject({ status: 'ルール上不可能',
    diagnostic: { code: 'extra-deck-destination-invalid' } });
});
