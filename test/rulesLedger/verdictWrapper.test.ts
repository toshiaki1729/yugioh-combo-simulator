import { expect, it, vi } from 'vitest';
import { applyNode, applyOperation, createRouteArchive, getArchivedLanding, projectLanding,
  queryResponseEligibility, readArchive, replayBranch } from '../../src/core';
import * as reservation from '../../src/core/operations/moveRules';
import { listHandDiscardPayments } from '../../src/core/history/responseSelection';
import { enterRoute, catalog, valueOf, writeArchive } from '../core/helpers/branchRoute';
import { clause, definition, hand as handSelector, reference, select, withEffects } from '../moves/draftScene';
import { scene } from '../moves/scene';
import { activationDraft, directActivation } from './activationAuditScene';
import { commitBareProcedure, commitMoveDraft, projectBoard } from '../../src/moves';
import { bareDraft, directBareSummon, extraDown, field, id, main, prepare, summon } from './summonAuditScene';

it('[V83.board.projectBoard.checkReservedInstance.Sbab1db6c8e257863] marks only the reserved hand copy in the board projection', () => {
  const route = scene([90001, 90002, 90002, 90003, 90004], [], [1]);
  const [, reserved, available] = route.opening.hand.map(row => row.card.instanceId);
  const before = structuredClone(route.state);
  expect(projectBoard(route).zones.hand).toEqual(expect.arrayContaining([
    expect.objectContaining({ instanceId: reserved, use: 'reserved' }),
    expect.objectContaining({ instanceId: available, use: 'available' }),
  ]));
  expect(route.state).toEqual(before);
});

it('[V83.moveRules.checkReservedInstance.failOperation.1] refuses a reserved individual and a slot whose possible individuals are all reserved', () => {
  const { state } = scene();
  const [slot, first, second] = state.cards.map(card => card.instanceId);
  const cards = state.cards.map(card => card.instanceId === slot ? { ...card, possibleInstances: {
    actual: [first, second], self: [first, second], opponent: [first, second],
  } } : card);
  const before = structuredClone(state);
  for (const code of ['reserved-hand-choice', 'reserved-hand-cost', 'reserved-summon-material'] as const) {
    expect(reservation.checkReservedInstance({ ...state, cards, reserved: [first] }, slot, [], code))
      .toBeUndefined();
    for (const reserved of [[slot], [first, second]]) {
      expect(reservation.checkReservedInstance({ ...state, cards, reserved }, slot, ['card'], code))
        .toMatchObject({ ok: false, status: '条件を満たさない', diagnostic: { code, path: ['card'], detail: slot } });
    }
  }
  expect(state).toEqual(before);
});

it('[V83.archiveSharedLandings.archiveSharedLandings.failRoute.S358815f8bc336fc5] refuses the missing viewer during archive creation [V83.checkArchiveIndex.checkDependencies.failRoute.S81d614aa725b127a]', () => {
  const { route, entries } = enterRoute();
  const opponent = { ...route.branch, revision: 'other', landingViewer: 'opponent' as const };
  const landing = projectLanding(route, route.branch, catalog, 'self');
  const nodes = entries.nodes.map(record => ({ ...record, historical: { ...record.historical, landing } }));
  const complete = nodes.map(record => ({ ...record, historical: { ...record.historical,
    alternateLanding: projectLanding(route, route.branch, catalog, 'opponent'),
  } }));
  expect(createRouteArchive(route.branch, { ...entries, nodes: complete }, [opponent]).ok).toBe(true);
  const diagnostic = { code: 'landing-projection-missing', nodeId: route.branch.tip,
    path: ['branches', 1, 'landingViewer'] };
  const input = { ...entries, nodes };
  const before = structuredClone(input);
  expect(createRouteArchive(route.branch, input, [opponent])).toMatchObject({ ok: false, diagnostic });
  const shared = writeArchive(route.branch, input, [{ ...opponent, landingViewer: 'self' }]);
  const invalid = { ...shared, branches: [route.branch, opponent] };
  const snapshot = structuredClone(invalid);
  const read = valueOf(readArchive(invalid));
  expect(read.diagnostics).toEqual([expect.objectContaining(diagnostic)]);
  expect(read.nodes.map(record => valueOf(record.executable))).toEqual(route.path);
  const baseline = valueOf(replayBranch(read, route.branch, catalog));
  const alternate = valueOf(replayBranch(read, opponent, catalog));
  expect(baseline.path).toEqual(route.path);
  expect(alternate.path).toEqual(route.path);
  expect(alternate.state).toEqual(baseline.state);
  const view = valueOf(read.nodes[0].historical);
  expect(getArchivedLanding(view, route.branch)?.cards).toEqual(landing.cards);
  expect(getArchivedLanding(view, opponent)).toBeUndefined();
  expect(input).toEqual(before);
  expect(invalid).toEqual(snapshot);
});

