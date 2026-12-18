import { expect, it } from 'vitest';
import { recheckRevision, rejudgeBranch } from '../../src/core';
import { catalog, enterRoute, passWindow, readSaved, saveNode, valueOf } from './helpers/branchRoute';

it.each([
  [true, '自動判定未対応', 'move-not-evaluated'],
  [undefined, '自動判定未対応', 'move-not-evaluated'],
  [false, '自動判定未対応', 'replayed-without-judgment'],
  [undefined, '条件を満たさない', 'replayed-without-judgment'],
  [true, 'ルール上不可能', 'replayed-without-judgment'],
] as const)('rechecks a pass with operationsApplied=%s and status %s', (applied, status, code) => {
  const { route, archive } = enterRoute();
  const passed = passWindow(route);
  const record = saveNode(passed.path.at(-1)!);
  const nodeId = record.executable.id;
  const { historical } = record;
  if (applied !== undefined) historical.operationsApplied = applied;
  historical.judgment.status = status;
  historical.judgment.finding = { code: 'move-not-evaluated', reason: 'pass check',
    nodeId, path: ['nodes', 'node:old'] };
  historical.judgment.checkedStates = [{ kind: 'restriction', id: 'old', startsAt: 'node:old' }];
  const before = structuredClone(record);
  const review = recheckRevision(readSaved(archive), passed.branch, route.state,
    [record], new Map(), { commit: new Set() }, catalog);
  expect(review.steps.get(nodeId)).toMatchObject({ status: 'replayed', judgment: undefined });
  const current = review.checked.get(nodeId)!.historical;
  expect(current.operationsApplied).toBe(true);
  expect(current.judgment).toMatchObject({ status: '自動判定未対応', origin: 'recomputed',
    finding: { nodeId, code } });
  expect(current.judgment.checkedStates).toBeUndefined();
  if (code === 'move-not-evaluated') {
    expect(current.judgment.finding.path).toEqual(['nodes', nodeId]);
    expect(current.judgment.finding.reason).toBe('pass check');
  } else {
    expect(current.judgment.finding.reason).not.toBe('pass check');
  }
  expect(record).toEqual(before);
});

it('reports a newly evaluated activation as changed even when a recorded fallback is available', () => {
  const { archive, route } = enterRoute();
  const { historical } = archive.nodes[0];
  historical.operationsApplied = true;
  historical.judgment.finding.code = 'move-not-evaluated';
  const report = valueOf(rejudgeBranch(readSaved(archive), route.branch, catalog));
  expect(report.changed).toMatchObject([{
    nodeId: historical.nodeId,
    previous: { judgment: { status: '自動判定未対応', finding: { code: 'move-not-evaluated' } } },
    current: { judgment: { status: '合法', finding: { code: 'binding-complete' } } },
  }]);
  expect(report.wordingOnly).toEqual([]);
});
