import { decodeHistoryNode, describeAttributePremise, FIRST_TURN, getProcessingLabels,
  matchesRecord, routeMessages, type Landing, type UsageTransition } from '../core';
import { labelLandingUsage } from './landingRecord';
import type { BookRevision, RouteBook } from './routeBook';

/** 一部しか読めない一覧と、全件を確認した空の一覧を区別する。 */
export type Availability = 'recorded' | 'derived' | 'partial' | 'unavailable' | 'absent';

/** 読み取れた件数と、一覧への該当を判定できなかった記録の有無を使う。 */
export function listAvailability(count: number, hasGap: boolean,
  source: Availability): Availability {
  if (!hasGap) return source;
  return count ? 'partial' : 'unavailable';
}

// 同じ回数を共有する効果の予約や解除は、着地点の消費回数に含まれない。
function identifyUsage(usage: Landing['usages'][number],
  consumed: readonly { turn: number; entry: UsageTransition }[], hasGap: boolean) {
  const matches = consumed.filter(({ turn, entry }) => turn === usage.turn
    && matchesRecord(entry.subject, usage.subject));
  const first = matches[0]?.entry.effect;
  const effect = matches.length === usage.consumed
    && matches.every(({ entry }) => matchesRecord(entry.effect, first)) ? first : undefined;
  let effectAvailability: Availability = effect ? 'derived' : 'unavailable';
  // カード名単位の召喚制限は効果を消費せずに回数だけを記録する。
  if (!hasGap && !matches.length && usage.subject.scope === 'cardName') {
    effectAvailability = 'absent';
  }
  return { ...labelLandingUsage(usage), effect, effectAvailability };
}

/** 手順の片方だけが読める記録は履歴表示に残し、比較には完全な記録だけを使う。 */
export function readComparisonPath(book: RouteBook, row: BookRevision, blocked: number,
  landing?: Landing) {
  const actions = blocked < 0 ? row.actions : row.actions.slice(0, blocked);
  const assumptions = new Set<string>();
  const labels = new Set<string>();
  const consumed: { turn: number; entry: UsageTransition }[] = [];
  let turn = FIRST_TURN;
  let hasGap = false;
  for (const id of actions.flat()) {
    const node = decodeHistoryNode(book.nodes[id], ['nodes', id]);
    if (!node.ok) {
      hasGap = true;
      continue;
    }
    const { historical, executable } = node.value;
    historical.labels.forEach(label => labels.add(label));
    for (const entry of executable.usageTransitions) {
      // 読めない手順でターンが変わった可能性がある。
      if (!hasGap && (entry.transition === 'confirm' || entry.transition === 'consume')) {
        consumed.push({ turn, entry });
      }
    }
    if (executable.lifecycle.kind === 'endTurn') turn++;
    for (const premise of executable.premises) {
      const notes = premise.kind === 'assumeAttributes' ? describeAttributePremise(premise)
        : premise.assumptions;
      for (const note of notes) assumptions.add(note);
      if (premise.kind === 'assumeDeckIdentity') {
        assumptions.add(routeMessages['deck-identity-premise'](premise.cardName));
      }
    }
  }
  const manual = getProcessingLabels({ mode: 'automatic' }, landing?.manualNodeIds ?? []);
  manual.forEach(label => labels.add(label));
  const usages = landing?.usages.map(usage => identifyUsage(usage, consumed, hasGap));
  const restrictionSources = landing?.restrictions.map(({ id, source }) => {
    const card = landing.cards.find(item => item.instanceId === source.instanceId);
    const name = card?.identity.kind === 'known' ? card.displayName : undefined;
    const availability: Availability = name ? 'derived' : 'unavailable';
    return { id, name, availability };
  });
  return { assumptions: [...assumptions], labels: [...labels], usages, restrictionSources,
    availability: {
      assumptions: listAvailability(assumptions.size, hasGap, 'derived'),
      labels: listAvailability(labels.size, hasGap, manual.length ? 'derived' : 'recorded'),
    } };
}
