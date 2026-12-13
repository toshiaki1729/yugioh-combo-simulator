import { collectPathConditions, forkBranch, refuseRecord, type Branch, type BranchId,
  type Catalog, type DecodeResult, type ForkPoint, type HistoryNode, type NodeId } from '../core';
import type { CardLookup } from '../deck';
import { readBookArchive } from './bookArchive';
import { openBookBranch, replayBookRevision, stripBookLanding } from './bookEditor';
import { getBookRevision, INITIAL_BRANCH_REVISION, refuseDamagedRoute, writeBookHead,
  type BookBranchRef, type BookEditor, type BookRevision, type RouteBook } from './routeBook';
import { forkMessages } from './forkMessages';
import { getBoardCardName } from './board';
import type { RouteSession } from './routeSession';

/** 選択の分岐では、元の選択の直前の盤面で差し替える一手を入力する。 */
export type BookForkRequest = Extract<ForkPoint, { kind: 'window' }>
  | (Extract<ForkPoint, { kind: 'choice' }> & {
    replace: (prefix: RouteSession) => DecodeResult<RouteSession>;
  });

/** 選択したノードの直前までを再生し、同じ操作に含まれる先行パスも残す。 */
export function openChoicePrefix(book: RouteBook, source: BranchId,
  origin: NodeId, catalog: Catalog, getCard: CardLookup): DecodeResult<RouteSession> {
  return replayBookRevision(book, source, catalog, getCard, undefined, origin);
}

/** 分岐案を別の正本に作る。呼び出し元は相手の発動を確定した時点で採用できる。 */
export function startBookFork(book: RouteBook, source: BranchId, request: BookForkRequest,
  catalog: Catalog, getCard: CardLookup): DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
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
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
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
  const { id, revision } = parent.value.branch;
  const added = records.map((row, index) => index ? row : { ...row, executable: path.at(-1)! });
  return storeBookFork(book, { branch, parent: { id, revision }, actions, derivedName },
    added, counter, catalog, getCard);
}

/** 操作や誘発順を訂正した場合も、分岐先で実際に選んだ内容を枝名にする。 */
export function getDecisionName(session: RouteSession, node: HistoryNode,
  decision: Extract<ForkPoint, { kind: 'decision' }>['decision']) {
  const point = node.executable.lifecycle;
  if (decision === 'triggerOrder' && 'triggerOrder' in point && point.triggerOrder) {
    const names = point.triggerOrder.map(({ effect }) => getBoardCardName(session,
      { kind: 'known', konamiId: effect.konamiId }));
    return forkMessages.triggerBranch(names.join(' → '));
  }
  return node.historical.summary;
}

/** どの分岐でも、操作の境界と経路の前提をまとめて保存し、再生してから返す。 */
export function storeBookFork(book: RouteBook, fork: { branch: Branch; parent: BookBranchRef;
  actions: BookRevision['actions']; derivedName?: string }, records: readonly HistoryNode[],
  counter: bigint, catalog: Catalog, getCard: CardLookup): DecodeResult<BookEditor> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const { branch, actions, parent, derivedName } = fork;
  const nodes = { ...book.nodes };
  for (const record of records) nodes[record.executable.id] = stripBookLanding(record);
  const tip = records.at(-1)?.executable.id ?? branch.tip;
  const pathConditions = collectPathConditions(actions.flat().map(id => nodes[id].executable));
  const staged = writeBookHead(book, { branch: { ...branch, tip, criticalWindows: [] },
    parent, actions, change: { kind: 'fork' }, ...(pathConditions.length && { pathConditions }),
    ...(derivedName && { derivedName }) }, counter, nodes);
  return openBookBranch(staged, branch.id, catalog, getCard);
}
