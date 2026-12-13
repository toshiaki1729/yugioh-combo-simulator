import { expect, it } from 'vitest';
import residual from './verdictResiduals.json';
import handoff from './verdictHandoff.json';
import ledger from './ledger.json';
import passThrough from './verdictPassThrough.json';

it('keeps the recorded residual decisions and shared sites linked to the audit', () => {
  expect(residual.sourceCommit).toBe(handoff.sourceCommit);
  const history = new Set([...ledger.rows.map(row => row.id), ...passThrough.groups.flatMap(group => group.ids)]);
  const files: Record<string, { digest: string; sites: Record<string, string[]> }> = residual.files;
  for (const [file, ids] of Object.entries(residual.sharedSites)) {
    expect(files[file]?.digest, file).toMatch(/^[0-9a-f]{64}$/u);
    expect(ids.filter(id => !history.has(id)), file).toEqual([]);
  }
  for (const { file, family, position, effect } of residual.knownDecisions) {
    expect(files[file]?.sites[family], file).toContain(position);
    expect(effect.trim(), file).not.toBe('');
  }
});
