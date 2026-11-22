import { expect, it } from 'vitest';
import { applyOperations, createInitialState } from '../../src/core';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';
import { apply, context, expectFailure, graveyard, monster, move, openBoard, summon } from './helpers/reducerBoards';

function prepareOverlay() {
  const initial = openBoard();
  const base = initial.cards[0];
  const state = apply(initial, summon(base, monster(base), 'normal'));
  const [first, second] = state.cards.filter(card => card.location.zone === 'extra');
  const firstSlot = monster(first);
  const firstHost = { instanceId: first.instanceId, occurrenceId: firstSlot.occurrenceId };
  const underFirst = { zone: 'material', host: firstHost } as const;
  const overlay = summon(first, firstSlot, 'xyz', [{ card: state.cards[0], to: underFirst }]);
  return { state, base, first, second, firstHost, underFirst, overlay };
}

it('overlays in the vacated slot and attaches and detaches only under the recorded host', () => {
  const { state, base, first, second, firstHost, underFirst, overlay } = prepareOverlay();
  const secondSlot = monster(second, 1);
  const secondHost = { instanceId: second.instanceId, occurrenceId: secondSlot.occurrenceId };
  const result = apply(state, overlay, summon(second, secondSlot, 'special'));
  expect(result.cards[0].location).toEqual(underFirst);
  expect(result.cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(overlay.to);
  const attached = apply(result, { kind: 'attach', card: result.cards[2], host: firstHost });
  expect(attached.cards[2].location).toEqual(underFirst);
  const detach = { kind: 'detach', material: base.instanceId, host: firstHost, to: graveyard } as const;
  expectFailure(attached, [{ ...detach, host: secondHost }], 'material-not-attached');
  expectFailure(attached, [{ ...detach, host: { ...firstHost, occurrenceId: 'occurrence:old' } }], 'material-not-attached');
  expectFailure(attached, [{ kind: 'attach', card: attached.cards[1], host: { ...secondHost, occurrenceId: 'occurrence:old' } }],
    'material-host-invalid');
  const detached = apply(attached, detach, { ...detach, material: attached.cards[2].instanceId });
  expect(detached.cards[0].location).toEqual(graveyard);
  expect(detached.cards[2].location).toEqual(graveyard);
  expect(detached.cards).toHaveLength(state.cards.length);
});

it('transfers stacked materials to the new occurrence and rejects a stranded material', () => {
  const { state, first, second, overlay } = prepareOverlay();
  const stacked = apply(state, overlay);
  const hostCard = stacked.cards.find(card => card.instanceId === first.instanceId)!;
  const destroy = move(hostCard, graveyard, 'destroy', 'effect');
  expect(applyOperations(stacked, [destroy], context)).toMatchObject({
    ok: false, status: 'ルール上不可能', diagnostic: { code: 'material-host-left',
      detail: stacked.cards[0].instanceId, nodeId: context.nodeId, path: ['operations'] },
  });
  const cleared = apply(stacked, destroy, move(stacked.cards[0], graveyard, 'send', 'rule'));
  expect(cleared.cards[0].location).toEqual(graveyard);
  expect(cleared.cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(graveyard);
  const to = monster(second);
  const host = { instanceId: second.instanceId, occurrenceId: to.occurrenceId };
  const underNew = { zone: 'material', host } as const;
  const upgraded = apply(stacked, summon(second, to, 'xyz', [
    { card: hostCard, to: underNew }, { card: stacked.cards[0], to: underNew },
  ]));
  expect(upgraded.cards.filter(card => card.location.zone === 'material').map(card => card.location))
    .toEqual([underNew, underNew]);
});

it('rolls back paid materials when a later material or the summon destination fails', () => {
  const { state, second, overlay } = prepareOverlay();
  const material = overlay.materials[0];
  const duplicate = { ...overlay, materials: [material, material] };
  const diagnostic = expectFailure(state, [duplicate], 'summon-material-invalid');
  expect(diagnostic.path).toEqual(['operations', 0, 'materials', 1]);
  expectFailure(state, [{ ...overlay, materials: [{ ...material, to: graveyard }] }], 'summon-material-invalid');
  expectFailure(state, [{ ...overlay, materials: [material, { ...material, card: { ...second, location: graveyard } }] }],
    'instance-not-in-origin');
  const blocked = apply(state, summon(second, monster(second, 1), 'special'));
  expectFailure(blocked, [{ ...overlay, to: monster(overlay.card, 1) }], 'field-slot-occupied');
});

it('returns an Extra Deck monster face-down when a summon uses it as a returned material', () => {
  const { state, first, second } = prepareOverlay();
  const placement = monster(first, 1);
  const material = { instanceId: first.instanceId, location: placement };
  const catalog = { ...context.catalog, cards: context.catalog.cards.map(card =>
    card.konamiId === 90101 ? { ...card, attributes: { monsterTypes: ['fusion'] } } : card) };
  const result = applyOperations(state, [
    summon(first, placement, 'special'),
    summon(second, monster(second, 1), 'fusion', [{ card: material, to: first.location }]),
  ], { ...context, catalog });
  if (!result.ok) throw new Error(result.diagnostic.reason);
  expect(result.value.cards.find(card => card.instanceId === first.instanceId)?.location).toEqual(first.location);
});

it('replays the existing Zoodiac excerpt’s summon, overlay, detach and recruit records', () => {
  let board = createInitialState(zoodiacArchive.openings[0]);
  const kinds = [];
  for (const { executable } of zoodiacArchive.nodes) {
    const operations = executable.clauses.flatMap(clause => clause.operations);
    const result = applyOperations(board, operations, { ...context, nodeId: executable.id });
    if (!result.ok) throw new Error(result.diagnostic.reason);
    board = result.value;
    kinds.push(...operations.map(operation => operation.kind));
  }
  expect(kinds).toEqual(['summon', 'summon', 'detach', 'summon']);
  expect(board.cards.find(card => card.instanceId === 'instance:rat-a')?.location).toEqual(graveyard);
  expect(board.cards.find(card => card.instanceId === 'instance:rat-b')?.location)
    .toMatchObject({ zone: 'monster', slot: 1 });
  expect(board.cards.find(card => card.instanceId === 'instance:wildbow')?.location)
    .toMatchObject({ zone: 'monster', slot: 0 });
});
