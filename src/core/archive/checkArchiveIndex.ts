import type { DecodeResult, RecordPath } from '../decoding/decoder';
import type { Condition } from '../catalog/definitions';
import { fail } from '../decoding/messages';
import type { NodeId } from '../identifiers';
import type { ReadArchive } from './readArchive';
import { branchKey, deckKey } from './decodeIndex';
import { readLandingCards, selectLanding } from '../route/archivedLanding';
import { failRoute } from '../route/routeMessages';

function visitNodeEvidence({ executable, historical }: ReadArchive['nodes'][number],
  at: RecordPath, visit: (id: string, path: RecordPath) => void) {
  function check(references: readonly string[], position: RecordPath) {
    references.forEach((id, i) => visit(id, [...position, i]));
  }
  function checkConditions(conditions: readonly Condition[], position: RecordPath) {
    const pending = conditions.map((condition, i) => ({ condition, at: [...position, i] }));
    while (pending.length) {
      const { condition, at } = pending.pop()!;
      if (condition.kind === 'unsupported') visit(condition.evidenceId, [...at, 'evidenceId']);
      if (condition.kind === 'all' || condition.kind === 'any') {
        condition.conditions.forEach((child, i) =>
          pending.push({ condition: child, at: [...at, 'conditions', i] }));
      }
    }
  }
  if (historical.ok) {
    check(historical.value.judgment.evidenceIds, [...at, 'historical', 'judgment', 'evidenceIds']);
  }
  if (!executable.ok) return;
  const { premises, processing } = executable.value;
  premises.forEach((premise, i) => {
    const position = [...at, 'executable', 'premises', i];
    check(premise.evidenceIds, [...position, 'evidenceIds']);
    if (premise.requiredConditions) {
      checkConditions(premise.requiredConditions, [...position, 'requiredConditions']);
    }
  });
  if (processing.mode === 'manual') {
    check(processing.evidenceIds, [...at, 'executable', 'processing', 'evidenceIds']);
  }
}

/** 経路が引用する出典と、それらの判断のもとになった出典をたどる。 */
export function getPathEvidenceIds(archive: ReadArchive, path: ReadonlySet<NodeId>) {
  const ids = new Set<string>();
  for (const entry of archive.nodes) {
    if (entry.executable.ok && path.has(entry.executable.value.id)) {
      visitNodeEvidence(entry, [], id => ids.add(id));
    }
  }
  const sources = new Map(archive.evidence.flatMap(entry =>
    entry.ok ? [[entry.value.id, entry.value.derivedFrom] as const] : []));
  for (const id of ids) sources.get(id)?.forEach(source => ids.add(source));
  return ids;
}

/** 根拠を参照している場所を知らせ、当時の説明は読める状態に保つ。 */
export function checkEvidenceReferences(
  archive: ReadArchive, evidenceIds: ReadonlySet<string>, path: RecordPath,
) {
  function checkId(id: string, position: RecordPath) {
    if (!evidenceIds.has(id)) {
      archive.diagnostics.push(fail('missing-entry', [...path, ...position], id).diagnostic);
    }
  }
  archive.evidence.forEach((entry, i) => {
    if (entry.ok) entry.value.derivedFrom.forEach((id, j) => {
      checkId(id, ['evidence', i, 'derivedFrom', j]);
    });
  });
  archive.nodes.forEach((entry, i) => visitNodeEvidence(entry, ['nodes', i], checkId));
}

function checkParentCycles(archive: ReadArchive, path: RecordPath) {
  const parents = new Map<NodeId, { index: number; parentId: NodeId | null }>();
  archive.nodes.forEach(({ executable }, index) => {
    if (executable.ok) {
      parents.set(executable.value.id, { index, parentId: executable.value.parentId });
    }
  });
  const visited = new Set<NodeId>();
  for (const start of parents.keys()) {
    const trail = new Set<NodeId>();
    let current: NodeId | null = start;
    while (current !== null && parents.has(current) && !visited.has(current)) {
      visited.add(current);
      trail.add(current);
      current = parents.get(current)!.parentId;
    }
    // 合流した手順まで無効にしないよう、この経路に戻った場合だけ循環をたどる。
    while (current !== null && trail.delete(current)) {
      const { index, parentId } = parents.get(current)!;
      const position = [...path, 'nodes', index, 'executable', 'parentId'];
      const failure = fail('parent-cycle', position);
      archive.nodes[index].executable = failure;
      archive.diagnostics.push(failure.diagnostic);
      current = parentId;
    }
  }
}

