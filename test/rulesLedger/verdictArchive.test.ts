import { expect, it } from 'vitest';
import { correctSharedStep, createRouteArchive, readArchive, replayBranch,
  type ReadArchive, type RouteArchive } from '../../src/core';
import { readNodePath } from '../../src/core/route/readBranchPath';
import { catalog, enterRoute, valueOf } from '../core/helpers/branchRoute';

function assertArchiveDiagnostic(change: (archive: RouteArchive) => void,
  code: string, path: readonly (string | number)[]) {
  const { archive } = enterRoute();
  expect(valueOf(readArchive(archive)).diagnostics).toEqual([]);
  const input = structuredClone(archive);
  change(input);
  const before = structuredClone(input);
  expect(valueOf(readArchive(input)).diagnostics)
    .toContainEqual(expect.objectContaining({ code, path }));
  expect(input).toEqual(before);
}

it('[V83.checkArchiveIndex.checkDependencies.check.1] identifies an opening with an unindexed deck', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.openings[0], {
    deck: { ...archive.openings[0].deck, revision: 'missing' },
  }), 'missing-entry', ['openings', 0, 'deck']);
});

it('[V83.checkArchiveIndex.checkDependencies.check.2] identifies the missing opening of a branch', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.branches[0], { openingId: 'other' }),
    'missing-entry', ['branches', 0, 'openingId']);
});

it('[V83.checkArchiveIndex.checkDependencies.check.3] identifies an unindexed tip [V83.checkArchiveIndex.checkDependencies.fail.1]', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.branches[0], { tip: 'node:unknown' }),
    'missing-entry', ['branches', 0, 'tip']);
  assertArchiveDiagnostic(archive => Object.assign(archive.branches[0], { tip: 'node:unknown' }),
    'baseline-tip-mismatch', ['index', 'baseline', 'tip']);
});

it('[V83.checkArchiveIndex.checkDependencies.check.4] identifies the missing root of either fork kind', () => {
  for (const fork of [
    { kind: 'window', nodeId: 'node:unknown', windowId: 'window:x' },
    { kind: 'choice', nodeId: 'node:unknown', choiceKey: 'test' },
  ]) {
    assertArchiveDiagnostic(archive => Object.assign(archive.branches[0], { fork }),
      'missing-entry', ['branches', 0, 'fork', 'nodeId']);
  }
});

it('[V83.checkArchiveIndex.checkDependencies.check.5] identifies a missing alternative node independently of the fork origin', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.branches[0], { fork: {
    kind: 'choice', nodeId: archive.index.baseline.tip, choiceKey: 'decision',
    alternativeNodeId: 'node:unknown',
  } }), 'missing-entry', ['branches', 0, 'fork', 'alternativeNodeId']);
});

it('[V83.checkArchiveIndex.checkDependencies.check.6] identifies an unindexed parent on a readable node', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.nodes[0].executable, {
    parentId: 'node:unknown',
  }), 'missing-entry', ['nodes', 0, 'executable', 'parentId']);
});

it('[V83.checkArchiveIndex.checkEntries.reportMissing.1] reports the location of an unindexed record [V83.checkArchiveIndex.checkEntries.reportMissing.2] [V83.checkArchiveIndex.reportMissing.fail.1]', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.decks[0], { revision: 'unindexed' }),
    'missing-entry', ['decks', 0]);
  assertArchiveDiagnostic(archive => Object.assign(archive, { decks: [] }),
    'missing-entry', ['index', 'decks', 0]);
});

it('[V83.checkArchiveIndex.checkArchiveIndex.reportMissing.1] rejects a baseline absent from the index [V83.checkArchiveIndex.checkArchiveIndex.reportMissing.2]', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.index.baseline, { id: 'branch:missing' }),
    'missing-entry', ['index', 'baseline']);
  assertArchiveDiagnostic(archive => Object.assign(archive.index.baseline, { tip: 'node:unknown' }),
    'missing-entry', ['index', 'baseline', 'tip']);
});

it('[V83.checkArchiveIndex.checkEvidenceReferences.checkId.1] reports missing cited evidence and preserves the record [V83.checkArchiveIndex.checkId.fail.1] [V83.checkArchiveIndex.visitNodeEvidence.check.1]', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.evidence[0], { derivedFrom: ['unavailable'] }),
    'missing-entry', ['evidence', 0, 'derivedFrom', 0]);
  assertArchiveDiagnostic(archive => Object.assign(archive.nodes[0].historical.judgment, {
    evidenceIds: ['unavailable'],
  }), 'missing-entry', ['nodes', 0, 'historical', 'judgment', 'evidenceIds', 0]);
});

