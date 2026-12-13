import type { Catalog } from '../catalog/definitions';
import { isRegisteredExtraDeckOriginal } from '../deck/deckInstances';
import { extraDeckTypes, readCardProperties } from '../state/cardProperties';
import type { CardIdentity, LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getRecordedOriginals, resolveRecordedReference } from '../state/recordedCards';
import { failOperation } from './operationMessages';

type Binding = LocatedCard & Pick<GameState['cards'][number], 'identity' | 'possibleInstances'>;

/** 手札・メインデッキの所在から非リンクと判定する前に、個体と登録内容を照合する。 */
export function checkMainDeckBinding(state: GameState, card: Binding, catalog: Catalog,
  name?: string) {
  const { zone } = card.location;
  if (zone !== 'hand' && zone !== 'deck') {
    return { ok: true, isLink: readCardProperties(card.identity, catalog).isLink } as const;
  }
  const players = Object.values(state.players);
  function isExtraIdentity(identity: CardIdentity) {
    const traits = readCardProperties(identity, catalog);
    return traits.isLink || traits.attributes?.rank !== undefined
      || traits.hasType(...extraDeckTypes)
      || (identity.kind === 'known' && players.some(player => player.registeredDeck?.entries.extra
        .some(entry => 'konamiId' in entry && entry.konamiId === identity.konamiId)));
  }
  const slot = state.cards.find(row => row.instanceId === card.instanceId);
  const originals = card.possibleInstances?.actual ?? (slot ? getRecordedOriginals(slot)
    : resolveRecordedReference(state, card.instanceId).originals) ?? [];
  const sources = state.identitySources ?? state.cards;
  const isExtraOriginal = originals.length > 0 && originals.every(id => {
    if (players.some(player => player.extraDeckOriginals?.includes(id)
      ?? (player.registeredDeck && isRegisteredExtraDeckOriginal(player.registeredDeck, id)))) {
      return true;
    }
    const original = sources.find(row => row.instanceId === id);
    return original && isExtraIdentity(original.identity);
  });
  if (isExtraIdentity(card.identity) || isExtraOriginal) {
    return failOperation('extra-deck-main-zone-invalid', card.instanceId, ['location'], name);
  }
  return { ok: true, isLink: false } as const;
}

/** 仮定や発動元の選択には所在の診断だけを返す。 */
export function checkMainDeckLocation(state: GameState, card: Binding, catalog: Catalog,
  name?: string) {
  const binding = checkMainDeckBinding(state, card, catalog, name);
  if (!binding.ok) return binding;
}
