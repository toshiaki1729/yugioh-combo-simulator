import type { CardData } from '../../carddb';
import { getAllowedSections, type DeckDraft, type DeckSection } from '../../deck';
import { deckScreenMessages as messages } from './deckScreenMessages';
import type { DeckActions } from './useDeckWorkspace';

/** 検索結果の 1 枚と、追加したときに呼ぶ操作。 */
export interface CardAddButtonsProps {
  card: CardData;
  cardLabel: string;
  format: DeckDraft['format'];
  onAdd: DeckActions['addCard'];
}

function AddButton({ card, cardLabel, section, onAdd }: Omit<CardAddButtonsProps, 'format'> & {
  section: DeckSection;
}) {
  function handleClick() {
    onAdd(section, card, cardLabel);
  }
  return (
    <button type="button" aria-label={messages.addLabels[section](cardLabel)} onClick={handleClick}>
      {messages.addButtons[section]}
    </button>
  );
}

/** そのカードを入れられる区分にだけ、追加のボタンを出す。 */
export function CardAddButtons({ card, cardLabel, format, onAdd }: CardAddButtonsProps) {
  return getAllowedSections(card, format).map(section => (
    <AddButton key={section} card={card} cardLabel={cardLabel} section={section} onAdd={onAdd} />
  ));
}
