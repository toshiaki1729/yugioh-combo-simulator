import { useMemo } from 'react';
import type { RandomSource } from '../../core';
import { convertDeckDraft, type CardLookup } from '../../deck';
import { createCryptoRandomSource } from '../../opening';
import type { CardSearchProps } from '../cards/CardSearch';
import { useCardDb } from '../cards/useCardDb';
import { OpeningSection } from '../opening/OpeningSection';
import type { MadeOpening } from '../opening/openingWorkspace';
import { useOpeningActions } from '../opening/useOpeningActions';
import { RouteSection } from '../route/RouteSection';
import { createRouteWorkspace, hasRouteMoves } from '../route/routeWorkspace';
import { DeckRegistration } from './DeckRegistration';
import { useDeckWorkspace } from './useDeckWorkspace';

/** 読み込み処理・デッキの識別子の作り方・初手の乱数。テストでは差し替えられる。 */
export interface DeckWorkspaceProps extends CardSearchProps {
  createDeckId?: () => string;
  random?: RandomSource;
  /** 警戒する誘発の CID。警戒する誘発の設定の画面ができるまでは、渡したときだけ使う。 */
  warnedCardIds?: readonly number[];
}

function createRandomDeckId(): string {
  return crypto.randomUUID();
}

const findNoCard: CardLookup = () => undefined;
const noWarnings: readonly number[] = [];
const cryptoRandom = createCryptoRandomSource();

/** カードデータと定義を一度だけ読み込み、デッキの下書き・初手・展開を持って各画面に渡す。 */
export function DeckWorkspace({
  loadCards, loadAuthored, createDeckId = createRandomDeckId, random = cryptoRandom,
  warnedCardIds = noWarnings,
}: DeckWorkspaceProps) {
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  const startRoute = useMemo(
    () => (made: MadeOpening) => createRouteWorkspace(made, cardDb, authored, warnedCardIds),
    [cardDb, authored, warnedCardIds],
  );
  const { state, actions, updateOpening, updateRoute } = useDeckWorkspace(createDeckId, startRoute);
  const getCard = cardDb?.getCard ?? findNoCard;
  const isRouteStarted = hasRouteMoves(state.route);
  // 問題が無ければ初手に使う版、あれば validateDeckDraft の問題をそのまま得る。
  const conversion = useMemo(
    () => convertDeckDraft(state.draft, getCard), [state.draft, getCard],
  );
  const deck = conversion.ok ? conversion.value : undefined;
  const openingActions = useOpeningActions({
    updateOpening, deck, getCard, random, hasRouteMoves: isRouteStarted,
  });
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
        getCard={getCard} isUseLocked={isRouteStarted} actions={openingActions} />
      {state.route && <RouteSection route={state.route} dispatch={updateRoute} />}
    </>
  );
}
