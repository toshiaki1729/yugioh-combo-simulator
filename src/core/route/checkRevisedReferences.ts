import type { ReadArchive } from '../archive/readArchive';
import type { Catalog } from '../catalog/definitions';
import type { ExecutableNode } from '../history/history';
import { applyNode } from '../history/applyNode';
import type { InstanceId, NodeId } from '../identifiers';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { GameState } from '../state/gameState';
import { matchesRecord } from '../decoding/recordEquality';
import { readRecordedReferenceIds, recordedUseObserver, type ObservedReferenceState }
  from '../state/recordedReferenceUses';
import { refuseUnresolvedReference } from '../state/recordedSelection';
import { bindRecordedChoice } from './checkChoiceBindings';
import { readBranchPath, readNodePath } from './readBranchPath';
import { replayBeforeRecordedNode } from './recoverChoiceOrigins';
import type { Branch } from './route';

type ObserveUse = NonNullable<ObservedReferenceState[typeof recordedUseObserver]>;
type Reference = Parameters<ObserveUse>[1];
type Use = { reference: Reference; board: GameState };

/** 旧版と新版の操作を再生し、参照を使う時点の元個体を照合する。 */
export function replayWithReferenceChecks(archive: ReadArchive, node: ExecutableNode,
  source: NodeId, state: GameState, catalog: Catalog, stable: ReadonlySet<InstanceId>,
  priorNodes: ReadonlyMap<NodeId, NodeId>, branch: Branch, drawCorrection?: Diagnostic) {
  const replay = (board: GameState) => applyNode(board, node, catalog, 'replay');
  const refs = [...readRecordedReferenceIds(node)].filter(id => !stable.has(id));
  if (!refs.length) return replay(state);
  const path = readNodePath(archive, source, []);
  if (!path.ok) return replay(state);
  const pinned = path.value.at(-1)!;
  const previous = readRecordedReferenceIds(pinned);
  const carried = new Set(refs.filter(id => previous.has(id)));
  if (!carried.size) return replay(state);

  const before = replayBeforeRecordedNode(archive, source, catalog);
  const uses = replayRecordedUses(archive, pinned, before, carried)
    ?? findEarlierUses(archive, branch, pinned, catalog, carried);
  const continued = !before && findContinuedResults(path.value.slice(0, -1), state, priorNodes);
  let failure: ReturnType<typeof refuseUnresolvedReference> | undefined;
  let hasReturnedSlotFailure = false;
  const observed: ObservedReferenceState = { ...state, [recordedUseObserver]: compare };
  const result = replay(observed);
  if (result.ok) delete (result.value as ObservedReferenceState)[recordedUseObserver];
  if (!failure || (!result.ok && !hasReturnedSlotFailure)) return result;
  const diagnostic = { ...drawCorrection ?? failure.diagnostic, nodeId: node.id };
  const judgment: Judgment = { status: failure.status, scope: 'invariant',
    origin: 'recomputed', evidenceIds: [], finding: diagnostic };
  return { ...failure, diagnostic, judgment };

  function compare(id: InstanceId, next: Reference, board: GameState, at: Diagnostic['path']) {
    if (failure || !carried.has(id)) return;
    const old = uses?.get(JSON.stringify([at, id]));
    if (!old && continued && continued.has(id) && next.kind === 'recorded'
      && next.originals?.length === 1) return;
    if (old && keepsReference(id, old, next, board, archive, priorNodes)) return;
    hasReturnedSlotFailure = !!old && !!getReturnedSlot(old);
    failure = refuseUnresolvedReference(old?.board ?? board, id, at);
  }
}

function getReturnedSlot({ reference, board }: Use) {
  if (reference.kind !== 'recorded') return;
  const slot = board.cards[reference.slots[0]].recordedSlotOrigin;
  return slot?.returned ? slot : undefined;
}

function replayRecordedUses(archive: ReadArchive, node: ExecutableNode,
  before: ReturnType<typeof replayBeforeRecordedNode>, carried: ReadonlySet<InstanceId>) {
  if (!before) return;
  const history = archive.nodes.find(row => row.historical.ok
    && row.historical.value.nodeId === node.id)?.historical;
  if (!history?.ok || history.value.operationsApplied === false) return;
  const bound = bindRecordedChoice(archive, before.branch, node, before.state, before.catalog, []);
  if (!bound.ok) return;
  const uses = new Map<string, Use>();
  const observed: ObservedReferenceState = { ...before.state,
    [recordedUseObserver]: (id, reference, state, at) => {
      if (carried.has(id)) {
        uses.set(JSON.stringify([at, id]), { reference, board: { ...state } });
      }
    } };
  if (applyNode(observed, bound.value, before.catalog, 'replay').ok) return uses;
}

