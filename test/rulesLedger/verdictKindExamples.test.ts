import { startBinding } from '../../src/core/history/bindClauses';
import { expect, it } from 'vitest';
import { applyNode, type ExecutableNode } from '../../src/core';
import type { OperationFailure } from '../../src/core/operations/operationMessages';
import { listLegalResponses } from '../../src/core/history/responseBoard';
import { checkMoveRules, checkReservedCost, checkReservedHandChoice, checkReservedInstance }
  from '../../src/core/operations/moveRules';
import { readBoolean, readString } from '../../src/core/decoding/decoder';
import { projectBoard } from '../../src/moves';
import { getVerdictKindOwner } from '../../scripts/checkVerdictHandoff.mjs';
import { advance, catalog, enterRoute, passWindow, resolveDraw } from '../core/helpers/branchRoute';
import { definition, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { getUnauthorizedProcedures } from './verdictProcedureScene';
import ledger from './ledger.json';
import examples from './verdictKindExamples.json';
import reconciliation from './verdictT74Reconciliation.json';

const archivedReservationRows = [
  'V83.moveRules.checkReservedCost.checkReservedInstance.Sde376567a4a3995d',
  'V83.moveRules.checkReservedCost.checkReservedInstance.S6142c4faa29ef04b',
  'V83.moveRules.checkReservedHandChoice.checkReservedInstance.S8120dca6a7a0052d',
  'V83.moveRules.checkReservedInstance.wrapper.Sde7e6416f915a21a',
] as const satisfies readonly (keyof typeof reconciliation.replacements)[];
const reservationCitations = new Map<string, string>(archivedReservationRows.map(
  id => [reconciliation.replacements[id], id]));

function worked(title: string, group: string, run: () => void) {
  const rows = examples.filter(k => k.id.split('.')[1] === group
    || (group === 'reservation' && k.id.startsWith('K83.board.')));
  const ids = [...new Set(rows.map(k => {
    const id = k.callRow ?? k.decisionRow;
    return reservationCitations.get(id) ?? id;
  }))];
  it(title + ' ' + ids.map(id => `[${id}]`).join(' '), run);
}

function outcome(id: string) {
  const item = examples.find(row => row.id === 'K83.' + id);
  if (!item) throw new Error('Missing kind: ' + id);
  return item.outcome;
}

function expectRefusal(id: string, actual: OperationFailure | undefined) {
  expect(actual?.ok).toBe(false);
  expect(outcome(id)).toEqual({ channel: 'operation', disposition: 'refused',
    code: actual?.diagnostic.code, status: actual?.status });
}

worked('keeps both replacement evidence failures at their distinct calls and checks the unique match', 'replacement', () => {
  const base = scene();
  const card = base.state.cards.find(row => row.location.zone === 'hand')!;
  const effect = definition([], { timing: { phases: ['main1'], opportunity: 'continuous' },
    discardReplacement: { to: 'banished', face: 'up', evidenceId: 'example' } });
  const replacedBy = { cause: 'effect', evidenceId: 'example' } as const;
  const to = { zone: 'banished', player: 'self', face: 'up' } as const;
  const one = { ...withEffects(base, effect).catalog, evidence: catalog.evidence };
  const two = { ...withEffects(base, effect, { ...effect, effectKey: 'second' }).catalog,
    evidence: catalog.evidence };
  expect(checkMoveRules(card, to, 'discard', one, 'cost', replacedBy)).toBeUndefined();
  expectRefusal('replacement.move', checkMoveRules(card, to, 'banish', one, 'cost', replacedBy));
  expect(outcome('replacement.clear')).toEqual({ channel: 'operation', disposition: 'empty' });
  const missing = checkMoveRules(card, to, 'discard', one, 'cost', { ...replacedBy, evidenceId: 'absent' });
  const ambiguous = checkMoveRules(card, to, 'discard', two, 'cost', replacedBy);
  expectRefusal('replacement.missing', missing);
  expectRefusal('replacement.ambiguous', ambiguous);
  expect(missing?.diagnostic.path).toEqual(['replacedBy', 'evidenceId']);
  expect(ambiguous?.diagnostic.path).toEqual(['replacedBy']);
  expectRefusal('replacement.destination', checkMoveRules(card, { ...to, face: 'down' }, 'discard',
    one, 'cost', replacedBy));
});

worked('distinguishes the three case-specific reservation refusals, the empty check and board display', 'reservation', () => {
  const { route, controls } = getUnauthorizedProcedures();
  const [first, second] = route.opening.hand.map(row => row.card.instanceId);
  const card = route.state.cards.find(row => row.instanceId === first)!;
  const state = { ...route.state, reserved: [first] };
  const graveyard = { zone: 'graveyard', player: 'self' } as const;
  const summon = controls.normal.clauses[0].operations[0];
  if (summon.kind !== 'summon') throw new Error('Expected summon');
  expectRefusal('reservation.material', checkReservedCost(state, {
    ...summon, materials: [{ card, to: graveyard }] }));
  expectRefusal('reservation.cost', checkReservedCost(state, { kind: 'move', reason: 'discard',
    cause: 'cost', card, to: graveyard }));
  expectRefusal('reservation.choice', checkReservedHandChoice(state, card, '7', []));
  expect(checkReservedInstance(state, second, [], 'reserved-hand-choice')).toBeUndefined();
  expect(outcome('reservation.clear')).toEqual({ channel: 'reservation', disposition: 'empty' });
  const hand = projectBoard({ ...route, state }).zones.hand;
  for (const [id, key] of [[first, 'board.reserved'], [second, 'board.available']]) {
    expect(outcome(key)).toEqual({ channel: 'board.use', disposition: hand.find(row => row.instanceId === id)?.use });
  }
});

worked('checks the disposition and exposed diagnostic of three refusal paths through listLegalResponses', 'response', () => {
  const { state } = enterRoute().route;
  const window = state.window!;
  const link = state.chain!.links[0].link;
  const source = { ...link.source, instanceId: 'instance:missing-source' } as const;
  for (const [id, requested, candidate] of [
    ['window', { ...window, id: 'window:other' }, link],
    ['source', window, { ...link, source }],
    ['definition', window, link],
  ] as const) {
    const result = listLegalResponses(state, requested, candidate, undefined, catalog, state).next();
    if (!result.done || result.value.ok) throw new Error('Expected refusal: ' + id);
    expect(outcome('response.' + id)).toEqual({ channel: 'trial', disposition: result.value.kind,
      code: result.value.diagnostic.code });
    expect(result.value).not.toHaveProperty('status');
    expect(result.value.missingFacts.map(row => row.code)).toEqual(
      result.value.kind === 'cannot' ? [] : [result.value.diagnostic.code]);
  }
});

worked('decodes a string and rejects a reachable malformed input without assigning a play status', 'string', () => {
  expect(readBoolean(false)).toEqual({ ok: true, value: false });
  expect(readBoolean('false')).toMatchObject({ ok: false, diagnostic: { code: 'invalid-boolean' } });
  const value = readString('7', ['rules']);
  const invalid = readString(7, ['rules']);
  expect(value).toEqual({ ok: true, value: '7' });
  expect(outcome('string.value')).toEqual({ channel: 'decode', disposition: 'value' });
  expect(invalid).toMatchObject({ ok: false, diagnostic: { path: ['rules'] } });
  expect(invalid).not.toHaveProperty('status');
  expect(outcome('string.invalid')).toEqual({ channel: 'decode', disposition: 'refused',
    code: !invalid.ok && invalid.diagnostic.code });
});

worked('keeps both administrative operations apart from an unchecked successful player move', 'binding', () => {
  const { route } = enterRoute();
  const closed = resolveDraw(route);
  let prefix = route;
  for (const node of closed.path.slice(route.path.length)) {
    if (node.lifecycle.kind === 'pass' || node.lifecycle.kind === 'closeChain') {
      expectAdministrative(node, prefix, node.lifecycle.kind === 'pass' ? null : 'afterChain');
    }
    prefix = advance(prefix, node);
  }
  expect(passWindow(route).path.at(-1)?.lifecycle.kind).toBe('pass');
  expect(closed.path.at(-1)?.lifecycle.kind).toBe('closeChain');
  function expectAdministrative(node: ExecutableNode, previous: typeof route, window: 'afterChain' | null) {
    const def = definition([], { timing: { opportunity: 'continuous', phases: ['main1'] } });
    const pinned = { ...node, versions: { ...node.versions, definitions: [def] } };
    const definitions = { ...catalog, cards: catalog.cards.map(card => card.konamiId === def.konamiId
      ? { ...card, effects: [...card.effects, def] } : card) };
    // 空ではない束縛を渡すと、第 2 の空の戻り値は第 1 の代わりにならない。
    expect(startBinding(previous.state, pinned, definitions).groups.size).toBe(1);
    const applied = applyNode(previous.state, pinned, definitions);
    expect(applied.ok && (applied.value.window?.kind ?? null)).toBe(window);
    expect(applied).not.toHaveProperty('judgment');
    expect(outcome('binding.administrative')).toEqual({ channel: 'commit', disposition: 'administrative' });
  }
  const { route: prepared, nodes } = getUnauthorizedProcedures();
  const applied = applyNode(prepared.state, nodes.freeSpecial, prepared.catalog);
  expect(applied.ok).toBe(true);
  expect(applied).not.toHaveProperty('judgment');
  expect(outcome('binding.unchecked')).toEqual({ channel: 'commit', disposition: 'unchecked' });
});

it('assigns the nearest deciding file and follows both board kinds to the original classified assertion', () => {
  const rows = new Map(ledger.rows.map(row => [row.id, row]));
  expect(new Set(examples.map(kind => kind.id)).size).toBe(18);
  for (const example of examples) {
    const decision = rows.get(example.decisionRow)!;
    const call = example.callRow ? rows.get(example.callRow)! : undefined;
    expect(decision.role).toBe('origin');
    if (example.callRow) expect(call?.role).toBe('origin');
    const file = (location: string) => location.split('#')[0];
    expect(getVerdictKindOwner(file(decision.locations[0]), call && file(call.locations[0]))).toBe(example.owner);
    for (const id of example.deciderRows ?? []) expect(rows.get(id)?.role).toBe('decider');
    if (example.id.startsWith('K83.board.')) {
      expect(example.suppliedCode).toBe('reserved-hand-choice');
      expect(getVerdictKindOwner(file(decision.locations[0]))).toBe('T112');
      expect(example.owner).toBe('T117');
      const { row, file: testFile, title } = example.evidence!;
      expect(row).toBe(call!.id);
      expect(call!.scope).toBe('in');
      expect(rows.get(row)?.tests).toContainEqual({ file: testFile, title });
    }
  }
});
