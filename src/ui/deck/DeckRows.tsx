import type { ChangeEvent } from 'react';
import { deckMessages, type DeckSection, type KindSlot, type NamedEntry, type SlotKind }
  from '../../deck';
import { cardKindLabels, cardSearchMessages } from '../cards/cardSearchMessages';
import type { CardDb } from '../cards/useCardDb';
import { deckScreenMessages as messages } from './deckScreenMessages';
import type { DeckActions } from './useDeckWorkspace';
import { REMOVE_BUTTON_ATTRIBUTE } from './useRemovalFocus';

const slotKinds = Object.keys(messages.slotKinds) as SlotKind[];

function CountControls({ target, copies, onChange, onRemove }: {
  target: string; copies: number; onChange: (copies: number) => void; onRemove: () => void;
}) {
  function handleDecrease() {
    if (copies <= 1) onRemove();
    else onChange(copies - 1);
  }
  function handleIncrease() {
    onChange(copies + 1);
  }
  const removeProps = { [REMOVE_BUTTON_ATTRIBUTE]: '' };
  return (
    <span className="DeckRow-controls">
      <span className="DeckRow-count tabular-nums">{messages.copies(copies)}</span>
      <button type="button" aria-label={messages.decrease(target)} onClick={handleDecrease}>
        {messages.decreaseButton}
      </button>
      <button type="button" aria-label={messages.increase(target)} onClick={handleIncrease}>
        {messages.increaseButton}
      </button>
      <button type="button" aria-label={messages.remove(target)} onClick={onRemove}
        {...removeProps}>
        {messages.removeButton}
      </button>
    </span>
  );
}

function describeDefinition(hasEffectDefinitions: boolean) {
  return hasEffectDefinitions
    ? cardSearchMessages.hasEffectDefinitions : cardSearchMessages.hasNoEffectDefinitions;
}

// 同じカードが複数の区分にあれば、操作の名前に区分を添えてどの行のボタンかを示す。
function describeRowTarget(
  name: string, konamiId: number, hasSameName: boolean, sectionName: string | undefined,
): string {
  if (!sectionName) return hasSameName ? messages.cardWithId(name, konamiId) : name;
  return hasSameName ? messages.cardWithIdAndSection(name, konamiId, sectionName)
    : messages.cardWithSection(name, sectionName);
}

/** 名前の分かっているカードの行が受け取るもの。onRemoving は行を外す直前に呼ぶ。 */
export interface DeckEntryRowProps {
  section: DeckSection;
  entry: NamedEntry;
  cardDb: CardDb | undefined;
  /** 同じ CID がほかの区分にもあるか。 */
  isInSeveralSections: boolean;
  hasEffectDefinitions: boolean | undefined;
  actions: DeckActions;
  onRemoving: () => void;
}

/** 名前の分かっているカードの 1 行。 */
export function DeckEntryRow({
  section, entry, cardDb, isInSeveralSections, hasEffectDefinitions, actions, onRemoving,
}: DeckEntryRowProps) {
  const card = cardDb?.getCard(entry.konamiId);
  const name = card?.name ?? deckMessages.cardById(entry.konamiId);
  const hasSameName = !!card && !!cardDb && cardDb.findByExactName(card.name).length > 1;
  const sectionName = isInSeveralSections ? deckMessages.sections[section] : undefined;
  const target = describeRowTarget(name, entry.konamiId, hasSameName, sectionName);

  function handleChange(copies: number) {
    actions.setCardCount(section, entry.konamiId, copies);
  }
  function handleRemove() {
    onRemoving();
    actions.removeCard(section, entry.konamiId);
  }
  return (
    <li className="DeckRow">
      <span className="DeckRow-name">{name}</span>
      {hasSameName && (
        <span className="DeckRow-note">{cardSearchMessages.cardId(entry.konamiId)}</span>
      )}
      {card && <span className="DeckRow-note">{cardKindLabels[card.kinds[0]]}</span>}
      {hasEffectDefinitions !== undefined && (
        <span className={hasEffectDefinitions ? 'DeckRow-note DeckRow-defined' : 'DeckRow-note'}>
          {describeDefinition(hasEffectDefinitions)}
        </span>
      )}
      <CountControls target={target} copies={entry.copies} onChange={handleChange}
        onRemove={handleRemove} />
    </li>
  );
}

/** 種類だけが分かっている枠の 1 行。同じ種類の枠が複数あれば、操作の名前に位置を添える。 */
export function KindSlotRow({ slot, slotIndex, isKindShared, actions, onRemoving }: {
  slot: KindSlot; slotIndex: number; isKindShared: boolean; actions: DeckActions;
  onRemoving: () => void;
}) {
  const kindLabel = messages.slotKinds[slot.kind];
  const position = slotIndex + 1;
  const target = isKindShared
    ? messages.numberedSlot(position, kindLabel) : messages.slot(kindLabel);

  function handleKindChange(event: ChangeEvent<HTMLSelectElement>) {
    actions.setKindSlot(slotIndex, event.target.value as SlotKind, slot.copies);
  }
  function handleChange(copies: number) {
    actions.setKindSlot(slotIndex, slot.kind, copies);
  }
  function handleRemove() {
    onRemoving();
    actions.removeKindSlot(slotIndex);
  }
  return (
    <li className="DeckRow">
      <select className="DeckRow-kind" aria-label={messages.slotKindLabel(position)}
        value={slot.kind} onChange={handleKindChange}>
        {slotKinds.map(kind => <option key={kind} value={kind}>{messages.slotKinds[kind]}</option>)}
      </select>
      <CountControls target={target} copies={slot.copies} onChange={handleChange}
        onRemove={handleRemove} />
    </li>
  );
}
