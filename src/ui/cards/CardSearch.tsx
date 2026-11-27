import { useId, useMemo, useState, type ChangeEvent } from 'react';
import type { CardDbLoadResult } from '../../carddb/loadCardDb';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import {
  CardSearchResults, type CardResultActions, type CardSearchResult,
} from './CardSearchResults';
import { cardSearchMessages as messages } from './cardSearchMessages';
import { useCardDb, type CardDb, type CardDbLoadState } from './useCardDb';
import './CardSearch.css';

/** カード検索が使う読み込み処理。テストでは小さなデータに差し替える。 */
export interface CardSearchProps {
  loadCards: () => Promise<CardDbLoadResult>;
  loadAuthored: () => DecodeResult<Catalog>;
}

/** 読み込み済みのデータで検索するときの入力。結果ごとの操作は呼び出し元が描く。 */
export interface CardSearchPanelProps {
  load: CardDbLoadState;
  authored: DecodeResult<Catalog>;
  renderActions?: CardResultActions;
}

// 定義の有無はカタログの組み立て結果から取り、ここでは判断し直さない。
function findCards(cardDb: CardDb, query: string, authored: Catalog | undefined):
  CardSearchResult[] {
  const cards = cardDb.search(query);
  const requested = authored
    ? assembleCatalog(cards.map(card => card.konamiId), cardDb, authored).requested : undefined;
  return cards.map(card => ({
    card,
    hasEffectDefinitions: requested?.get(card.konamiId)?.hasEffectDefinitions,
    hasSameName: cardDb.findByExactName(card.name).length > 1,
  }));
}

function describeStatus(load: CardDbLoadState, query: string, resultCount: number): string {
  if (load.status === 'loading') return messages.loading;
  if (load.status === 'failed') return load.reason;
  if (!query.trim()) return '';
  return resultCount > 0 ? messages.resultCount(resultCount) : messages.noMatch;
}

/** カード名の一部から実在のカードを探し、種類と効果の定義の有無を並べる。 */
export function CardSearch({ loadCards, loadAuthored }: CardSearchProps) {
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  return <CardSearchPanel load={load} authored={authored} />;
}

/** 読み込み済みのカードデータを検索する。データの読み込みは呼び出し元が一度だけ行う。 */
export function CardSearchPanel({ load, authored, renderActions }: CardSearchPanelProps) {
  const inputId = useId();
  const [query, setQuery] = useState('');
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
      {results.length > 0 && (
        <CardSearchResults results={results} renderActions={renderActions} />
      )}
    </section>
  );
}
