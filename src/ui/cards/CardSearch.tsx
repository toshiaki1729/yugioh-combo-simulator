import { useEffect, useId, useMemo, useState, type ChangeEvent } from 'react';
import { createCardDb } from '../../carddb';
import type { CardDbLoadResult } from '../../carddb/loadCardDb';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import { CardSearchResults, type CardSearchResult } from './CardSearchResults';
import { cardSearchMessages as messages } from './cardSearchMessages';
import './CardSearch.css';

type CardDb = ReturnType<typeof createCardDb>;
type LoadState =
  | { status: 'loading' }
  | { status: 'failed'; reason: string }
  | { status: 'ready'; cardDb: CardDb };

/** カード検索が使う読み込み処理。テストでは小さなデータに差し替える。 */
export interface CardSearchProps {
  loadCards: () => Promise<CardDbLoadResult>;
  loadAuthored: () => DecodeResult<Catalog>;
}

// 定義の有無はカタログの組み立て結果から取り、ここでは判断し直さない。
function findCards(cardDb: CardDb, query: string, authored: Catalog | undefined):
  CardSearchResult[] {
  const cards = cardDb.search(query);
  if (!authored) return cards.map(card => ({ card }));
  const { requested } = assembleCatalog(cards.map(card => card.konamiId), cardDb, authored);
  return cards.map(card => ({
    card, hasEffectDefinitions: requested.get(card.konamiId)?.hasEffectDefinitions,
  }));
}

function describeStatus(load: LoadState, query: string, resultCount: number): string {
  if (load.status === 'loading') return messages.loading;
  if (load.status === 'failed') return load.reason;
  if (!query.trim()) return '';
  return resultCount > 0 ? messages.resultCount(resultCount) : messages.noMatch;
}

function useCardDb(loadCards: CardSearchProps['loadCards']): LoadState {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  useEffect(() => {
    let isCurrent = true;
    void loadCards().then(result => {
      if (!isCurrent) return;
      setLoad(result.ok
        ? { status: 'ready', cardDb: createCardDb(result.value) }
        : { status: 'failed', reason: result.reason });
    });
    return () => {
      isCurrent = false;
    };
  }, [loadCards]);
  return load;
}

/** カード名の一部から実在のカードを探し、種類と効果の定義の有無を並べる。 */
export function CardSearch({ loadCards, loadAuthored }: CardSearchProps) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const authoredCatalog = authored.ok ? authored.value : undefined;
  const results = useMemo(
    () => (load.status === 'ready' ? findCards(load.cardDb, query, authoredCatalog) : []),
    [load, query, authoredCatalog],
  );
  const statusClass = load.status === 'failed' ? 'CardSearch-status CardSearch-error'
    : 'CardSearch-status';

  function handleQueryChange(event: ChangeEvent<HTMLInputElement>) {
    setQuery(event.target.value);
  }

  return (
    <section className="CardSearch">
      <label className="CardSearch-label" htmlFor={inputId}>{messages.label}</label>
      <input
        id={inputId}
        className="CardSearch-input"
        type="search"
        autoComplete="off"
        value={query}
        disabled={load.status === 'failed'}
        onChange={handleQueryChange}
      />
      {!authored.ok && <p className="CardSearch-error">{authored.diagnostic.reason}</p>}
      <p className={statusClass} role="status">{describeStatus(load, query, results.length)}</p>
      {results.length > 0 && <CardSearchResults results={results} />}
    </section>
  );
}
