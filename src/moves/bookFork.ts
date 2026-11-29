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

function replaceChoice(book: RouteBook, source: BranchId,
  request: Extract<BookForkRequest, { kind: 'choice' }>, catalog: Catalog, getCard: CardLookup) {
  const origin = request.alternativeNodeId ?? request.nodeId;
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
  const replaced = request.replace({ ...session, state: before, nodes, actions });
  if (!replaced.ok) return replaced;
  if (replaced.value.nodes.length !== index + 1
    || replaced.value.actions.at(-1)?.before !== before) {
    return refuseRecord('node-id-mismatch', ['fork', 'alternative']);
  }
  return { ok: true, value: { record: replaced.value.nodes[index],
    counter: replaced.value.counter } } as const;
}

/** 分岐案を別の正本に作る。呼び出し元は相手の発動を確定した時点で採用できる。 */
export function startBookFork(book: RouteBook, source: BranchId, request: BookForkRequest,
  catalog: Catalog, getCard: CardLookup): DecodeResult<BookEditor> {
  const parent = getBookRevision(book, source);
  if (!parent.ok) return parent;
  const archive = readBookArchive(book);
  if (!archive.ok) return archive;
  let counter = BigInt(book.counter);
  let replacement: HistoryNode | undefined;
  let point: Parameters<typeof forkBranch>[3];
  if (request.kind === 'choice') {
    const changed = replaceChoice(book, source, request, catalog, getCard);
    if (!changed.ok) return changed;
    counter = changed.value.counter;
    replacement = changed.value.record;
    const { replace, ...origin } = request;
    point = { ...origin, alternative: replacement.executable };
  } else point = request;
  const next = { id: `branch:move-${++counter}` as BranchId, revision: INITIAL_BRANCH_REVISION };
  const fork = forkBranch(archive.value, parent.value.branch, next, point, catalog);
  if (!fork.ok) return fork;
  const { path, branch } = fork.value;
  const shared = new Set(path.map(node => node.id));
  const actions: NodeId[][] = [];
  for (const group of parent.value.actions) {
    const prefix = group.filter(id => shared.has(id));
    if (request.kind === 'choice' && group.includes(request.alternativeNodeId ?? request.nodeId)) {
      prefix.push(branch.tip);
    }
    if (prefix.length) actions.push(prefix);
  }
  let nodes = book.nodes;
  if (replacement) {
    const alternative = { ...replacement, executable: path.at(-1)! };
    nodes = { ...nodes, [branch.tip]: stripBookLanding(alternative) };
  }
  const { id, revision } = parent.value.branch;
  const staged = writeBookHead(book, { branch, parent: { id, revision }, actions },
    counter, nodes);
  return openBookBranch(staged, next.id, catalog, getCard);
}
