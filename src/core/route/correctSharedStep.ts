import type { RouteArchive } from '../archive/archive';
import { createRouteArchive } from '../archive/createRouteArchive';
import { branchKey } from '../archive/decodeIndex';
import { readArchive } from '../archive/readArchive';
import type { Catalog } from '../catalog/definitions';
import type { DecodeResult } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import type { HistoryNode } from '../history/history';
import { projectLanding } from './projectLanding';
import { selectLanding } from './archivedLanding';
import { DEFAULT_LANDING_VIEWER } from './route';
import { readBranchPath } from './readBranchPath';
import { includeArchiveEvidence, replayPath } from './replayBranch';
import type { BranchReplayResult } from './replayBranch';
import { finishRevisedBranch, recheckRevision, revisionRecord,
  type RevisionStep } from './recheckRevision';
import { planRevision, reviseNode, type StepCorrection } from './revisionPlan';
import type { Branch } from './route';

type RevisionPlan = Extract<ReturnType<typeof planRevision>, { ok: true }>['value'];

function stageRevision(archive: RouteArchive, plan: RevisionPlan, edit: StepCorrection) {
  const { ids, ordered, branches, affected } = plan;
  const staged: HistoryNode[] = [];
  if (edit.kind === 'insertBefore') staged.push(revisionRecord(edit.node));
  for (const node of ordered) {
    let parentId = node.parentId && (ids.get(node.parentId) ?? node.parentId);
    if (edit.kind === 'insertBefore' && plan.roots.has(node.id)) parentId = edit.node.id;
    const revised = reviseNode(node, ids, parentId, plan.rename);
    staged.push(revisionRecord(revised));
  }
  const baselineKey = branchKey(archive.index.baseline);
  const current = affected.findIndex(branch => branchKey(branch) === baselineKey);
  const baseline = branches[current] ?? archive.branches.find(b => branchKey(b) === baselineKey);
  if (!baseline) return fail('missing-entry', ['index', 'baseline'], baselineKey);
  const alternatives = [...archive.branches, ...branches]
    .filter(branch => branchKey(branch) !== branchKey(baseline));
  const entries = { ...archive, nodes: [...archive.nodes, ...staged] };
  const candidate = createRouteArchive(baseline, entries, alternatives);
  if (!candidate.ok) return candidate;
  const read = readArchive(candidate.value);
  if (!read.ok) return read;
  return { ok: true, value: { staged, read: read.value, baseline, alternatives } } as const;
}

/** 旧版と新版を同じアーカイブに保持し、新版の各手順の結果と各先端の再生結果を返す。 */
export interface RouteCorrection {
  archive: RouteArchive;
  steps: readonly RevisionStep[];
  branches: readonly { branch: Branch; replay: BranchReplayResult }[];
}

/**
 * 指定箇所を通る現行の枝だけを改訂する。枝の ID は固定し、previousRevision で旧版を指す。
 * 手順 ID は元の ID に @ と版を付け、既存の ID と重なる間は @ を追加する。
 * 同じ枝 ID に独立した先端が複数ある場合、2 件目以降の版に @ と元の版を付けて区別する。
 * 子孫の新しい ID と元の ID は steps で対応づける。途中挿入では挿入した手の元の ID は null。
 * 入力は保存済みのアーカイブ。別の選択を試す場合は forkBranch で別の枝を作る。
 */
export function correctSharedStep(archive: RouteArchive, edit: StepCorrection, revision: string,
  catalog: Catalog): DecodeResult<RouteCorrection> {
  const planned = planRevision(archive, edit, revision, catalog);
  if (!planned.ok) return planned;
  const plan = planned.value;
  const staged = stageRevision(archive, plan, edit);
  if (!staged.ok) return staged;
  const { read, baseline, alternatives } = staged.value;
  const source = readBranchPath(read, plan.affected[0]);
  if (!source.ok) return source;
  const { opening, branch, path, at } = source.value;
  const combined = includeArchiveEvidence(catalog, read);
  const boundary = path.findIndex(node => plan.roots.has(node.id));
  const prefix = replayPath(opening, branch, path.slice(0, boundary), combined, at, read);
  if (!prefix.ok) return prefix;
  const previous = new Map([...plan.ids].map(([id, next]) => [next, id]));
  const editedId = plan.ids.get(edit.node.id) ?? edit.node.id;
  const review = recheckRevision(read, plan.branches[0], prefix.value.state,
    staged.value.staged, previous, editedId, combined);
  const failure = review.failures.get(editedId);
  if (failure) return failure;
  const branches = plan.branches.map(branch => {
    const replay = finishRevisedBranch(read, branch, prefix.value, review);
    const historical = review.checked.get(branch.tip)!.historical;
    const viewer = branch.landingViewer ?? DEFAULT_LANDING_VIEWER;
    if (replay.ok && !selectLanding(historical, viewer)) {
      const projection = projectLanding(replay.value, baseline, catalog, viewer);
      if (historical.landing) historical.alternateLanding = projection;
      else historical.landing = projection;
    }
    return { branch, replay };
  });
  const evidence = new Map(archive.evidence.map(source => [source.id, source]));
  for (const source of catalog.evidence) {
    if (!evidence.has(source.id)) evidence.set(source.id, source);
  }
  const saved = createRouteArchive(baseline, { ...archive, evidence: [...evidence.values()],
    nodes: [...archive.nodes, ...review.checked.values()] }, alternatives);
  if (!saved.ok) return saved;
  return { ok: true, value: { archive: saved.value, steps: [...review.steps.values()], branches } };
}