it('[V83.checkArchiveIndex.visitNodeEvidence.check.2] distinguishes missing premise citations from manual citations [V83.checkArchiveIndex.visitNodeEvidence.check.3]', () => {
  assertArchiveDiagnostic(archive => Object.assign(archive.nodes[0].executable, { premises: [{
    kind: 'assumeAttributes', instanceId: 'instance:assumed', attributes: { kinds: ['monster'] },
    assumptions: [], evidenceIds: ['unavailable'],
  }] }), 'missing-entry', ['nodes', 0, 'executable', 'premises', 0, 'evidenceIds', 0]);
  assertArchiveDiagnostic(archive => Object.assign(archive.nodes[0].executable, { processing: {
    mode: 'manual', committedAt: archive.nodes[0].executable.id,
    playerChoice: '操作を記録します。', evidenceNote: '記録した根拠を確認します。',
    evidenceIds: ['unavailable'], remainingUnknowns: [],
  } }), 'missing-entry', ['nodes', 0, 'executable', 'processing', 'evidenceIds', 0]);
});

it('[V83.createRouteArchive.bindRootOpenings.fail.1] rejects invalid root ancestry during creation [V83.createRouteArchive.bindRootOpenings.fail.2] [V83.createRouteArchive.bindRootOpenings.fail.3] [V83.createRouteArchive.bindRootOpenings.fail.4]', () => {
  const { route, entries } = enterRoute();
  const branch = route.branch;
  const [first] = entries.nodes;
  const withParent = (parentId: typeof first.executable.parentId) => ({ ...entries,
    nodes: [{ ...first, executable: { ...first.executable, parentId } }],
  });
  expect(createRouteArchive(branch, entries).ok).toBe(true);
  expect(createRouteArchive({ ...branch, tip: 'node:missing' }, entries))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', path: ['branches', 0, 'tip'] } });
  expect(createRouteArchive(branch, withParent(first.executable.id)))
    .toMatchObject({ ok: false, diagnostic: { code: 'parent-cycle', path: ['branches', 0, 'tip'] } });
  expect(createRouteArchive(branch, withParent('node:missing')))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry',
      path: ['nodes', first.executable.id, 'executable', 'parentId'] } });
  expect(createRouteArchive({ ...branch, openingId: 'missing' }, entries))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', path: ['branches', 0, 'openingId'] } });
});

it('[V83.createRouteArchive.collectRouteNodes.failRoute.Sbfe3e1e21b864e98] distinguishes repeated shared data from conflicting nodes', () => {
  const { route, entries } = enterRoute();
  const [first] = entries.nodes;
  expect(createRouteArchive(route.branch, { ...entries, nodes: [first, first] }).ok).toBe(true);
  const conflicting = { ...first, historical: { ...first.historical, summary: '別の手順です。' } };
  const input = { ...entries, nodes: [first, conflicting] };
  const before = structuredClone(input);
  expect(createRouteArchive(route.branch, input)).toMatchObject({ ok: false,
    diagnostic: { code: 'shared-node-conflict', path: ['nodes', 1], nodeId: first.executable.id },
  });
  expect(input).toEqual(before);
});

it('[V83.readBranchPath.checkRootOpening.failRoute.Sbe2362b64c550489] refuses replay from a differently indexed opening', () => {
  const { route, archive } = enterRoute();
  const read = valueOf(readArchive(archive));
  expect(replayBranch(read, route.branch, catalog).ok).toBe(true);
  const altered = { ...archive, index: { ...archive.index, rootOpenings: [{
    nodeId: route.branch.tip, openingId: 'different-opening',
  }] } };
  expect(replayBranch(valueOf(readArchive(altered)), route.branch, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'root-opening-mismatch', path: ['branches', 0, 'openingId'] } });
});

it('[V83.readBranchPath.checkRootOpening.failRoute.See275f519e0c65e3] refuses replay from an unknown indexed opening', () => {
  const { route, archive } = enterRoute();
  expect(replayBranch(valueOf(readArchive(archive)), route.branch, catalog).ok).toBe(true);
  const altered = { ...archive, index: { ...archive.index, rootOpenings: [] } };
  expect(replayBranch(valueOf(readArchive(altered)), route.branch, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'root-opening-unknown', path: ['branches', 0, 'openingId'] } });
});

