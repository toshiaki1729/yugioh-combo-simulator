import type { ReadArchive } from '../archive/readArchive';
import type { Catalog } from '../catalog/definitions';
import { matchesRecord } from '../decoding/recordEquality';
import { applyNode } from '../history/applyNode';
import type { HistoryNode } from '../history/history';
import type { InstanceId, NodeId } from '../identifiers';
import type { Diagnostic, DrawCorrectionReference } from '../judgment/judgment';
import type { RecordedOperation } from '../operations/operations';
import { issuedDeckSlots, type GameState } from '../state/gameState';
import { operationBoundaryObserver, readRecordedReferenceIds, recordedUseObserver,
  type ObservedReferenceState } from '../state/recordedReferenceUses';
import { bindRecordedChoice } from './checkChoiceBindings';
import { replayBeforeRecordedNode } from './recoverChoiceOrigins';
import type { Branch } from './route';
import { routeMessages } from './routeMessages';
import { readDrawCorrectionJudgment } from './replayBranch';

type DrawOperation = Extract<RecordedOperation, { kind: 'draw' }>;
type Action = readonly HistoryNode[];
type OperationAt = { nodeId: NodeId; path: Diagnostic['path']; operation: RecordedOperation };
type Boundary = { nodeId: NodeId; path?: Diagnostic['path'] };

function readOperations(rows: Action): OperationAt[] {
  return rows.flatMap(({ executable }) => executable.clauses.flatMap((clause, index) =>
    clause.operations.map((operation, offset) => ({ nodeId: executable.id, operation,
      path: ['clauses', index, 'operations', offset] }))));
}

function readDraws(operations: readonly OperationAt[]) {
  return operations.filter((op): op is OperationAt & { operation: DrawOperation } =>
    op.operation.kind === 'draw');
}

/** 再入力で付け直した結果 ID を除き、ドローの記録が同じかを調べる。 */
export function matchesRecordedDraw(before: DrawOperation, after: DrawOperation) {
  const describe = ({ results }: DrawOperation) => results.map(result => result.kind === 'unknown'
    ? { candidates: [...result.candidates].sort(), owner: result.owner } : result.instanceId);
  return before.player === after.player && matchesRecord(describe(before), describe(after));
}

function traceDrawReferences(archive: ReadArchive, branch: Branch, rows: Action,
  catalog: Catalog, fallback: GameState, boundary: Boundary) {
  const first = boundary.nodeId;
  const prefix = replayBeforeRecordedNode(archive, first, catalog, branch);
  const originals = new Set<InstanceId>();
  const rememberOriginals = (state: GameState) => {
    for (const card of state.identitySources ?? state.cards) originals.add(card.instanceId);
  };
  const readEarlier = (state: GameState) => new Set<InstanceId>([
    ...state.cards.flatMap(card => [card.instanceId, ...card.recordedAliases ?? []]),
    ...state.retiredDeckResults ?? [],
  ]);
  const originalBoard = prefix ? prefix.state : fallback;
  rememberOriginals(originalBoard);
  let earlier = prefix && boundary.path?.length !== 0 ? undefined : readEarlier(originalBoard);
  let board: GameState | undefined = prefix
    ? { ...prefix.state, [issuedDeckSlots]: new Set<InstanceId>() } : undefined;
  const affected = new Set<NodeId>();
  for (const row of rows.slice(rows.findIndex(row => row.executable.id === first))) {
    const node = row.executable;
    const references = new Set<InstanceId>();
    const observe = (id: InstanceId, state?: GameState) => {
      if (earlier && (!earlier.has(id) || state?.[issuedDeckSlots]?.has(id))) references.add(id);
    };
    for (const premise of node.premises) {
      if (premise.kind === 'introduce') {
        premise.cards.forEach(card => originals.add(card.instanceId));
      }
    }
    readRecordedReferenceIds(node).forEach(id => observe(id, board));
    if (board && prefix && row.historical.operationsApplied !== false) {
      const observed: ObservedReferenceState = { ...board,
        [operationBoundaryObserver]: (state, at) => {
          if (node.id === first && matchesRecord(boundary.path, at)) {
            earlier = readEarlier(state);
            state[issuedDeckSlots] = new Set();
          }
        },
        [recordedUseObserver]: (id, _reference, state) => observe(id, state) };
      const bound = bindRecordedChoice(archive, prefix.branch, node, observed, prefix.catalog, []);
      const replayed = bound.ok && applyNode(observed, bound.value, prefix.catalog, 'replay');
      board = replayed && replayed.ok ? replayed.value : undefined;
      if (board) {
        rememberOriginals(board);
        board[issuedDeckSlots]?.forEach(id => earlier?.delete(id));
      }
    } else {
      board = undefined;
    }
    earlier ??= readEarlier(board ?? originalBoard);
    if ([...references].some(id => !originals.has(id))) affected.add(node.id);
  }
  return affected;
}

