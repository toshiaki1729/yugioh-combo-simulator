import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readComposerVocabulary, readCompletionSites } from './composerInventory';

const inventory = JSON.parse(readFileSync('test/rulesLedger/composerInventory.json', 'utf8')) as {
  vocabulary: Record<string, Record<string, string>>;
  completions: Record<string, { calls: number; row: string }>;
};

it('requires a classified T84 row when composer vocabulary or completion sites change', () => {
  const { rows } = JSON.parse(readFileSync('test/rulesLedger/ledger.json', 'utf8')) as {
    rows: { id: string; kind: string; scope: string }[];
  };
  const composer = new Map(rows.filter(row => row.kind === 'composer').map(row => [row.id, row.scope]));
  const actual = readComposerVocabulary();
  for (const [type, values] of Object.entries(actual)) {
    expect(values, type).toEqual(Object.keys(inventory.vocabulary[type]).sort());
  }
  expect(readCompletionSites()).toEqual(Object.fromEntries(Object.entries(inventory.completions)
    .map(([site, entry]) => [site, entry.calls])));
  const classified = new Set([...Object.values(inventory.vocabulary).flatMap(Object.values),
    ...Object.values(inventory.completions).map(entry => entry.row)]);
  for (const id of classified) {
    expect(composer.get(id), id).toMatch(/^(in|partial|unreachable)$/);
  }
});
