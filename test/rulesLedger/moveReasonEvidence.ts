import { checkMoveRules, type CardInstance, type Catalog, type GameState, type Location } from '../../src/core';
import { expect } from 'vitest';
import { move } from '../core/helpers/reducerBoards';
import { scene } from '../moves/scene';
import { preview } from './operationAuditScene';
import { isPermittedByReason, locations, type MoveCell, type ZoneCase } from './moveReasonDomain';

const fieldSpell = (zone: ZoneCase) => locations[zone].zone === 'fieldSpell';
const onField = (zone: ZoneCase) => 'occurrenceId' in locations[zone];
const banished = (zone: ZoneCase) => locations[zone].zone === 'banished';

export function paperMoveFinding(cell: MoveCell) {
  const { reason, from, to } = cell;
  const graveyardOrExtra = to === 'graveyard' || locations[to].zone === 'extra';
  // 行き先の別の検査で拒否されても、この移動元を理由の検査で許可する根拠にはしない。
  if (reason === 'release' && (fieldSpell(from) || from === 'pendulum') && graveyardOrExtra) {
    return 'F-T112-MOVE-TRIBUTE-ZONES';
  }
  if (reason === 'return' && banished(from) && (to === 'fieldSpellDown' || to === 'pendulum')) {
    return 'F-T112-MOVE-RETURN-ZONE-AUTHORITY';
  }
  if (reason === 'destroy' && locations[from].zone === 'extra' && graveyardOrExtra) {
    return 'F-T112-MOVE-EX-DESTRUCTION-AUTHORITY';
  }
  if (reason === 'addToHand' && to === 'extraDown' && isPermittedByReason(cell)) {
    return 'F-T112-MOVE-ADD-TO-HAND-EXTRA-REDIRECT';
  }
}

export function expectedMoveReason(cell: MoveCell) {
  const { reason, from, to } = cell;
  if (from === 'side' || to === 'side') return 'side-deck-in-duel';

  // 一時除外からＥＸモンスターゾーンへは戻らない（Q&A 20754）。理由の検査より先に拒否する。
  if (reason === 'return' && banished(from) && locations[to].zone === 'extraMonster') {
    return 'move-action-invalid';
  }
  if (reason === 'return' && to === 'extraUp') return 'return-destination-invalid';

  // B13。場のＰカードを墓地へ送る処理では表側ＥＸデッキに置く。
  if (reason === 'release' || reason === 'destroy') {
    const eligibleOrigin = isPermittedByReason({ ...cell, to: 'graveyard' });
    if (eligibleOrigin && (to === 'extraDown' || (to === 'extraUp' && !isPermittedByReason(cell)))) {
      return from === 'pendulum' ? 'pendulum-must-enter-extra' : 'extra-deck-destination-invalid';
    }
  }
  if (to === 'extraUp' && !onField(from) && (reason === 'send' || reason === 'material')) {
    return 'extra-deck-destination-invalid';
  }
  return isPermittedByReason(cell) ? 'admitted' : 'move-action-invalid';
}

export function moveCellLabel({ reason, from, to, cause }: MoveCell): string {
  return `${reason} (${cause ?? 'unspecified'}): ${from} → ${to}`;
}

const fixtureIdentity = (from: ZoneCase): CardInstance['identity'] => ({
  kind: 'known',
  konamiId: fieldSpell(from) ? 90004 : from === 'pendulum' || from === 'extraUp' ? 90008
    : from === 'extraDown' ? 90103 : 90001,
});

export function readMoveCell(cell: MoveCell, catalog: Catalog) {
  const { from, to, reason, cause } = cell;
  if (from === 'side' || to === 'side' || (reason === 'return' && banished(from) && locations[to].zone === 'extraMonster')) {
    return previewCell(cell).failure;
  }
  const failure = checkMoveRules({
    instanceId: 'instance:audit', location: locations[from], identity: fixtureIdentity(from),
  }, locations[to], reason, catalog, cause);
  return failure && { ...failure.diagnostic, status: failure.status };
}

function sourceLocation(from: ZoneCase, state: GameState): Location {
  if (from === 'material') {
    return { zone: 'material', host: { instanceId: state.cards[1].instanceId, occurrenceId: 'occurrence:host' } };
  }
  return locations[from];
}

/** 領域を変える試算用に、登場と素材の重ね先をそろえる。 */
export function previewCell(cell: MoveCell, identity = fixtureIdentity(cell.from)) {
  const { state, catalog } = scene();
  const source = { ...state.cards[0], location: sourceLocation(cell.from, state),
    identity };
  const target = sourceLocation(cell.to, state);
  const host = { ...state.cards[1],
    location: { ...locations.mainUp, slot: 1, occurrenceId: 'occurrence:host' } as const,
    identity: { kind: 'known', konamiId: 90103 } as const };
  const board = { ...state, cards: [source, host, ...state.cards.slice(2)] };
  const result = preview(board, [move(source, target, cell.reason, cell.cause ?? 'effect')], { catalog });
  return { result, target, failure: result.ok ? undefined : { ...result.diagnostic, status: result.status } };
}

export function assertMovePreviews() {
  // Q&A 20745、真竜導士マジェスティＭ、亜空間物質回送装置の補足。
  const accepted = [
    ['release', 'sharedUp', 'graveyard'],
    ['release', 'spellTrapUp', 'graveyard'],
    ['release', 'spellTrapDown', 'graveyard'],
    ['destroy', 'sharedUp', 'graveyard'],
    ['destroy', 'fieldSpellUp', 'graveyard'],
    ['destroy', 'fieldSpellDown', 'graveyard'],
    ['return', 'banishedUp', 'spellTrapUp'],
  ] as const;
  for (const [reason, from, to] of accepted) {
    const cell = { reason, from, to, cause: 'effect' } as const;
    const { result, target } = previewCell(cell);
    expect(result, moveCellLabel(cell)).toMatchObject({ ok: true });
    if (result.ok) expect(result.value.cards[0].location, moveCellLabel(cell)).toEqual(target);
  }

  // 聖騎士と聖剣の巨城の次のスタンバイフェイズの帰還（公式補足・Q&A 23241）。フィールドゾーンが空の事例。
  const fieldSpellReturn = { reason: 'return', from: 'banishedUp', to: 'fieldSpellUp', cause: 'effect' } as const;
  const { result, target } = previewCell(fieldSpellReturn, fixtureIdentity('fieldSpellUp'));
  expect(result).toMatchObject({ ok: true });
  if (result.ok) expect(result.value.cards[0].location).toEqual(target);

  const refused = [
    ['release', 'banishedUp', 'graveyard'],
    ['destroy', 'graveyard', 'banishedUp'],
    ['send', 'mainUp', 'banishedUp'],
    ['place', 'spellTrapUp', 'mainUp'],
    ['return', 'hand', 'graveyard'],
  ] as const;
  for (const [reason, from, to] of refused) {
    const cell = { reason, from, to, cause: 'effect' } as const;
    expect(previewCell(cell).result, moveCellLabel(cell)).toMatchObject({ ok: false,
      status: 'ルール上不可能', diagnostic: { code: 'move-action-invalid', path: ['operations', 0] } });
  }
}