function findChangedDraw(oldRows: Action, submittedRows: Action) {
  const before = readOperations(oldRows), after = readOperations(submittedRows);
  const draws = readDraws(before), corrected = readDraws(after);
  let offset = 0;
  while (draws[offset] && corrected[offset]
    && matchesRecordedDraw(draws[offset].operation, corrected[offset].operation)) offset++;
  const draw = draws[offset] ?? corrected[offset];
  if (!draw || !submittedRows.length) return;
  const replacement = corrected[offset];
  const anchor = replacement?.nodeId ?? submittedRows.at(-1)!.executable.id;
  const end = oldRows.at(-1)?.executable.id;
  const boundary = draws[offset] ?? before[after.indexOf(replacement)] ?? (end && { nodeId: end });
  const reference: DrawCorrectionReference = { nodeId: anchor, player: draw.operation.player,
    index: corrected.slice(0, offset).filter(draw => draw.nodeId === anchor).length };
  return { boundary, reference };
}

/** 両方の訂正経路で、未入力の手の保留を引き継いで理由の位置を更新する。 */
export function planDrawHolds(archive: ReadArchive, catalog: Catalog, prefix: GameState,
  old: { branch: Branch; actions: readonly Action[] }, actions: readonly Action[], index: number,
  previous: ReadonlyMap<NodeId, NodeId>, submitted: ReadonlySet<NodeId>, isInsertion: boolean) {
  const oldRows = old.actions.flat();
  const oldById = new Map(oldRows.map(row => [row.executable.id, row]));
  const changed = findChangedDraw(isInsertion ? [] : old.actions[index], actions[index]);
  const suffix = old.actions.slice(index).flat();
  const boundary = changed?.boundary ?? { nodeId: suffix[0].executable.id, path: [] };
  const affected = changed && traceDrawReferences(archive, old.branch, suffix, catalog,
    prefix, boundary);
  const nextByPrevious = new Map([...previous].map(([id, prior]) => [prior, id]));
  const correction = changed && formatDrawHold({ code: 'draw-correction-recheck', path: [],
    reason: '', drawCorrection: changed.reference }, actions, nextByPrevious);
  const issues = new Map<NodeId, Diagnostic>();
  for (const { executable: { id } } of actions.slice(index).flat()) {
    const source = previous.get(id);
    if (!source || submitted.has(id)) continue;
    const oldRow = oldById.get(source);
    const held = oldRow && readDrawCorrectionJudgment(oldRow.historical);
    const diagnostic = correction && affected?.has(source) ? correction
      : held && formatDrawHold(held.finding, actions, nextByPrevious);
    if (diagnostic) issues.set(id, { ...diagnostic, nodeId: id });
  }
  return { issues, correction };
}

function formatDrawHold(diagnostic: Diagnostic, actions: readonly Action[],
  renamed: ReadonlyMap<NodeId, NodeId>): Diagnostic {
  const anchor = diagnostic.drawCorrection;
  if (!anchor) return diagnostic;
  const nodeId = renamed.get(anchor.nodeId) ?? anchor.nodeId;
  let number = 1;
  for (const [move, rows] of actions.entries()) {
    for (const row of rows) {
      const draws = readDraws(readOperations([row]));
      if (row.executable.id === nodeId) {
        number += draws.slice(0, anchor.index)
          .filter(draw => draw.operation.player === anchor.player).length;
        return { ...diagnostic, drawCorrection: { ...anchor, nodeId }, reason:
          routeMessages['draw-correction-recheck'](move + 1, number, anchor.player) };
      }
      if (row.historical.operationsApplied !== false) {
        number += draws.filter(draw => draw.operation.player === anchor.player).length;
      }
    }
  }
  return diagnostic;
}
