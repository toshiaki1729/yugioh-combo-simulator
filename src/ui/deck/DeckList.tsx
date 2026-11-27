import { useId } from 'react';
import { getDeckTotals, type DeckDraft, type DeckSection } from '../../deck';
import type { CardDb } from '../cards/useCardDb';
import { deckScreenMessages as messages } from './deckScreenMessages';
import { DeckEntryRow, KindSlotRow } from './DeckRows';
import type { DeckActions } from './useDeckWorkspace';
import { useRemovalFocus, type RemovalFocusRequest } from './useRemovalFocus';

/** 一覧の各行の効果の定義の有無。定義を読み込めなかったときは渡さない。 */
export type DefinitionStatuses = ReadonlyMap<number, { hasEffectDefinitions: boolean }>;

interface SectionProps {
  draft: DeckDraft;
  section: DeckSection;
  cardDb: CardDb | undefined;
  definitions: DefinitionStatuses | undefined;
  actions: DeckActions;
  requestFocus: (request: RemovalFocusRequest) => void;
}

function countSections(draft: DeckDraft, konamiId: number): number {
  const sections = Object.values(draft.entries);
  return sections.filter(entries => entries.some(entry => entry.konamiId === konamiId)).length;
}

function describePartialMain(draft: DeckDraft) {
  const { main, unregistered } = getDeckTotals(draft);
  return Number.isSafeInteger(draft.partialMainSize)
    ? messages.partialSummary(draft.partialMainSize, main, unregistered)
    : messages.registeredOnly(main);
}

function KindSlots({ draft, actions, headingId, requestFocus }: Pick<SectionProps,
  'draft' | 'actions' | 'requestFocus'> & { headingId: string }) {
  const listId = useId();
  const kinds = draft.kindSlots.map(slot => slot.kind);
  if (draft.kindSlots.length === 0) return null;
  return (
    <ul className="DeckList-rows" id={listId}>
      {draft.kindSlots.map((slot, slotIndex) => (
        <KindSlotRow key={slotIndex} slot={slot} slotIndex={slotIndex} actions={actions}
          isKindShared={kinds.filter(kind => kind === slot.kind).length > 1}
          onRemoving={() => requestFocus({ listId, rowIndex: slotIndex, headingId })} />
      ))}
    </ul>
  );
}

function DeckSectionList(props: SectionProps) {
  const { draft, section, cardDb, definitions, actions, requestFocus } = props;
  const headingId = useId();
  const listId = useId();
  const totals = getDeckTotals(draft);
  const copies = section === 'main' ? totals.main + totals.unregistered : totals[section];
  const entries = draft.entries[section];
  return (
    <div className="DeckList-section">
      <h3 className="DeckList-heading" id={headingId} tabIndex={-1}>
        {messages.sectionHeading(section, copies)}
      </h3>
      {section === 'main' && draft.registration === 'partial' && (
        <p className="DeckList-summary tabular-nums">{describePartialMain(draft)}</p>
      )}
      {entries.length > 0 && (
        <ul className="DeckList-rows" id={listId}>
          {entries.map((entry, rowIndex) => (
            <DeckEntryRow key={entry.konamiId} section={section} entry={entry} cardDb={cardDb}
              isInSeveralSections={countSections(draft, entry.konamiId) > 1}
              hasEffectDefinitions={definitions?.get(entry.konamiId)?.hasEffectDefinitions}
              actions={actions}
              onRemoving={() => requestFocus({ listId, rowIndex, headingId })} />
          ))}
        </ul>
      )}
      {section === 'main' && (
        <KindSlots draft={draft} actions={actions} headingId={headingId}
          requestFocus={requestFocus} />
      )}
      {section === 'main' && draft.registration === 'partial' && (
        <button type="button" className="DeckList-addSlot" onClick={actions.addKindSlot}>
          {messages.addSlot}
        </button>
      )}
    </div>
  );
}

/** 区分ごとの合計と行。マスターデュエルでは、残っているときだけサイドデッキを出す。 */
export function DeckList({ draft, cardDb, definitions, actions }: Omit<SectionProps,
  'section' | 'requestFocus'>) {
  const requestFocus = useRemovalFocus();
  const showsSide = draft.format === 'OCG' || draft.entries.side.length > 0;
  const sections: DeckSection[] = showsSide ? ['main', 'extra', 'side'] : ['main', 'extra'];
  return (
    <div className="DeckList">
      {sections.map(section => (
        <DeckSectionList key={section} draft={draft} section={section} cardDb={cardDb}
          definitions={definitions} actions={actions} requestFocus={requestFocus} />
      ))}
    </div>
  );
}
