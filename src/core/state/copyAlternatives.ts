import type { InstanceId, Player } from '../identifiers';
import type { CardIdentity, LocatedCard } from './cards';
import type { GameState } from './gameState';
import { compareRecordedReferences, getRecordedOriginals,
  getRetiredResultOriginals, resolveRecordedReference } from './recordedCards';
import { matchesLocation } from './locations';

type CopyAlternative = { aliases: ReadonlySet<InstanceId>; identity?: CardIdentity };

/** 退役した結果を、継続する回数や制約の候補としてだけ照合する。 */
export function findPossibleRetiredCopies(state: GameState, source: LocatedCard,
  references: readonly InstanceId[]) {
  const retired = state.retiredDeckResults;
  const ids = retired?.length ? references.filter(id => retired.includes(id)) : [];
  if (!ids.length) return ids;
  const originals = state.identitySources ?? state.cards;
  const at = source.instanceId;
  const matches = resolveRecordedReference(state, at).slots.filter(index =>
    matchesLocation(state.cards[index].location, source.location));
  const pool = originals.some(card => card.instanceId === at)
    ? [at] : matches.flatMap(index => getRecordedOriginals(state.cards[index]));
  return ids.filter(id => {
    const known = getRetiredResultOriginals(state, id);
    return !known || pool.some(candidate => known.includes(candidate));
  });
}

/** ???????????????????????? */
export function getConcealedSlotIdentity(_state: GameState, _actor: Player,
  card: GameState['cards'][number]): Extract<CardIdentity, { kind: 'unresolved' }> | undefined {
  if (card.identity.kind === 'unresolved') return card.identity;
}

/** ???????????????????????????????????? */
export function listCopyAlternatives(state: GameState, _actor: Player, card: LocatedCard,
  references: ReadonlySet<InstanceId>): CopyAlternative[] {
  const { instanceId, location } = card;
  const direct = state.cards.find(row => row.instanceId === instanceId
    && matchesLocation(row.location, location));
  const certain = new Set<InstanceId>([instanceId]);
  const uncertain = new Set<InstanceId>();
  for (const reference of references) {
    const match = compareRecordedReferences(state, instanceId, reference);
    if (match === 'same') certain.add(reference);
    if (match === 'possible') uncertain.add(reference);
  }
  if (!uncertain.size) return [{ aliases: certain, identity: direct?.identity }];
  const sources = new Map((state.identitySources ?? state.cards)
    .map(row => [row.instanceId, row.identity]));
  const slots = resolveRecordedReference(state, instanceId).slots.filter(index =>
    matchesLocation(state.cards[index].location, location));
  const candidates = slots.flatMap(index => getRecordedOriginals(state.cards[index]));
  const originals = sources.has(instanceId) ? [instanceId] : [...new Set(candidates)];
  const uncertainResults = [...uncertain].filter(id => !sources.has(id));
  return originals.flatMap(id => {
    const aliases = new Set([...certain, ...uncertain.has(id) ? [id] : []]);
    const identity = sources.get(id);
    return uncertainResults.length ? [{ aliases, identity },
      { aliases: new Set([...aliases, ...uncertainResults]), identity }] : [{ aliases, identity }];
  });
}
