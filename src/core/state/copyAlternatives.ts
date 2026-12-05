import type { InstanceId, Player } from '../identifiers';
import type { CardIdentity, LocatedCard } from './cards';
import type { GameState, IdentityLayout } from './gameState';
import { couldSelectSameCard, getSelectionSlots } from './confirmDeckSelection';
import { getRuleLayouts } from './identityLayouts';
import { getCandidates } from './instanceAssignments';
import { matchesLocation } from './locations';

type CopyAlternative = { aliases: ReadonlySet<InstanceId>; identity?: CardIdentity };

/** 結果 ID が各配置で指す枠を優先し、盤面上の枠を既定とする。 */
export function getReferencedSlot(layout: IdentityLayout, id: InstanceId, slot: number) {
  const bound = layout.bindings.findIndex(row => row.includes(id));
  return bound >= 0 ? bound : slot;
}

/** 非公開の枠は、盤面で表示に使う元個体の ID から名前を推定しない。 */
export function selectsConcealedSlot(card: GameState['cards'][number], actor: Player) {
  const { location } = card;
  return !card.knownTo.includes(actor) && (location.zone === 'hand'
    || ('face' in location && location.face === 'down'));
}

/** 非公開の枠で選ぶ側から見てあり得る元個体を返す。 */
export function getConcealedSlotIdentity(state: GameState, actor: Player,
  card: GameState['cards'][number]): Extract<CardIdentity, { kind: 'unresolved' }> | undefined {
  if (!selectsConcealedSlot(card, actor)) return;
  const slot = state.cards.indexOf(card);
  if (slot < 0) return;
  const layouts = getRuleLayouts(state, actor);
  const candidates = layouts.length
    ? [...new Set(layouts.flatMap(layout =>
      layout.domains[getReferencedSlot(layout, card.instanceId, slot)]))]
    : getCandidates(card, actor);
  return { kind: 'unresolved', candidates };
}

/** 同じ配置で成り立つ元個体の属性と参照を組にして返す。 */
export function listCopyAlternatives(state: GameState, actor: Player, card: LocatedCard,
  references: ReadonlySet<InstanceId>): CopyAlternative[] {
  const { instanceId: id, location } = card;
  const sources = new Map((state.identitySources ?? state.cards)
    .map(row => [row.instanceId, row.identity]));
  const direct = state.cards.findIndex(row => row.instanceId === id
    && matchesLocation(row.location, location));
  const concealed = direct >= 0 && selectsConcealedSlot(state.cards[direct], actor);
  if (!references.size && !concealed) {
    return [{ aliases: new Set([id]) }];
  }
  const namesOriginal = sources.has(id) && !concealed;
  const choices = new Map<string, CopyAlternative>();
  const layouts = getRuleLayouts(state, actor);
  for (const layout of layouts) {
    const selected = getReferencedSlot(layout, id, direct);
    for (const [slot, domain] of layout.domains.entries()) {
      if (!matchesLocation(state.cards[slot].location, location)) continue;
      if (namesOriginal ? !domain.includes(id) : slot !== selected) continue;
      const bindings = layout.bindings[slot].filter(alias => references.has(alias));
      const aliases = concealed && sources.has(id) ? bindings : [id, ...bindings];
      for (const source of namesOriginal ? [id] : domain) {
        const ids = new Set([...aliases, ...references.has(source) ? [source] : []]);
        const identity = sources.get(source);
        choices.set(JSON.stringify([[...ids].sort(), identity]), { aliases: ids, identity });
      }
    }
  }
  if (choices.size) return [...choices.values()];
  if (concealed) {
    return getCandidates(state.cards[direct], actor).map(source => ({
      aliases: new Set(sources.has(id) ? [source] : [id, source]),
      identity: sources.get(source),
    }));
  }
  const possible = new Set([id]);
  if (!layouts.length) {
    for (const reference of references) {
      const slots = getSelectionSlots(state, reference, actor);
      if (couldSelectSameCard(state, id, reference, actor) && (!slots.length
        || slots.some(slot => matchesLocation(state.cards[slot].location, location)))) {
        possible.add(reference);
      }
    }
  }
  const alternatives = possible.size > 1 ? [new Set([id]), possible] : [possible];
  const observed = state.cards[direct]?.possibleInstances?.[actor];
  const identity = namesOriginal ? sources.get(id)
    : observed && { kind: 'unresolved' as const, candidates: observed };
  return alternatives.map(aliases => ({ aliases, identity }));
}
