import {
  checkReservedInstance, createRouteArchive, forkBranch, getProcessingLabels, projectLanding,
  readArchive, replayBranch,
  type Branch, type Catalog, type DecodeResult, type Diagnostic, type ForkPoint, type HistoryNode,
  type RouteArchive,
} from '../core';
import type { CardLookup } from '../deck';
import { isSameDeckVersion } from '../opening/recordedOpening';
import {
  clearTipLanding, getRouteStatus, readRouteCounter, type RouteSession,
} from './routeSession';
import { moveMessages, refuseMove } from './moveMessages';
import { createForkArchive } from './forkArchive';
import { getBoardCardName } from './board';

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
export function getRouteArchive(session: RouteSession): DecodeResult<RouteArchive> {
  const tip = session.nodes.at(-1)?.executable.id;
  if (!tip) return refuseMove('empty-route', ['nodes']);
  const { deck, opening, nodes, catalog, fork } = session;
  if (!fork) {
    const baseline: Branch = { id: 'branch:baseline', revision: '1', tip, context: deck.context,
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

/** 保存形式を読み戻して再生した着地点を、手順を増やさず先端に記録する。 */
export function recordLanding(session: RouteSession): DecodeResult<RouteSession> {
  const problem = getLandingProblem(session);
  if (problem) return { ok: false, diagnostic: problem };
  const archive = getRouteArchive(session);
  const unreadable = (diagnostic: Diagnostic) => ({
    ok: false as const, diagnostic: { ...diagnostic, reason: moveMessages.landingRecordInvalid },
  });
  if (!archive.ok) return unreadable(archive.diagnostic);
  const read = readArchive(JSON.parse(JSON.stringify(archive.value)));
  if (!read.ok) return unreadable(read.diagnostic);
  if (read.value.diagnostics.length) return unreadable(read.value.diagnostics[0]);
  const baseline = archive.value.index.baseline;
  const played = replayBranch(read.value, session.fork?.branch ?? baseline, session.catalog);
  if (!played.ok) return 'judgment' in played ? played : unreadable(played.diagnostic);
  const { state } = played.value;
  // 視点によって個体 ID が伏せられる前に、予約済みの個体を引いた結果にも使用指定を付ける。
  const reserved = state.cards.filter(card => card.location.zone === 'hand'
    && checkReservedInstance(state, card.instanceId, [], 'reserved-hand-choice'))
    .map(card => card.instanceId);
  const landing = projectLanding({ ...played.value, state: { ...state, reserved } },
    baseline, session.catalog, undefined, konamiId => getBoardCardName(session,
      { kind: 'known', konamiId }));
  const tip = session.nodes.at(-1)!;
  const labels = getProcessingLabels(tip.executable.processing, landing.manualNodeIds);
  const recorded: HistoryNode = { ...tip, historical: { ...tip.historical, labels, landing } };
  return { ok: true, value: { ...session, nodes: [...session.nodes.slice(0, -1), recorded] } };
}
