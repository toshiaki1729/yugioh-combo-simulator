import {
  checkReservedInstance, createRouteArchive, forkBranch, getPathEvidenceIds, getMoveLabels,
  projectLanding,
  readArchive, replayBranch,
  type Branch, type Catalog, type DecodeResult, type Diagnostic, type ForkPoint, type HistoryNode,
  type BaselineReference, type Player, type ReplayedBranch,
  type ReadArchive, type RouteArchive,
} from '../core';
import type { CardLookup } from '../deck';
import { isSameDeckVersion } from '../opening/recordedOpening';
import {
  clearTipLanding, getRouteStatus, readRouteCounter, type RouteSession,
} from './routeSession';
import { moveMessages, refuseMove } from './moveMessages';
import { createForkArchive } from './forkArchive';
import { getBoardCardName } from './board';
import { BASELINE_BRANCH_ID, INITIAL_BRANCH_REVISION } from './routeBook';

type BranchRef = Pick<Branch, 'id' | 'revision'>;

/** 分岐点までを共有し、その先や兄弟の枝で使った識別子も予約して続きを始める。 */
export function startWindowFork(archive: RouteArchive, source: BranchRef, next: BranchRef,
  point: Extract<ForkPoint, { kind: 'window' }>, catalog: Catalog, getCard: CardLookup):
  DecodeResult<RouteSession> {
  const read = readArchive(archive);
  if (!read.ok) return read;
  if (read.value.diagnostics.length) return { ok: false, diagnostic: read.value.diagnostics[0] };
  const fork = forkBranch(read.value, source, next, point, catalog);
  if (!fork.ok) return fork;
  const { branch, path, state } = fork.value;
  const opening = archive.openings.find(entry => entry.id === branch.openingId)!;
  const deck = archive.decks.find(entry => isSameDeckVersion(entry, opening.deck))!;
  const records = new Map(archive.nodes.map(record => [record.executable.id, record]));
  const nodes = clearTipLanding(path.map(node => records.get(node.id)!));
  const evidence = new Map([...archive.evidence, ...catalog.evidence].map(row => [row.id, row]));
  return { ok: true, value: { deck, opening, getCard, nodes, state, actions: [],
    catalog: { ...catalog, evidence: [...evidence.values()] }, counter: readRouteCounter(archive),
    fork: { archive, branch } } };
}

/** 分岐元の全経路と出典を保ち、現在の先端までの記録をアーカイブにする。 */
export function getRouteArchive(session: RouteSession):
  DecodeResult<RouteArchive> & { branch?: BranchRef } {
  if (session.bookContext) return session.bookContext.archiveFor(session);
  const tip = session.nodes.at(-1)?.executable.id;
  if (!tip) return refuseMove('empty-route', ['nodes']);
  const { deck, opening, nodes, catalog, fork } = session;
  if (!fork) {
    const baseline: Branch = { id: BASELINE_BRANCH_ID, revision: INITIAL_BRANCH_REVISION,
      tip, context: deck.context,
      openingId: opening.id, fork: null, criticalWindows: [], memo: [] };
    return createRouteArchive(baseline, { decks: [deck], openings: [opening], nodes,
      evidence: catalog.evidence });
  }
  return createForkArchive(session, fork.archive, { ...fork.branch, tip });
}

/** 先端の有無と、応答・誘発の処理が残っているかを確認する。 */
export function getLandingProblem(session: RouteSession) {
  const { hasPendingTrigger, hasOpenChain } = getRouteStatus(session);
  if (!session.nodes.length) return refuseMove('empty-route', ['nodes']).diagnostic;
  if (hasPendingTrigger) {
    return refuseMove('trigger-pending', ['pendingTriggers']).diagnostic;
  }
  if (hasOpenChain) return refuseMove('chain-open', ['chain']).diagnostic;
}

function findLandingDiagnostic(session: RouteSession, archive: RouteArchive, read: ReadArchive,
  branch: BranchRef) {
  if (!session.bookContext || !read.diagnostics.length) return read.diagnostics[0];
  const path = new Set(session.nodes.map(record => record.executable.id));
  const sources = getPathEvidenceIds(read, path);
  return read.diagnostics.find(({ path: [section, index] }) => {
    if (section === 'nodes' && typeof index === 'number') {
      return path.has(archive.index.nodeIds[index]);
    }
    if (section === 'branches' && typeof index === 'number') {
      const ref = archive.index.branches[index];
      return ref.id === branch.id && ref.revision === branch.revision;
    }
    if (section === 'evidence' && typeof index === 'number') {
      return sources.has(archive.evidence[index].id);
    }
    return section === 'decks' || section === 'openings';
  });
}

/** 保存形式を読み戻して再生した着地点を、手順を増やさず先端に記録する。 */
export function recordLanding(session: RouteSession): DecodeResult<RouteSession> {
  const diagnostic = session.bookContext?.readOnly;
  if (diagnostic) return { ok: false, diagnostic };
  const problem = getLandingProblem(session);
  if (problem) return { ok: false, diagnostic: problem };
  // 着地点を記録し直すときは、以前の着地点に固定した比較元を引き継がない。
  const archive = getRouteArchive(session.bookContext
    ? { ...session, nodes: clearTipLanding(session.nodes) } : session);
  const unreadable = (diagnostic: Diagnostic) => ({
    ok: false as const, diagnostic: { ...diagnostic, reason: moveMessages.landingRecordInvalid },
  });
  if (!archive.ok) return unreadable(archive.diagnostic);
  const read = readArchive(JSON.parse(JSON.stringify(archive.value)));
  if (!read.ok) return unreadable(read.diagnostic);
  const baseline = archive.value.index.baseline;
  const ref = archive.branch ?? session.bookContext?.ref ?? session.fork?.branch;
  const branch = session.bookContext && ref?.id === baseline.id ? baseline : ref ?? baseline;
  const invalid = findLandingDiagnostic(session, archive.value, read.value, branch);
  if (invalid) return unreadable(invalid);
  const played = replayBranch(read.value, branch, session.catalog);
  if (!played.ok) return 'judgment' in played ? played : unreadable(played.diagnostic);
  const landing = projectSessionLanding(session, played.value, baseline);
  const tip = session.nodes.at(-1)!;
  const labels = getMoveLabels(tip.executable, landing.manualNodeIds);
  const recorded: HistoryNode = { ...tip, historical: { ...tip.historical, labels, landing } };
  return { ok: true, value: { ...session, nodes: [...session.nodes.slice(0, -1), recorded] } };
}

/** 通常入力と訂正後の着地点で、同じ手札の使用指定とカード名を使う。 */
export function projectSessionLanding(session: RouteSession, replay: ReplayedBranch,
  baseline: BaselineReference, viewer?: Player) {
  const { state } = replay;
  // 視点によって個体 ID が伏せられる前に、予約済みの個体を引いた結果にも使用指定を付ける。
  const reserved = state.cards.filter(card => card.location.zone === 'hand'
    && checkReservedInstance(state, card.instanceId, [], 'reserved-hand-choice'))
    .map(card => card.instanceId);
  return projectLanding({ ...replay, state: { ...state, reserved } },
    baseline, session.catalog, viewer, konamiId => getBoardCardName(session,
      { kind: 'known', konamiId }));
}
