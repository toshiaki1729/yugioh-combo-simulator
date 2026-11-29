import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Catalog, DecodeResult } from '../../core';
import type { WarningEnvironment } from '../../warnings';
import { CardSearchPanel } from '../cards/CardSearch';
import type { CardSearchResult } from '../cards/CardSearchResults';
import type { CardDb, CardDbLoadState } from '../cards/useCardDb';
import { getCardLabel } from './deckWorkspaceState';
import type { RunWarningAction } from './WarningEnvironmentControls';
import { warningScreenMessages as messages } from './warningScreenMessages';

/** 誘発を探して追加する欄が受け取るもの。 */
export interface WarningCardSearchProps {
  load: CardDbLoadState;
  authored: DecodeResult<Catalog>;
  deckId: string;
  selected: WarningEnvironment | undefined;
  run: RunWarningAction;
}

function AddButtons({ card, cardDb, deckId, selected, run }: Omit<WarningCardSearchProps,
  'load' | 'authored'> & { card: CardSearchResult['card']; cardDb: CardDb }) {
  const name = getCardLabel(card, cardDb);
  const { konamiId } = card;
  function addToEnvironment(environment: WarningEnvironment) {
    run({ type: 'setEnvironmentCard', id: environment.id, konamiId, isWarned: true },
      messages.addedToEnvironment(name, environment.name));
  }
  function addToDeck() {
    run({ type: 'setDeckCard', deckId, konamiId, isWarned: true }, messages.warnedForDeck(name));
  }
  return (
    <>
      {selected && (
        <button type="button" onClick={() => addToEnvironment(selected)}
          aria-label={messages.withTarget(messages.addToEnvironment, name)}>
          {messages.addToEnvironment}
        </button>
      )}
      <button type="button" onClick={addToDeck}
        aria-label={messages.withTarget(messages.addToDeck, name)}>
        {messages.addToDeck}
      </button>
    </>
  );
}

// 開いたときは検索欄へフォーカスを移す。DOM との同期だけを行う。
function useSearchFocus(isOpen: boolean) {
  const panelRef = useRef<HTMLDivElement>(null);
  const shouldFocus = useRef(false);
  useLayoutEffect(() => {
    if (!isOpen || !shouldFocus.current) return;
    shouldFocus.current = false;
    panelRef.current?.querySelector<HTMLElement>('input')?.focus();
  }, [isOpen]);
  return { panelRef, requestFocus: () => { shouldFocus.current = true; } };
}

/**
 * 「誘発を追加する」で開くカード検索。環境を選んでいれば環境にも、このデッキだけにも追加できる。
 * デッキに追加するカード検索と並ばないよう、閉じている間は描かない。
 */
export function WarningCardSearch({ load, authored, ...rest }: WarningCardSearchProps) {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const { panelRef, requestFocus } = useSearchFocus(isOpen);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  function handleToggle() {
    if (!isOpen) requestFocus();
    setIsOpen(!isOpen);
  }
  function renderActions({ card }: CardSearchResult) {
    return cardDb ? <AddButtons card={card} cardDb={cardDb} {...rest} /> : null;
  }
  return (
    <div className="DeckWarnings-search">
      <button type="button" aria-expanded={isOpen} aria-controls={panelId}
        onClick={handleToggle}>
        {messages.addCards}
      </button>
      {isOpen && (
        <div className="DeckWarnings-panel" id={panelId} ref={panelRef} role="group"
          aria-label={messages.addCards}>
          <CardSearchPanel load={load} authored={authored} renderActions={renderActions} />
        </div>
      )}
    </div>
  );
}
