import { expect, it } from 'vitest';
import { readArchive } from '../../src/core';
import { mediusArchive } from '../fixtures/routes/medius';
import { zoodiacArchive } from '../fixtures/routes/zoodiac';

function read(archive: unknown) {
  const result = readArchive(JSON.parse(JSON.stringify(archive)));
  if (!result.ok) throw new Error(result.diagnostic.reason);
  return result.value;
}

it('checks direct and nested premise evidence at the precise path and preserves historical views', () => {
  const first = mediusArchive.nodes[0];
  const source = (evidenceId: string) => ({ kind: 'unsupported', evidenceId, sourceText: 'test' });
  const requiredConditions = [source('missing-a'), { kind: 'all', conditions: [
    source(mediusArchive.evidence[0].id), { kind: 'any', conditions: [source('missing-b')] }] }];
  const premises = [{ kind: 'introduce', cards: [], assumptions: [], evidenceIds: [], requiredConditions }];
  const nodes = [{ ...first, executable: { ...first.executable, premises } }, ...mediusArchive.nodes.slice(1)];
  const result = read({ ...mediusArchive, nodes });
  const prefix = ['nodes', 0, 'executable', 'premises', 0, 'requiredConditions'];
  expect(result.diagnostics).toHaveLength(2);
  expect(result.diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'missing-entry', detail: 'missing-a', path: [...prefix, 0, 'evidenceId'] }),
    expect.objectContaining({ code: 'missing-entry', detail: 'missing-b',
      path: [...prefix, 1, 'conditions', 1, 'conditions', 0, 'evidenceId'] }),
  ]));
  expect(result.nodes.every(node => node.historical.ok)).toBe(true);
});

it.each([false, true])('uses the indexed baseline tip to resolve an ID collision (reverse %s)', reverse => {
  const [baseline, sibling, intact] = mediusArchive.branches;
  const impostor = { ...sibling, id: baseline.id };
  const branches = reverse ? [impostor, baseline, intact] : [baseline, impostor, intact];
  const result = read({ ...mediusArchive, branches });
  expect(result.branches[branches.indexOf(baseline)]).toEqual({ ok: true, value: baseline });
  expect(result.branches[branches.indexOf(impostor)]).toMatchObject({
    ok: false, diagnostic: { code: 'duplicate-id', path: ['branches', branches.indexOf(impostor), 'id'] },
  });
  expect(result.branches[2]).toEqual({ ok: true, value: intact });
});

it.each([false, true])('rejects every ambiguous claimant in either order (reverse %s)', reverse => {
  const [baseline, first, second] = mediusArchive.branches;
  const collision = { ...second, id: first.id };
  const branches = reverse ? [baseline, collision, first] : [baseline, first, collision];
  const nodes = [...mediusArchive.nodes, mediusArchive.nodes[0]];
  const result = read({ ...mediusArchive, branches, nodes,
    openings: [...mediusArchive.openings, mediusArchive.openings[0]],
    decks: [...mediusArchive.decks, mediusArchive.decks[0]],
    evidence: [...mediusArchive.evidence, mediusArchive.evidence[0]] });
  expect(result.branches.map(result => result.ok)).toEqual([true, false, false]);
  for (const entries of [result.decks, result.openings, result.evidence]) {
    expect(entries[0]).toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id' } });
    expect(entries.at(-1)).toMatchObject({ ok: false, diagnostic: { code: 'duplicate-id' } });
  }
  for (const node of [result.nodes[0], result.nodes.at(-1)!]) {
    expect(node).toMatchObject({ executable: { ok: false }, historical: { ok: false } });
  }
  const repeatedBaseline = read({ ...mediusArchive, branches: [baseline, { ...baseline, memo: [] }, first, second] });
  expect(repeatedBaseline.branches.map(result => result.ok)).toEqual([false, false, true, true]);
});

it.each(['executable', 'historical'] as const)('isolates the unindexed %s ID at its field', part => {
  const first = mediusArchive.nodes[0];
  const field = part === 'historical' ? 'nodeId' : 'id';
  const nodes = [{ ...first, [part]: { ...first[part], [field]: 'node:unindexed' } }, ...mediusArchive.nodes.slice(1)];
  const result = read({ ...mediusArchive, nodes });
  expect(result.nodes[0][part]).toMatchObject({ ok: false, diagnostic: {
    code: 'node-id-mismatch', path: ['nodes', 0, part, field],
  } });
  const other = part === 'historical' ? 'executable' : 'historical';
  expect(result.nodes[0][other]).toStrictEqual({ ok: true, value: first[other] });
});

it.each([1, 2])('reports every parent edge in a %i-node cycle and preserves historical views', size => {
  const nodes = mediusArchive.nodes.map((node, i) => i >= size ? node : { ...node,
    executable: { ...node.executable, parentId: mediusArchive.nodes[(i + 1) % size].executable.id } });
  const result = read({ ...mediusArchive, nodes });
  expect(result.diagnostics.map(issue => issue.path)).toEqual(
    nodes.slice(0, size).map((_, i) => ['nodes', i, 'executable', 'parentId']));
  for (const [i, node] of result.nodes.entries()) {
    expect(node.executable.ok).toBe(i >= size);
    expect(node.historical).toEqual({ ok: true, value: nodes[i].historical });
  }
});