it('[V83.moveRules.checkReservedCost.checkReservedInstance.Sde376567a4a3995d] checks a reserved material before applying the clause [V83.applySummon.applySummon.checkReservedInstance.Sb241ddef776b774d]', () => {
  const session = prepare({ name: 'target', types: ['xyz'], rank: 4, location: extraDown },
    { name: 'left', types: ['normal'], level: 4, location: field('left', main(0)) },
    { name: 'right', types: ['normal'], level: 4, location: field('right', main(1)) });
  const operation = summon(session, 'xyz', main(2), ['left', 'right']);
  expect(bareDraft(session, operation).kind).toBe('complete');
  const prepared = { ...session, state: { ...session.state, reserved: [id('right')] } };
  const before = structuredClone(prepared.state);
  expect(directBareSummon(prepared, operation)).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'reserved-summon-material', detail: id('right'),
      path: ['clauses', 0, 'operations', 0, 'materials', 1, 'card'] },
  });
  expect(bareDraft(prepared, operation).kind).toBe('refusal');
  // applyNode の前置検査を通さない操作試算でも、召喚の素材側で止めます。
  const operationDraft = structuredClone(prepared.state);
  expect(applyOperation(operationDraft, operation, session.catalog, undefined, {
    nodeId: 'node:reserved-material', actor: 'self', phase: 'procedure',
  })).toMatchObject({ status: '条件を満たさない',
    diagnostic: { code: 'reserved-summon-material', detail: id('right'),
      path: ['materials', 1, 'card'] },
  });
  expect(prepared.state).toEqual(before);
});

it('[V83.moveRules.checkReservedCost.checkReservedInstance.S6142c4faa29ef04b] distinguishes an identical reserved hand cost from an available one', () => {
  const cost = clause('cost', { kind: 'move', reason: 'discard', cause: 'cost',
    selector: { ...handSelector, konamiIds: [90002] }, to: 'graveyard' });
  const effect = definition([cost]);
  const route = withEffects(scene([90001, 90002, 90002, 90003, 90004], [], [1]), effect);
  const [source, reserved, free] = route.opening.hand.map(entry => entry.card.instanceId);
  const draft = activationDraft(route, source, 'self',
    question => question.kind === 'operand' ? select(free) : undefined);
  const result = commitMoveDraft(route, draft);
  if (result.kind !== 'complete') throw new Error('Expected the unreserved cost to commit');
  const activation = result.session.nodes[0].executable;
  const costOperation = activation.clauses[0].operations[0];
  if (costOperation.kind !== 'move') throw new Error('Expected a discard cost');
  const before = structuredClone(route.state);
  const wrong = { ...activation, clauses: [{ ...activation.clauses[0], operations: [
    { ...costOperation, card: { ...costOperation.card, instanceId: reserved } },
  ] }] };
  expect(applyNode(route.state, wrong, route.catalog)).toMatchObject({ ok: false, status: '条件を満たさない',
    diagnostic: { code: 'reserved-hand-cost', detail: reserved, path: ['clauses', 0, 'operations', 0, 'card'] },
  });
  expect(route.state).toEqual(before);
});

it('[V83.responseSelection.listResponseCandidates.checkReservedInstance.Sa57b3112144a14ef] filters a reserved discard in the response query before picking the available copy', () => {
  const cost = clause('pay', { kind: 'move', reason: 'discard', cause: 'cost',
    selector: { ...handSelector, konamiIds: [90002] }, to: 'graveyard' });
  const effect = definition([cost], { timing: { phases: ['main1'], opportunity: 'response' } });
  const route = withEffects(scene([90001, 90002, 90002, 90003, 90004], [], [1]), effect);
  const [source, reserved, free, trap] = route.opening.hand.map(entry => entry.card.instanceId);
  const ready = valueOf(commitBareProcedure(route, { kind: 'spellTrapSet', card: trap,
    destination: { zone: 'spellTrap', player: 'self', slot: 0 },
  }));
  const node = directActivation(ready.state, source, effect);
  if (node.lifecycle.kind !== 'activate') throw new Error('Expected an activation');
  const before = structuredClone(ready.state);
  const check = vi.spyOn(reservation, 'checkReservedInstance');
  const query = queryResponseEligibility(ready.state, ready.state.window!, reference(effect),
    ready.catalog, { player: 'self', source: node.lifecycle.link.source });
  const refusal = check.mock.calls.findIndex(([, card, , code]) =>
    card === reserved && code === 'reserved-hand-cost');
  const refusalResult = check.mock.results[refusal]?.value;
  check.mockRestore();
  expect(refusal).toBeGreaterThanOrEqual(0);
  expect(refusalResult).toMatchObject({ status: '条件を満たさない',
    diagnostic: { code: 'reserved-hand-cost', detail: reserved } });
  expect(query).toMatchObject({ kind: 'can', facts: { clauses: [
    { operations: [{ card: { instanceId: free } }] },
  ] } });
  expect(ready.state).toEqual(before);

  const unreserved = { ...ready.state, reserved: [] };
  const unreservedBefore = structuredClone(unreserved);
  const { link } = node.lifecycle;
  expect(listHandDiscardPayments(unreserved, cost, ready.catalog, link)).toMatchObject({
    ok: true, cards: [{ instanceId: reserved }, { instanceId: free }],
  });
  // 盤面はそのままに、この箇所で読む予約の診断だけを差し替えます。
  const filter = vi.spyOn(reservation, 'checkReservedInstance').mockImplementation(
    (state, card, _path, code) => state === unreserved && card === reserved
      && code === 'reserved-hand-cost' ? refusalResult : undefined,
  );
  const payments = listHandDiscardPayments(unreserved, cost, ready.catalog, link);
  filter.mockRestore();
  expect(payments).toMatchObject({ ok: true, cards: [{ instanceId: free }] });
  expect(unreserved).toEqual(unreservedBefore);
});
