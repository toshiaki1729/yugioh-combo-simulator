import { getActiveRestrictions } from '../operations/restrictions';
import type { Catalog } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { collectManualNodeIds } from '../manual/manualLabels';
import type { CardIdentity } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getCandidates } from '../state/instanceAssignments';
import type { ReplayedBranch } from './replayBranch';
import type { BaselineReference, Landing, LandingCard } from './route';
import { DEFAULT_LANDING_VIEWER } from './route';
import { describeAttributePremise, routeMessages } from './routeMessages';
import { usesResponseRules, type ExecutableNode } from '../history/history';

function projectCards(state: GameState, catalog: Catalog, viewer: Player,
  getCardName?: (konamiId: number) => string | undefined) {
  const cards: LandingCard[] = [];
  const originals = state.identitySources ?? state.cards;
  const sources = new Map(originals.map(card => [card.instanceId, card]));
  const occupied = new Set(state.cards.map(card => card.instanceId));
  for (const entry of state.cards) {
    const { location, knownTo } = entry;
    if (location.zone === 'deck' || location.zone === 'side'
      || (location.zone === 'extra' && location.face === 'down')) continue;
    const candidates = getCandidates(entry, viewer);
    const owners = new Set(candidates.map(id => sources.get(id)?.owner));
    const owner = owners.size === 1 ? sources.get(candidates[0])?.owner ?? null : null;
    const first = sources.get(candidates[0])?.identity;
    let identity: CardIdentity = { kind: 'unresolved', candidates };
    const isVisible = knownTo.includes(viewer);
    if (isVisible && candidates.length === 1 && first) identity = first;
    else if (first?.kind === 'known' && candidates.every(id => {
      const source = sources.get(id);
      return (isVisible || source?.owner === viewer) && source?.identity.kind === 'known'
        && source.identity.konamiId === first.konamiId;
    })) identity = first;
    const displayName = identity.kind === 'known'
      ? getCardName?.(identity.konamiId)
        ?? catalog.cards.find(row => row.konamiId === identity.konamiId)?.name
        ?? routeMessages['unknown-card-name']
      : routeMessages['unknown-card-name'];
    let instanceId = entry.instanceId;
    if (!isVisible && candidates.length > 1 && sources.has(instanceId)) {
      let handle: InstanceId = `instance:landing-${cards.length}`;
      while (occupied.has(handle)) handle = `${handle}:`;
      occupied.add(handle);
      instanceId = handle;
    }
    const card = { instanceId, identity, owner, displayName,
      ...(identity.kind !== 'unresolved' && (candidates.length > 1 || candidates[0] !== instanceId)
        && { candidateInstances: candidates }) };
    if (location.zone === 'hand') {
      cards.push({ ...card, location, use: state.reserved.includes(entry.instanceId)
        ? 'reserved' : 'available' });
    } else {
      const projected = location.zone === 'banished' && !isVisible ? { ...location, player: owner }
        : location;
      cards.push({ ...card, location: projected });
    }
  }
  return cards;
}

/** 枝の注記と分けて、手順の前提と手動処理から引き継ぐ未確認条件を取り出す。 */
export function collectPathConditions(path: readonly ExecutableNode[]) {
  const unresolved = new Set<string>();
  for (const { processing, premises } of path) {
    for (const premise of premises) {
      if (premise.kind === 'assumeDeckIdentity') {
        unresolved.add(routeMessages['deck-identity-premise'](premise.cardName));
      }
      if (premise.kind === 'assumeAttributes') {
        describeAttributePremise(premise).forEach(note => unresolved.add(note));
      }
    }
    if (processing.mode !== 'manual') continue;
    processing.remainingUnknowns.forEach(note => unresolved.add(note));
  }
  return [...unresolved];
}

/** 比較に使う所在と記録者の注記を取り出し、各カードの正体は指定した側の知識で示す。 */
export function projectLanding({ state, branch, path }: ReplayedBranch, baseline: BaselineReference,
  catalog: Catalog, viewer: Player = branch.landingViewer ?? DEFAULT_LANDING_VIEWER,
  getCardName?: (konamiId: number) => string | undefined) {
  const cards = projectCards(state, catalog, viewer, getCardName);
  const manualNodeIds = collectManualNodeIds(path);
  const countsDraws = path.some(node => usesResponseRules(node.versions.evaluator));
  const opponentDrawCount = path.flatMap(node => node.clauses).flatMap(clause => clause.operations)
    .reduce((count, op) => count + (op.kind === 'draw' && op.player === 'opponent'
      ? op.results.length : 0), 0);
  const unresolved = new Set([...branch.notes?.unresolved ?? [], ...collectPathConditions(path)]);
  // 比較に含めるのは消費した回数だけ。解決待ちのリンクの仮押さえは盤面に残す。
  const usages = state.usages.filter(usage => usage.consumed > 0)
    .map(({ subject, turn, consumed }) => ({ subject, turn, consumed, reservations: [] }));
  const faceDownExtraCount = state.cards.filter(({ location }) => location.zone === 'extra'
    && location.face === 'down' && location.player === 'self').length;
  const reference = { id: baseline.id, revision: baseline.revision, tip: baseline.tip };
  // 親が無誘発ルートなら、共有手順の訂正で両方が改訂されても比較元は一つ。
  const parent = branch.landingParent?.id === baseline.id ? reference : branch.landingParent;
  return { viewer, cards, faceDownExtraCount, usages, declarations: state.declarations,
    ...(countsDraws && { opponentDrawCount }),
    restrictions: getActiveRestrictions(state, path.at(-1)?.versions.evaluator),
    negatedEffects: state.negatedEffects, manualNodeIds,
    interruptionDetails: branch.notes?.interruptionDetails ?? [], unresolved: [...unresolved],
    ...(branch.notes?.stopReason !== undefined && { stopReason: branch.notes.stopReason }),
    ...(branch.goal && { goal: branch.goal }), criticalWindows: branch.criticalWindows,
    baseline: reference, ...(parent && { parent }),
  } satisfies Landing;
}
