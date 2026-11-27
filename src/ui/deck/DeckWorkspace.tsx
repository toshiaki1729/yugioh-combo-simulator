import { useMemo } from 'react';
import type { RandomSource } from '../../core';
import { convertDeckDraft, type CardLookup } from '../../deck';
import { createCryptoRandomSource } from '../../opening';
import type { CardSearchProps } from '../cards/CardSearch';
import { useCardDb } from '../cards/useCardDb';
import { OpeningSection } from '../opening/OpeningSection';
import { useOpeningActions } from '../opening/useOpeningActions';
import { DeckRegistration } from './DeckRegistration';
import { useDeckWorkspace } from './useDeckWorkspace';

/** 読み込み処理・デッキの識別子の作り方・初手の乱数。テストでは差し替えられる。 */
export interface DeckWorkspaceProps extends CardSearchProps {
  createDeckId?: () => string;
  random?: RandomSource;
}

function createRandomDeckId(): string {
  return crypto.randomUUID();
}

const findNoCard: CardLookup = () => undefined;
const cryptoRandom = createCryptoRandomSource();

/** カードデータと定義を一度だけ読み込み、デッキの下書きと初手を持って登録と初手の画面に渡す。 */
export function DeckWorkspace({
  loadCards, loadAuthored, createDeckId = createRandomDeckId, random = cryptoRandom,
}: DeckWorkspaceProps) {
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const { state, actions, updateOpening } = useDeckWorkspace(createDeckId);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  const getCard = cardDb?.getCard ?? findNoCard;
  // 問題が無ければ初手に使う版、あれば validateDeckDraft の問題をそのまま得る。
  const conversion = useMemo(
    () => convertDeckDraft(state.draft, getCard), [state.draft, getCard],
  );
  const deck = conversion.ok ? conversion.value : undefined;
  const openingActions = useOpeningActions({ updateOpening, deck, getCard, random });
  return (
    <>
      <DeckRegistration
        load={load}
        authored={authored}
        state={state}
        actions={actions}
        problems={conversion.ok ? [] : conversion.problems}
      />
      <OpeningSection draft={state.draft} workspace={state.opening} deck={deck} cardDb={cardDb}
        getCard={getCard} actions={openingActions} />
    </>
  );
}
