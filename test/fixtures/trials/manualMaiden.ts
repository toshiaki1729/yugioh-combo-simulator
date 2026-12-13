import { expect } from 'vitest';
import { applyNode, getSummonFacts } from '../../../src/core';
import { commitBookAction, commitMoveDraft, openBookBranch, rejudgeBookRevision,
  undoBookAction, type BookEditor } from '../../../src/moves';
import { valueOf } from '../../core/helpers/branchRoute';
import { inspectAction, orderTriggers } from '../../moves/chainScene';
import { manualSummonDraft } from '../../moves/manualSummonProcedure';
import { instance } from '../../moves/routeChoices';
import { checkClosedWindow, checkTrialResponse } from '../../moves/trialResponses';
import { replayAction } from '../../rulesLedger/basicAuditScene';
import { activateMaidenTriggers } from './maiden';
import { ash, findCard, maiden, nervedo } from './trialBook';

function checkRecordedProcedure(before: BookEditor, next: BookEditor, destination: 'graveyard' | 'extra') {
  const { session } = next;
  const { catalog, state, nodes, opening } = session;
  const { executable, historical } = nodes.at(-1)!;
  expect(historical).toMatchObject({ labels: expect.arrayContaining(['手動処理']),
    judgment: { status: '自動判定未対応', finding: { code: 'description-processed' } } });
  expect(executable).toMatchObject({ lifecycle: { kind: 'procedure', description: { kind: 'playerDescribed' } },
    processing: { mode: 'manual' }, versions: { definitions: [] }, usageTransitions: [], premises: [] });
  expect(executable.fieldEntryDefinitions).toContainEqual(expect.objectContaining({
    konamiId: maiden, effectKey: 'fusion-materials' }));
  const source = findCard(next, maiden);
  const tribute = findCard(before, nervedo);
  const cost = opening.hand[1].card;
  expect(state.cards.find(row => row.instanceId === cost.instanceId)).toMatchObject({
    identity: cost.identity, location: { zone: 'graveyard' } });
  expect(source.location).toMatchObject({ zone: 'extraMonster', slot: 0, position: 'attack', face: 'up' });
  const to = destination === 'extra' ? { zone: 'extra', face: 'up' } : { zone: 'graveyard' };
  expect(findCard(next, nervedo).location).toMatchObject(to);
  expect(state.chain).toBeNull();
  expect(state.windowEvents).toMatchObject([
    { kind: 'move', method: 'discard', instanceId: cost.instanceId, from: { zone: 'hand' }, to: { zone: 'graveyard' } },
    { kind: 'move', method: 'release', instanceId: tribute.instanceId, from: tribute.location, to },
    { kind: 'summon', method: 'special', instanceId: source.instanceId, to: source.location },
  ]);
  const [, release, arrival] = state.windowEvents!;
  expect(release.group).not.toBe(arrival.group);
  const summon = executable.clauses.flatMap(row => row.operations).find(op => op.kind === 'summon')!;
  expect(getSummonFacts(summon, catalog, source.identity)).toEqual({
    isProperSummon: true, isFusionSummon: false,
    fusionMaterials: [{ instanceId: tribute.instanceId, location: tribute.location }],
  });
  expect(state.usages).toEqual([...before.session.state.usages, expect.objectContaining({
    subject: { scope: 'cardName', player: 'self', konamiId: maiden, policyKey: 'summon-once' },
    consumed: 1, reservations: [],
  })]);
  expect(valueOf(undoBookAction(next)).session.state).toEqual(before.session.state);
}

export function checkManualMaiden(editor: BookEditor, destination: 'graveyard' | 'extra') {
  const { session } = editor;
  const original = structuredClone(session.state);
  const source = instance(session, maiden);
  const tribute = instance(session, nervedo);
  const { request, answers } = manualSummonDraft(source, session.opening.hand[1].card.instanceId,
    tribute, destination);
  const remaining = [...answers];
  const action = inspectAction(session, request, () => remaining.shift());
  if (action.read.kind !== 'complete') throw Error(JSON.stringify(action.read.diagnostic));
  expect(action.questions.map(row => row.kind)).toEqual([
    'source', 'manualClause', 'moveReason', 'moveCause', 'operand',
    'manualClause', 'moveReason', 'moveCause', 'operand', 'destination',
    'manualClause', 'summonMethod', 'operand', 'materials', 'slot', 'position', 'manualClause', 'manualNotes',
  ]);
  const offered = action.read.optionalQuestion!.candidates.filter(row => row.effect);
  expect(offered.map(row => row.effect!.konamiId)).toContain(maiden);
  expect(offered.some(row => row.effect!.konamiId === nervedo)).toBe(destination === 'extra');
  const orders = destination === 'extra' ? [[maiden, nervedo], [nervedo, maiden]] : [[maiden]];
  for (const order of orders) {
    const ordered = orderTriggers(session, action, ...order.map(cid => instance(session, cid)));
    const next = valueOf(commitBookAction(editor, () => ({ ok: true, value: ordered })));
    expect(replayAction(session, ordered, 'commit')).toEqual(ordered.state);
    checkRecordedProcedure(editor, next, destination);
    const book = JSON.parse(JSON.stringify(next.book));
    const reopened = valueOf(openBookBranch(book, next.ref.id, session.catalog, session.getCard));
    expect(reopened.session.state).toEqual(ordered.state);
    checkRecordedProcedure(editor, reopened, destination);
    expect(valueOf(rejudgeBookRevision(book, next.ref, session.catalog)).manual).toContainEqual({
      nodeId: ordered.nodes.at(-1)!.executable.id, status: 'not-verifiable',
    });
    const active = activateMaidenTriggers(reopened, order);
    for (let index = session.actions.length; index < active.session.actions.length - 1; index++) {
      checkClosedWindow(active, index, [ash]);
    }
    checkTrialResponse(active, active.session.nodes.at(-1)!.executable.id, ash, order.at(-1) === nervedo ? 'Y' : 'N');
  }

  const { result, preview } = action.read;
  if (result.kind !== 'described') throw Error('Missing manual procedure');
  expect(preview.operations).toMatchObject([
    { kind: 'move', reason: 'discard', cause: 'cost' },
    { kind: 'move', reason: 'release', cause: 'cost' },
    { kind: 'summon', method: 'special', materials: [] },
  ]);
  const node = result.nodes.at(-1)!.executable;
  const [clause] = node.clauses;
  let state = session.state;
  for (const { executable } of result.nodes.slice(0, -1)) state = valueOf(applyNode(state, executable, session.catalog));
  const before = structuredClone(state);
  const described = { ...node, clauses: [{ ...clause, operations: preview.operations }] };
  const direct = applyNode(state, described, session.catalog, 'commit');
  expect(direct).toMatchObject({ ok: true, judgment: { status: '自動判定未対応' } });
  expect(valueOf(direct)).toEqual(preview.state);
  const omitted = { request, answers: [answers[0], ...answers.slice(5)] };
  const refused = commitMoveDraft(session, omitted);
  if (refused.kind !== 'refusal') throw Error('Missing discard accepted');
  const unpaid = { ...node, clauses: [{ ...clause, operations: preview.operations.slice(1) }] };
  expect(applyNode(state, unpaid, session.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: refused.diagnostic.code },
  });
  expect(state).toEqual(before);
  expect(session.state).toEqual(original);
}