function checkDependencies(archive: ReadArchive, path: RecordPath) {
  const { index, diagnostics } = archive;
  const deckIds = new Set(index.decks.map(deckKey));
  const openingIds = new Set(index.openingIds);
  const nodeIds = new Set<string>(index.nodeIds);
  function check(keys: ReadonlySet<string>, key: string, position: RecordPath) {
    if (!keys.has(key)) {
      diagnostics.push(fail('missing-entry', [...path, ...position], key).diagnostic);
    }
  }
  archive.openings.forEach((result, i) => {
    if (result.ok) check(deckIds, deckKey(result.value.deck), ['openings', i, 'deck']);
  });
  archive.branches.forEach((result, i) => {
    if (!result.ok) return;
    const branch = result.value;
    const view = archive.nodes.find(node =>
      node.historical.ok && node.historical.value.nodeId === branch.tip)?.historical;
    const members = view?.ok && view.value.landingBranches;
    const expectsLanding = members ? members.some(ref => branchKey(ref) === branchKey(branch))
      : view?.ok && !!view.value.landing;
    if (view?.ok && expectsLanding && !selectLanding(view.value, branch.landingViewer)) {
      const at = [...path, 'branches', i, 'landingViewer'];
      diagnostics.push(failRoute('landing-projection-missing', at, branch.tip).diagnostic);
    }
    check(openingIds, branch.openingId, ['branches', i, 'openingId']);
    check(nodeIds, branch.tip, ['branches', i, 'tip']);
    if (branch.fork) check(nodeIds, branch.fork.nodeId, ['branches', i, 'fork', 'nodeId']);
    if (branch.fork?.kind === 'decision') {
      check(nodeIds, branch.fork.originNodeId, ['branches', i, 'fork', 'originNodeId']);
    }
    if (branch.fork?.kind === 'choice' && branch.fork.alternativeNodeId) {
      check(nodeIds, branch.fork.alternativeNodeId, ['branches', i, 'fork', 'alternativeNodeId']);
    }
    if (branchKey(branch) === branchKey(index.baseline) && branch.tip !== index.baseline.tip) {
      const tip = [...path, 'index', 'baseline', 'tip'];
      diagnostics.push(fail('baseline-tip-mismatch', tip).diagnostic);
    }
  });
  archive.nodes.forEach(({ executable }, i) => {
    if (executable.ok && executable.value.parentId !== null) {
      check(nodeIds, executable.value.parentId, ['nodes', i, 'executable', 'parentId']);
    }
  });
}

function checkHandUse(archive: ReadArchive, path: RecordPath) {
  const branches = new Map(archive.branches.flatMap(result =>
    result.ok ? [[branchKey(result.value), result.value] as const] : []));
  archive.nodes.forEach(({ historical }, i) => {
    if (!historical.ok) return;
    const view = historical.value;
    view.landingBranches?.forEach((owner, j) => {
      if (!owner.handUse) return;
      const at = [...path, 'nodes', i, 'historical', 'landingBranches', j, 'handUse'];
      const branch = branches.get(branchKey(owner));
      if (!branch || branch.tip !== view.nodeId) {
        archive.diagnostics.push(fail('missing-entry', at, branchKey(owner)).diagnostic);
        return;
      }
      const landing = selectLanding(view, branch.landingViewer);
      if (!landing) return; // 視点の欠落は checkDependencies で報告する。
      const cards = readLandingCards(landing, owner, at);
      if (!cards.ok) archive.diagnostics.push(cards.diagnostic);
    });
  });
}

function checkArchiveIndex(archive: ReadArchive, path: RecordPath) {
  const { index, diagnostics } = archive;
  function reportMissing(position: RecordPath, key: string) {
    diagnostics.push(fail('missing-entry', [...path, ...position], key).diagnostic);
  }
  function checkEntries<T>(
    keys: readonly string[], indexField: string, entries: DecodeResult<T>[],
    entryField: string, keyOf: (entry: T) => string,
  ) {
    const expected = new Set(keys);
    const found = new Set<string>();
    for (const [i, entry] of entries.entries()) {
      if (!entry.ok) continue;
      const key = keyOf(entry.value);
      found.add(key);
      if (!expected.has(key)) reportMissing([entryField, i], key);
    }
    // 読めない要素の識別子は不明なので、その要素を欠落と決めつけない。
    if (entries.some(entry => !entry.ok)) return;
    keys.forEach((key, i) => {
      if (!found.has(key)) reportMissing(['index', indexField, i], key);
    });
  }
  const decks = index.decks.map(deckKey);
  const branches = index.branches.map(branchKey);
  checkEntries(decks, 'decks', archive.decks, 'decks', deckKey);
  checkEntries(branches, 'branches', archive.branches, 'branches', branchKey);
  checkEntries(index.openingIds, 'openingIds', archive.openings, 'openings', entry => entry.id);
  const nodes = archive.nodes.map(({ executable, historical }) => {
    if (historical.ok) return { ok: true, value: historical.value.nodeId } as const;
    if (executable.ok) return { ok: true, value: executable.value.id } as const;
    return executable;
  });
  checkEntries(index.nodeIds, 'nodeIds', nodes, 'nodes', id => id);
  const baseline = branchKey(index.baseline);
  if (!branches.includes(baseline)) reportMissing(['index', 'baseline'], baseline);
  if (!index.nodeIds.includes(index.baseline.tip)) {
    reportMissing(['index', 'baseline', 'tip'], index.baseline.tip);
  }
  checkDependencies(archive, path);
  checkHandUse(archive, path);
  checkParentCycles(archive, path);
}

export { checkArchiveIndex };
