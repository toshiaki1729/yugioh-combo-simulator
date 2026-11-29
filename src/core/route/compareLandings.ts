import { matchesRecord } from '../decoding/recordEquality';
import type { Landing, LandingCard } from './route';
import { DEFAULT_LANDING_VIEWER } from './route';
import { routeMessages } from './routeMessages';

function compareEntries<T>(before: readonly T[], after: readonly T[]) {
  const added = [...after];
  const removed = before.filter(entry => {
    const index = added.findIndex(other => matchesRecord(entry, other));
    if (index < 0) return true;
    added.splice(index, 1);
    return false;
  });
  return { removed, added };
}

/** 同じ視点の着地点を比較する。所在・素材の重ね先・手札の使用可否もカードの差分に含む。 */
export function compareLandings(before: Landing, after: Landing) {
  if ((before.viewer ?? DEFAULT_LANDING_VIEWER) !== (after.viewer ?? DEFAULT_LANDING_VIEWER)) {
    const code = 'landing-viewer-mismatch';
    return { ok: false, diagnostic: { code, path: ['after', 'viewer'],
      reason: routeMessages[code] } } as const;
  }
  const cards = compareEntries(before.cards, after.cards);
  const zones = new Set([...cards.removed, ...cards.added].map(card => card.location.zone));
  function selectCards(predicate: (card: LandingCard) => boolean) {
    return { removed: cards.removed.filter(predicate), added: cards.added.filter(predicate) };
  }
  const value = {
    opponentDrawCount: { before: before.opponentDrawCount, after: after.opponentDrawCount },
    zones: [...zones].map(zone => ({ zone, ...selectCards(card => card.location.zone === zone) })),
    materials: selectCards(card => card.location.zone === 'material'),
    hand: { available: selectCards(card => card.use === 'available'),
      reserved: selectCards(card => card.use === 'reserved') },
    usages: compareEntries(before.usages, after.usages),
    restrictions: compareEntries(before.restrictions, after.restrictions),
    negatedEffects: compareEntries(before.negatedEffects ?? [], after.negatedEffects ?? []),
    manualNodeIds: compareEntries(before.manualNodeIds, after.manualNodeIds),
    unresolved: compareEntries(before.unresolved, after.unresolved),
  };
  return { ok: true, value } as const;
}
