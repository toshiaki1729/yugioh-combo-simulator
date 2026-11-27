import type { ReactNode } from 'react';
import type { CardData } from '../../carddb';
import { cardKindLabels, cardSearchMessages as messages } from './cardSearchMessages';

/** 検索結果の 1 件。定義を読み込めなかったときは、定義の有無を持たない。 */
export interface CardSearchResult {
  card: CardData;
  hasEffectDefinitions?: boolean;
  /** 同じ日本語名の別カードがあれば、CID も添えて見分けられるようにする。 */
  hasSameName?: boolean;
}

/** 検索結果ごとに並べる操作（デッキへの追加など）を描く。 */
export type CardResultActions = (result: CardSearchResult) => ReactNode;

function describeDefinition(hasEffectDefinitions: boolean): string {
  return hasEffectDefinitions ? messages.hasEffectDefinitions : messages.hasNoEffectDefinitions;
}

/** 検索に一致したカードを、名前・種類・効果の定義の有無で並べる。 */
export function CardSearchResults({ results, renderActions }: {
  results: readonly CardSearchResult[];
  renderActions?: CardResultActions;
}) {
  return (
    <ul className="CardSearchResults">
      {results.map(result => (
        <li className="CardSearchResults-item" key={result.card.konamiId}>
          <span className="CardSearchResults-name">{result.card.name}</span>
          {result.hasSameName && (
            <span className="CardSearchResults-id">{messages.cardId(result.card.konamiId)}</span>
          )}
          <span className="CardSearchResults-kind">{cardKindLabels[result.card.kinds[0]]}</span>
          {result.hasEffectDefinitions !== undefined && (
            <span className={result.hasEffectDefinitions
              ? 'CardSearchResults-definition CardSearchResults-definition--defined'
              : 'CardSearchResults-definition'}>
              {describeDefinition(result.hasEffectDefinitions)}
            </span>
          )}
          {renderActions && (
            <span className="CardSearchResults-actions">{renderActions(result)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