it('[V83.readBranchPath.readBranchPath.fail.1] refuses replay if the baseline disagrees with its index', () => {
  const { route, archive } = enterRoute();
  expect(replayBranch(valueOf(readArchive(archive)), route.branch, catalog).ok).toBe(true);
  const altered = { ...archive, index: { ...archive.index,
    baseline: { ...archive.index.baseline, tip: 'node:unknown' as const } },
  };
  expect(replayBranch(valueOf(readArchive(altered)), route.branch, catalog))
    .toMatchObject({ ok: false, diagnostic: { code: 'baseline-tip-mismatch', path: ['index', 'baseline', 'tip'] } });
});

it('[V83.readBranchPath.findEntry.fail.1] identifies a missing branch, opening and deck before replay', () => {
  const { route, archive } = enterRoute();
  const read = valueOf(readArchive(archive));
  expect(replayBranch(read, route.branch, catalog).ok).toBe(true);
  const omissions: [Partial<ReadArchive>, (string | number)[]][] = [
    [{ branches: [] }, ['index', 'branches']],
    [{ openings: [] }, ['branches', 0, 'openingId']],
    [{ decks: [] }, ['openings', 0, 'deck']],
  ];
  for (const [entries, path] of omissions) {
    const incomplete = { ...read, ...entries };
    expect(replayBranch(incomplete, route.branch, catalog))
      .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', path } });
  }
});

it('[V83.readBranchPath.readNodePath.fail.2] distinguishes a missing path node from an unrelated fork [V83.readBranchPath.readNodePath.failRoute.Sc2c325726344af23] [V83.readBranchPath.readNodePath.failRoute.S5cfa8e3b7c85785e]', () => {
  const { route, archive } = enterRoute();
  const read = valueOf(readArchive(archive));
  const tip = route.branch.tip;
  const at = ['branches', 0, 'tip'];
  expect(readNodePath(read, tip, at, tip).ok).toBe(true);
  const missing = { ...read, nodes: [] };
  expect(readNodePath(missing, tip, at, tip))
    .toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', path: at, detail: tip } });
  expect(readNodePath(missing, tip, at, 'node:other'))
    .toMatchObject({ ok: false, diagnostic: { code: 'fork-ancestry-unknown', path: at, nodeId: tip } });
  expect(readNodePath(read, tip, at, 'node:other')).toMatchObject({ ok: false,
    diagnostic: { code: 'fork-point-invalid', path: at, nodeId: 'node:other' },
  });
});

it('[V83.readBranchPath.readNodePath.fail.1] detects a parent cycle in an already decoded input', () => {
  const { route, archive } = enterRoute();
  const read = valueOf(readArchive(archive));
  expect(replayBranch(read, route.branch, catalog).ok).toBe(true);
  const [node] = read.nodes;
  const value = valueOf(node.executable);
  const malformed = { ...read, nodes: [{ ...node, executable: { ok: true as const,
    value: { ...value, parentId: value.id },
  } }] };
  expect(replayBranch(malformed, route.branch, catalog)).toMatchObject({ ok: false,
    diagnostic: { code: 'parent-cycle', path: ['nodes', 0, 'executable', 'parentId'], detail: value.id },
  });
});

it('[V83.revisionPlan.planRevision.failRoute.S10cd508cc744fd88] refuses an edit with a different parent [V83.revisionPlan.planRevision.fail.1] [V83.revisionPlan.planRevision.fail.2]', () => {
  const { route, archive } = enterRoute();
  const [node] = route.path;
  expect(correctSharedStep(archive, { kind: 'replace', node }, 'next', catalog).ok).toBe(true);
  const before = structuredClone(archive);
  expect(correctSharedStep(archive, { kind: 'replace', node: { ...node, parentId: 'node:other' } },
    'next', catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'edit-parent-mismatch', path: ['edit', 'node', 'parentId'],
  } });
  expect(correctSharedStep(archive, { kind: 'replace', node: { ...node, id: 'node:other' } },
    'next', catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'missing-entry', path: ['edit', 'target'],
  } });
  expect(correctSharedStep(archive, { kind: 'insertBefore', node, target: node.id },
    'next', catalog)).toMatchObject({ ok: false, diagnostic: {
    code: 'duplicate-id', path: ['edit', 'node', 'id'],
  } });
  expect(archive).toEqual(before);
});
