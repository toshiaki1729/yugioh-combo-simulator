import { expect, it } from 'vitest';
import ledger from './ledger.json';
import auditedDigests from './verdictProducerDigests.json';
import retired from './verdictRetiredIds.json';
import passThrough from './verdictPassThrough.json';
import reconciliation from './verdictT74Reconciliation.json';
import deckReconciliation from './verdictT88Reconciliation.json';

it('keeps the recorded verdict rows, digests and reconciliation links consistent', () => {
  const rows = ledger.rows.filter(row => row.kind === 'verdict');
  const excluded = passThrough.groups.flatMap(group => group.ids);
  const historicalIds = new Set([...rows.map(row => row.id), ...excluded]);
  const superseded = [...reconciliation.supersededRows, ...deckReconciliation.supersededRows];
  const supersededIds = new Set(superseded);
  const activeIds = new Set([...historicalIds].filter(id => !supersededIds.has(id)));
  const replacements = Object.entries({ ...reconciliation.replacements, ...deckReconciliation.replacements });
  const retirements = Object.entries({ ...reconciliation.retirements, ...deckReconciliation.retirements });

  expect(supersededIds.size).toBe(superseded.length);
  expect([...replacements.map(([id]) => id), ...retirements.map(([id]) => id)].sort())
    .toEqual(superseded.sort());
  for (const id of supersededIds) expect(historicalIds.has(id), id).toBe(true);
  for (const [id, successor] of replacements) expect(activeIds.has(successor), id).toBe(true);
  for (const [id, { file, anchor, reason }] of retirements) {
    expect(file, id).toMatch(/^src\//u);
    expect(anchor.trim(), id).not.toBe('');
    expect(reason.trim(), id).not.toBe('');
  }
  expect(new Set(retired.ids).size).toBe(retired.ids.length);
  expect(retired.ids.filter(id => activeIds.has(id))).toEqual([]);
  expect(historicalIds.size).toBe(rows.length + excluded.length);
  for (const group of passThrough.groups) expect(group.reason.trim()).not.toBe('');
  for (const [file, digest] of Object.entries(auditedDigests)) {
    expect(digest, file).toMatch(/^[0-9a-f]{64}$/u);
  }
});
