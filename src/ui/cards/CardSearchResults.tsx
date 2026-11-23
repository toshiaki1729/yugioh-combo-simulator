import type { CardData } from '../../carddb';
import { cardKindLabels, cardSearchMessages as messages } from './cardSearchMessages';

/** 検索結果の 1 件。定義を読み込めなかったときは、定義の有無を持たない。 */
export interface CardSearchResult {
  card: CardData;
  hasEffectDefinitions?: boolean;
}

function describeDefinition(hasEffectDefinitions: boolean): string {
  return hasEffectDefinitions ? messages.hasEffectDefinitions : messages.hasNoEffectDefinitions;
}

/** 検索に一致したカードを、名前・種類・効果の定義の有無で並べる。 */
export function CardSearchResults({ results }: { results: readonly CardSearchResult[] }) {
  return (
    <ul className="CardSearchResults">
      {results.map(({ card, hasEffectDefinitions }) => (
        <li className="CardSearchResults-item" key={card.konamiId}>
          <span className="CardSearchResults-name">{card.name}</span>
          <span className="CardSearchResults-kind">{cardKindLabels[card.kinds[0]]}</span>
          {hasEffectDefinitions !== undefined && (
            <span className={hasEffectDefinitions
              ? 'CardSearchResults-definition CardSearchResults-definition--defined'
              : 'CardSearchResults-definition'}>
              {describeDefinition(hasEffectDefinitions)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
