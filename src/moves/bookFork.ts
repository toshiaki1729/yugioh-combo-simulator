import { forkBranch, refuseRecord, type BranchId, type Catalog, type DecodeResult,
  type ForkPoint, type GameState, type HistoryNode, type NodeId } from '../core';
import type { CardLookup } from '../deck';
import { readBookArchive } from './bookArchive';
import { openBookBranch, replayBookRevision, stripBookLanding } from './bookEditor';
import { getBookRevision, INITIAL_BRANCH_REVISION, writeBookHead, type BookEditor, type RouteBook }
  from './routeBook';
import type { RouteSession } from './routeSession';

/** 選択の分岐では、元の選択の直前の盤面で差し替える一手を入力する。 */
export type BookForkRequest = Extract<ForkPoint, { kind: 'window' }>
  | (Extract<ForkPoint, { kind: 'choice' }> & {
    replace: (prefix: RouteSession) => DecodeResult<RouteSession>;
  });

/** 選択したノードの直前までを再生し、同じ操作に含まれる先行パスも残す。 */
export function openChoicePrefix(book: RouteBook, source: BranchId,
  origin: NodeId, catalog: Catalog, getCard: CardLookup): DecodeResult<RouteSession> {
  let before: GameState | undefined;
  const opened = replayBookRevision(book, source, catalog, getCard, (id, state) => {
    if (origin === id) before = state;
  });
  if (!opened.ok) return opened;
  if (!before) return refuseRecord('missing-entry', ['fork'], origin);
  const session = opened.value;
  const index = session.nodes.findIndex(node => node.executable.id === origin);
  const nodes = session.nodes.slice(0, index);
  const shared = new Set(nodes.map(row => row.executable.id));
  const actions = session.actions.map(action => ({
    ...action, nodeIds: action.nodeIds.filter(id => shared.has(id)),
  })).filter(action => action.nodeIds.length);
  return { ok: true, value: { ...session, state: before, nodes, actions } };
}

/** 分岐案を別の正本に作る。呼び出し元は相手の発動を確定した時点で採用できる。 */
export function startBookFork(book: RouteBook, source: BranchId, request: BookForkRequest,
  catalog: Catalog, getCard: CardLookup): DecodeResult<BookEditor> {
  if (request.kind === 'window') return publishBookFork(book, source, request, catalog, getCard);
  const { replace, ...point } = request;
  const prefix = openChoicePrefix(book, source, point.alternativeNodeId ?? point.nodeId,
    catalog, getCard);
  if (!prefix.ok) return prefix;
  const changed = replace(prefix.value);
  if (!changed.ok) return changed;
  const records = changed.value.nodes.slice(prefix.value.nodes.length);
  if (records.length !== 1 || changed.value.actions.at(-1)?.before !== prefix.value.state) {
    return refuseRecord('node-id-mismatch', ['fork', 'alternative']);
  }
  return publishBookFork(book, source, { ...point, alternative: records[0].executable },
    catalog, getCard, records, changed.value.counter);
}

/** 元の選択と差し替えた一手をコアで照合し、チェーン終了までを一操作として保存する。 */
export function publishBookFork(book: RouteBook, source: BranchId,
  point: Parameters<typeof forkBranch>[3], catalog: Catalog, getCard: CardLookup,
  records: readonly HistoryNode[] = [], counter = BigInt(book.counter), derivedName?: string):
  DecodeResult<BookEditor> {
  const parent = getBookRevision(book, source);
  if (!parent.ok) return parent;
  const archive = readBookArchive(book);
  if (!archive.ok) return archive;
  const next = { id: `branch:move-${++counter}` as BranchId, revision: INITIAL_BRANCH_REVISION };
  const fork = forkBranch(archive.value, parent.value.branch, next, point, catalog);
  if (!fork.ok) return fork;
  const { path, branch } = fork.value;
  const shared = new Set(path.map(node => node.id));
  const actions: NodeId[][] = [];
  for (const group of parent.value.actions) {
    const prefix = group.filter(id => shared.has(id));
    if (point.kind === 'choice' && group.includes(point.alternativeNodeId ?? point.nodeId)) {
      prefix.push(...records.map(row => row.executable.id));
    }
    if (prefix.length) actions.push(prefix);
  }
  let nodes = book.nodes;
  if (records.length) {
    const alternative = { ...records[0], executable: path.at(-1)! };
    nodes = { ...nodes, ...Object.fromEntries([alternative, ...records.slice(1)].map(row =>
      [row.executable.id, stripBookLanding(row)])) };
  }
  const { id, revision } = parent.value.branch;
  const tip = records.at(-1)?.executable.id ?? branch.tip;
  const staged = writeBookHead(book, { branch: { ...branch, tip }, parent: { id, revision },
    actions, ...(derivedName && { derivedName }) }, counter, nodes);
  return openBookBranch(staged, next.id, catalog, getCard);
}
