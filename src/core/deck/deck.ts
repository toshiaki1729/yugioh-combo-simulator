import type { RulesContext } from '../catalog/evidence';
import type { CardAttributes, CardInstance } from '../state/cards';

/** 構築全体で同名カードに適用する既定の上限。 */
export const DEFAULT_COPY_LIMIT = 3;

/** 同一構築の改訂をまたいで保存済みの初手を特定する。 */
export interface DeckReference {
  deckId: string;
  revision: string;
}

type NamedEntry = { konamiId: number; copies: number };
type AnonymousEntry = { attributes: CardAttributes; copies: number };
type Sections<T> = { main: readonly T[]; extra: readonly T[]; side: readonly T[] };

/** 部分登録では、各項目の登録枚数が確定値か、判明している下限かを残す。 */
export type DeckRegistration =
  | { registration: 'full'; entries: Sections<NamedEntry> }
  | { registration: 'partial';
      entries: Sections<(NamedEntry | AnonymousEntry) & { certainty: 'exact' | 'minimum' }> };

/** 部分登録では、無名枠も既知の種類別に枚数を持てる。 */
export type DeckVersion = DeckReference & DeckRegistration & {
  context: RulesContext;
  mainTotal: number;
};

/** 着地点でも、その実験で手札を使用できるかを識別する。 */
export type HandUse = 'available' | 'reserved';

/** 初手と残りのデッキを個体化して保存し、分岐のたびに引き直すことを防ぐ。 */
export interface Opening {
  id: string;
  deck: DeckReference;
  rulesContext?: RulesContext;
  registeredDeck: DeckRegistration;
  method: 'specified' | 'sampled';
  hand: readonly { card: CardInstance; use: HandUse }[];
  remaining: Sections<CardInstance>;
}
