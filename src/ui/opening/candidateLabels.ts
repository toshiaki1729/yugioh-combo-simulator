import type { HandCardChoice } from '../../core';
import type { DeckDraft } from '../../deck';
import type { OpeningCandidate } from '../../opening';
import type { CardDb } from '../cards/useCardDb';
import { deckScreenMessages } from '../deck/deckScreenMessages';
import { getCardLabel } from '../deck/deckWorkspaceState';

/** 候補が指すメインデッキの行が同じか。 */
export function isSameChoice(left: HandCardChoice, right: HandCardChoice): boolean {
  if (left.kind === 'card') return right.kind === 'card' && left.konamiId === right.konamiId;
  if (left.kind === 'entry') return right.kind === 'entry' && left.entryIndex === right.entryIndex;
  return right.kind === 'unregistered';
}

function labelSlot(candidate: OpeningCandidate, entryIndex: number, draft: DeckDraft): string {
  // convertDeckDraft はメインの記名行の後に種類だけの枠を並べる。
  const slotIndex = entryIndex - draft.entries.main.length;
  const slot = draft.kindSlots[slotIndex];
  if (!slot) return candidate.label;
  const isKindShared = draft.kindSlots.filter(other => other.kind === slot.kind).length > 1;
  if (!isKindShared) return candidate.label;
  return deckScreenMessages.numberedSlot(slotIndex + 1, deckScreenMessages.slotKinds[slot.kind]);
}

/**
 * 候補の表示名。操作の名前で見分けられるよう、同じ日本語名の別カードには CID を、
 * 同じ種類の枠には登録の一覧と同じ位置を添える。
 */
export function labelCandidate(
  candidate: OpeningCandidate, draft: DeckDraft, cardDb: CardDb | undefined,
): string {
  const { card } = candidate;
  if (card.kind === 'entry') return labelSlot(candidate, card.entryIndex, draft);
  if (card.kind === 'unregistered' || !cardDb) return candidate.label;
  const data = cardDb.getCard(card.konamiId);
  return data ? getCardLabel(data, cardDb) : candidate.label;
}

/** 候補を区別できる文字列。React の key に使う。 */
export function getChoiceKey(card: HandCardChoice): string {
  if (card.kind === 'card') return `card-${card.konamiId}`;
  if (card.kind === 'entry') return `entry-${card.entryIndex}`;
  return 'unregistered';
}