function findEarlierUses(archive: ReadArchive, branch: Branch, pinned: ExecutableNode,
  catalog: Catalog, carried: ReadonlySet<InstanceId>) {
  const lineage = pinned.revisionOf ?? pinned.id;
  const seen = new Set([branch.revision]);
  let revision = branch.previousRevision;
  while (revision && !seen.has(revision)) {
    seen.add(revision);
    const path = readBranchPath(archive, { id: branch.id, revision });
    if (!path.ok) return;
    revision = path.value.branch.previousRevision;
    const nodes = path.value.path.filter(node => (node.revisionOf ?? node.id) === lineage
      && node.id !== pinned.id);
    if (nodes.length !== 1) continue;
    const [node] = nodes;
    const before = replayBeforeRecordedNode(archive, node.id, catalog, path.value.branch);
    const uses = replayRecordedUses(archive, node, before, carried);
    if (uses?.size) return uses;
  }
}

function keepsReference(id: InstanceId, old: Use, next: Reference, board: GameState,
  archive: ReadArchive, priorNodes: ReadonlyMap<NodeId, NodeId>) {
  if (old.reference.kind === 'original') return next.kind === 'original';
  if (old.reference.kind !== 'recorded' || next.kind !== 'recorded') return false;
  const pool = old.reference.originals ?? [];
  if (pool.length !== next.originals?.length
    || !pool.every(original => next.originals?.includes(original))) return false;
  if (pool.length === 1) return true;
  const oldSlot = old.board.cards[old.reference.slots[0]].recordedSlotOrigin;
  const currentSlot = board.cards[next.slots[0]].recordedSlotOrigin;
  if (oldSlot?.returned !== currentSlot?.returned) return false;
  if (!matchesRecord(oldSlot?.candidates, currentSlot?.candidates)) return false;
  const before = findIssuance(old.board, oldSlot?.resultId ?? id);
  const after = findIssuance(board, currentSlot?.resultId ?? id);
  if (!before || !after || before.ordinal !== after.ordinal || before.result !== after.result
    || before.kind !== after.kind || before.player !== after.player) return false;
  const nextIssuer = after?.nodeId && (priorNodes.get(after.nodeId) ?? after.nodeId);
  if (!before?.nodeId || !nextIssuer) return false;
  if (before.nodeId === nextIssuer) return true;
  const origin = (nodeId: NodeId) => archive.nodes.find(row => row.executable.ok
    && row.executable.value.id === nodeId)?.executable;
  const first = origin(before.nodeId), second = origin(nextIssuer);
  return first?.ok && second?.ok
    && (first.value.revisionOf ?? first.value.id) === (second.value.revisionOf ?? second.value.id);
}

function findIssuance(board: GameState, id: InstanceId) {
  const actions = board.recordedDeckActions ?? [];
  const index = actions.findIndex(action => action.results.includes(id));
  const action = actions[index];
  if (!action?.nodeId) return;
  const ordinal = actions.slice(0, index).filter(row => row.nodeId === action.nodeId).length;
  return { ...action, ordinal, result: action.results.indexOf(id) };
}

function findContinuedResults(path: readonly ExecutableNode[], state: GameState,
  priorNodes: ReadonlyMap<NodeId, NodeId>) {
  const issued = new Map<InstanceId, NodeId>();
  for (const { id, clauses } of path) {
    for (const op of clauses.flatMap(clause => clause.operations)) {
      if (!('results' in op)) continue;
      op.results.forEach(result => {
        if (result.kind === 'unknown') issued.set(result.resultId, id);
      });
    }
  }
  // 名前を直して再生できたドローは、旧版の同じ発行元と照らし合わせる。
  return new Set(state.recordedDeckActions?.flatMap(({ nodeId, results }) => {
    const source = nodeId && (priorNodes.get(nodeId) ?? nodeId);
    return results.filter(id => id && source && issued.get(id) === source);
  }));
}
