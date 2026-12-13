import { matchesRecord } from '../decoding/recordEquality';
import type { OccurrenceId } from '../identifiers';
import type { ActiveRestriction } from '../operations/operations';
import { referencesRestrictionSource } from '../operations/restrictions';
import type { FieldOccurrence, LocatedCard } from '../state/cards';
import { isField } from '../state/locations';
import type { Landing, LandingCard } from './route';
import { DEFAULT_LANDING_VIEWER } from './route';
import { routeMessages } from './routeMessages';

function findPlacement(landing: Landing, occurrenceId: OccurrenceId) {
  for (const { location } of landing.cards) {
    if (isField(location) && location.occurrenceId === occurrenceId) return location;
  }
}

// 場を離れる前に消費した回数は、同じ個体が同じ枠に戻っても今の登場の回数とは異なる。
function describeOccurrence({ instanceId, occurrenceId }: FieldOccurrence, landing: Landing) {
  return { instanceId, isCurrent: findPlacement(landing, occurrenceId) !== undefined };
}

function describeCard(card: LocatedCard, landing: Landing) {
  const { location } = card;
  if (isField(location)) return { ...card, location: { ...location, occurrenceId: undefined } };
  if (location.zone !== 'material') return card;
  return { ...card, location: { ...location, host: describeOccurrence(location.host, landing) } };
}

function describeRestriction(rule: ActiveRestriction, landing: Landing) {
  const { definition, player, source } = rule;
  const { location } = source;
  if (definition.starts === 'fieldEntry' && isField(location)) {
    const occurrence = { instanceId: source.instanceId, occurrenceId: location.occurrenceId };
    return { definition, player, source: describeOccurrence(occurrence, landing) };
  }
  const hasCurrentSource = isField(location) && referencesRestrictionSource(rule)
    && findPlacement(landing, location.occurrenceId) !== undefined;
  return { definition, player, source: describeCard(source, landing), hasCurrentSource };
}

/** 同じ視点の着地点を比較する。所在・素材の重ね先・手札の使用可否もカードの差分に含む。 */
export function compareLandings(before: Landing, after: Landing) {
  if ((before.viewer ?? DEFAULT_LANDING_VIEWER) !== (after.viewer ?? DEFAULT_LANDING_VIEWER)) {
    const code = 'landing-viewer-mismatch';
    return { ok: false, diagnostic: { code, path: ['after', 'viewer'],
      reason: routeMessages[code] } } as const;
  }
  // 比較にだけ枝固有の識別子を除いた値を使い、差分には元の記録を返す。
  function compareEntries<T>(left: readonly T[], right: readonly T[],
    describe: (entry: T, landing: Landing) => unknown = entry => entry) {
    const remaining = right.map(entry => ({ entry, value: describe(entry, after) }));
    const removed = left.filter(entry => {
      const value = describe(entry, before);
      const index = remaining.findIndex(other => matchesRecord(value, other.value));
      if (index < 0) return true;
      remaining.splice(index, 1);
      return false;
    });
    return { removed, added: remaining.map(({ entry }) => entry) };
  }
  const cards = compareEntries(before.cards, after.cards, describeCard);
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
    usages: compareEntries(before.usages, after.usages, (usage, landing) => {
      const { subject } = usage;
      if (subject.scope !== 'occurrence') return usage;
      return { ...usage, subject: { ...subject,
        occurrence: describeOccurrence(subject.occurrence, landing) } };
    }),
    restrictions: compareEntries(before.restrictions, after.restrictions, describeRestriction),
    negatedEffects: compareEntries(before.negatedEffects ?? [], after.negatedEffects ?? [],
      ({ startsAt, occurrence, source, ...period }, landing) => ({
        ...period, occurrence: describeOccurrence(occurrence, landing),
        source: source && describeCard(source, landing),
      })),
    manualNodeIds: compareEntries(before.manualNodeIds, after.manualNodeIds),
    unresolved: compareEntries(before.unresolved, after.unresolved),
  };
  return { ok: true, value } as const;
}