it('reports both ID paths when swapped historical IDs are equally supported by the index', () => {
  const nodes = mediusArchive.nodes.map((node, i) => i >= 2 ? node : {
    ...node, historical: { ...node.historical, nodeId: mediusArchive.nodes[1 - i].historical.nodeId },
  });
  const result = read({ ...mediusArchive, nodes });
  for (const i of [0, 1]) {
    expect(result.nodes[i].executable).toMatchObject({ ok: false, diagnostic: {
      code: 'node-id-mismatch', path: ['nodes', i, 'executable', 'id'],
    } });
    expect(result.nodes[i].historical).toMatchObject({ ok: false, diagnostic: {
      code: 'node-id-mismatch', path: ['nodes', i, 'historical', 'nodeId'],
    } });
  }
  expect(result.nodes.slice(2).every(node => node.executable.ok && node.historical.ok)).toBe(true);
});

it.each([
  { section: 'decks', change: { mainTotal: null }, fields: [['mainTotal']] },
  { section: 'openings', change: { method: null }, fields: [['method']] },
  { section: 'branches', change: { openingId: null }, fields: [['openingId']] },
  { section: 'nodes', change: {
    executable: { ...mediusArchive.nodes[0].executable, actor: null },
    historical: { ...mediusArchive.nodes[0].historical, summary: null },
  }, fields: [['executable', 'actor'], ['historical', 'summary']] },
] as const)('retains indexed IDs when $section has a malformed record', ({ section, change, fields }) => {
  const entries = mediusArchive[section];
  const result = read({ ...mediusArchive, [section]: [{ ...entries[0], ...change }, ...entries.slice(1)] });
  expect(result.diagnostics.map(issue => issue.path)).toEqual(fields.map(field => [section, 0, ...field]));
  expect(result.diagnostics.some(issue => issue.code === 'missing-entry')).toBe(false);
});

it('reports only the malformed URL when the cited evidence ID is readable', () => {
  const index = mediusArchive.evidence.findIndex(entry => entry.id === 'card-21419');
  const evidence = mediusArchive.evidence.map((entry, i) => i === index ? { ...entry, url: null } : entry);
  const result = read({ ...mediusArchive, evidence });
  const issue = { code: 'invalid-string', path: ['evidence', index, 'url'] };
  expect(result.diagnostics).toMatchObject([issue]);
  expect(result.evidence[index]).toMatchObject({ ok: false, diagnostic: issue });
  expect(result.nodes.map(node => node.historical)).toEqual(
    mediusArchive.nodes.map(node => ({ ok: true, value: node.historical })));
});

it('reports a deleted source even when a different source has a malformed URL', () => {
  const evidence = mediusArchive.evidence.filter(entry => entry.id !== 'card-21419')
    .map(entry => entry.id === 'card-21423' ? { ...entry, url: null } : entry);
  const result = read({ ...mediusArchive, evidence });
  const missing = result.diagnostics.filter(issue => issue.code === 'missing-entry');
  expect(missing).toHaveLength(16);
  expect(missing.every(issue => issue.detail === 'card-21419')).toBe(true);
});

it('locates each missing judgment citation as well as premises, manual notes and derived evidence', () => {
  const missing = 'card-21419';
  const evidence = mediusArchive.evidence.filter(entry => entry.id !== missing);
  const result = read({ ...mediusArchive, evidence });
  const expected = mediusArchive.nodes.flatMap(({ historical }, i) =>
    historical.judgment.evidenceIds.flatMap((id, j) => id === missing
      ? [['nodes', i, 'historical', 'judgment', 'evidenceIds', j]] : []));
  const derived = evidence.flatMap((entry, i) => entry.derivedFrom.flatMap((id, j) =>
    id === missing ? [['evidence', i, 'derivedFrom', j]] : []));
  expect(expected).toHaveLength(15);
  expect(derived).toHaveLength(1);
  expect(result.diagnostics).toHaveLength(expected.length + derived.length);
  expect(result.diagnostics.map(issue => issue.path)).toEqual(expect.arrayContaining([...expected, ...derived]));
  expect(result.nodes.map(node => node.historical)).toEqual(mediusArchive.nodes.map(node => ({ ok: true, value: node.historical })));

  const nodes = zoodiacArchive.nodes.map(node => {
    const { processing } = node.executable;
    if (processing.mode !== 'manual') return node;
    return { ...node, executable: { ...node.executable, processing: { ...processing, evidenceIds: ['missing-manual'] },
      premises: [{ kind: 'introduce' as const, cards: [], assumptions: [], evidenceIds: ['missing-premise'] }] } };
  });
  const manualIndex = nodes.findIndex(node => node.executable.processing.mode === 'manual');
  const manual = read({ ...zoodiacArchive, nodes });
  expect(manual.diagnostics.map(issue => issue.path)).toEqual(expect.arrayContaining([
    ['nodes', manualIndex, 'executable', 'processing', 'evidenceIds', 0],
    ['nodes', manualIndex, 'executable', 'premises', 0, 'evidenceIds', 0],
  ]));
  expect(manual.nodes[manualIndex].historical.ok).toBe(true);
});
