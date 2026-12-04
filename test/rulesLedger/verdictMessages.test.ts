import { expect, it } from 'vitest';
import { fail } from '../../src/core/decoding/messages';
import {
  describeActivation, describeAppliedClause, describeBinding, describeNegation,
  describePlayerProcessing, failNode,
} from '../../src/core/history/historyMessages';
import { failOperation } from '../../src/core/operations/operationMessages';
import { expectedFailureStatus } from './verdictMessageEvidence';
import { readVerdictProducers } from './verdictProducerInventory';

const node = 'node:audit';
const at = ['records', 0];
const testedMessageFiles = new Set([
  'src/core/decoding/messages.ts',
  'src/core/history/historyMessages.ts',
  'src/core/operations/operationMessages.ts',
]);

it('pairs the 59 operation codes with their feasible constructor statuses', () => {
  const counts = new Map<string, number>();
  for (const site of readVerdictProducers().values()) {
    if (site.kind !== 'message' || site.file !== 'src/core/operations/operationMessages.ts') continue;
    const result = failOperation(site.code as Parameters<typeof failOperation>[0], 'kind-example');
    expect(result.status).toBe(expectedFailureStatus('operation', site.code));
    counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
  }
  expect(Object.fromEntries(counts)).toEqual({
    'ルール上不可能': 35, '情報不足': 16, '条件を満たさない': 5, '自動判定未対応': 3,
  });
  const first = failOperation('field-slot-invalid', 'slot', [], 'first wording');
  const second = failOperation('field-slot-invalid', 'slot', [], 'second wording');
  expect(first.diagnostic.reason).not.toBe(second.diagnostic.reason);
  expect([first.ok, first.status, first.diagnostic.code]).toEqual([second.ok, second.status, second.diagnostic.code]);
});

for (const [id, { code, file, kind }] of readVerdictProducers()) {
  if (kind !== 'message' || !testedMessageFiles.has(file)) continue;
  it(`[${id}] preserves the diagnostic contract for ${code}`, () => {
    if (file.endsWith('/decoding/messages.ts')) {
      expect(fail(code as Parameters<typeof fail>[0], at, 'sample')).toMatchObject({
        ok: false, diagnostic: { code, path: at, detail: 'sample', reason: expect.any(String) },
      });
      return;
    }
    if (file.endsWith('/operationMessages.ts')) {
      expect(failOperation(code as Parameters<typeof failOperation>[0], 'sample', at, 'sample'))
        .toMatchObject({ ok: false, status: expectedFailureStatus('operation', code),
          diagnostic: { code, path: at, detail: 'sample', reason: expect.any(String) },
        });
      return;
    }
    if (code === 'clause-applied') {
      expect(describeAppliedClause('sample')).toBeTruthy();
      return;
    }
    if (code === 'description-processed' || code === 'binding-complete'
      || code === 'activation-not-evaluated' || code === 'procedure-not-evaluated') {
      const result = code === 'description-processed' ? describePlayerProcessing(node, [])
        : code === 'binding-complete' ? describeBinding(node, [])
          : describeActivation(node, code === 'procedure-not-evaluated');
      expect(result).toMatchObject({ status: code === 'binding-complete' ? '合法' : '自動判定未対応',
        finding: { code, nodeId: node, reason: expect.any(String) },
      });
      return;
    }
    const negations = { 'link-activation-negated': 'activationNegated',
      'link-effect-negated': 'effectNegated', 'instance-effects-negated': 'instanceNegated' } as const;
    const resolution = negations[code as keyof typeof negations];
    if (resolution) {
      expect(describeNegation(resolution, node, 'link:audit')).toMatchObject({
        code, nodeId: node, detail: 'link:audit', path: ['lifecycle', 'linkId'],
      });
      return;
    }
    expect(failNode(code as Parameters<typeof failNode>[0], node, at, 'sample')).toMatchObject({
      ok: false, status: expectedFailureStatus('node', code),
      diagnostic: { code, nodeId: node, path: at, detail: 'sample', reason: expect.any(String) },
    });
  });
}
