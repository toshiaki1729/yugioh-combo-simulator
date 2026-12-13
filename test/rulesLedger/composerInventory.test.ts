import { expect, it } from 'vitest';
import inventory from './composerInventory.json';
import ledger from './ledger.json';

it('links the recorded T84 vocabulary and completion sites to composer rows', () => {
  const composer = new Set(ledger.rows.filter(row => row.kind === 'composer').map(row => row.id));
  for (const id of Object.values(inventory.vocabulary).flatMap(entries => Object.values(entries))) {
    expect(composer.has(id), id).toBe(true);
  }
  for (const [site, { row, calls }] of Object.entries(inventory.completions)) {
    expect(composer.has(row), row).toBe(true);
    expect(Number.isInteger(calls) && calls > 0, site).toBe(true);
  }
});
