import { useMemo } from 'react';
import type { RandomSource } from '../../core';
import { convertDeckDraft, type CardLookup } from '../../deck';
import { createCryptoRandomSource } from '../../opening';
import type { CardSearchProps } from '../cards/CardSearch';
import { useCardDb } from '../cards/useCardDb';
import { OpeningSection } from '../opening/OpeningSection';
import type { MadeOpening } from '../opening/openingWorkspace';
import { useOpeningActions } from '../opening/useOpeningActions';
import { GoalSection } from '../goals/GoalSection';
import { RouteSection } from '../route/RouteSection';
import {
  createRouteWorkspace, hasEarlierRevisionMoves, hasRouteMoves,
} from '../route/routeWorkspace';
import { DeckRegistration } from './DeckRegistration';
import { readDeckWarnings, useDeckWarnings, type WarningBinding } from './useDeckWarnings';
import { useDeckWorkspace } from './useDeckWorkspace';

/** 読み込み処理・デッキの識別子の作り方・初手の乱数。テストでは差し替えられる。 */
export interface DeckWorkspaceProps extends CardSearchProps {
  createDeckId?: () => string;
  random?: RandomSource;
  /** ページの持ち主が持つ警戒する誘発の設定。渡したときだけ、設定の欄を出して展開に使う。 */
  warnings?: WarningBinding;
}

function createRandomDeckId(): string {
  return crypto.randomUUID();
}

const findNoCard: CardLookup = () => undefined;
const cryptoRandom = createCryptoRandomSource();

/** カードデータと定義を一度だけ読み込み、デッキの下書き・初手・展開を持って各画面に渡す。 */
export function DeckWorkspace({
  loadCards, loadAuthored, createDeckId = createRandomDeckId, random = cryptoRandom,
  warnings,
}: DeckWorkspaceProps) {
  const load = useCardDb(loadCards);
  const authored = useMemo(() => loadAuthored(), [loadAuthored]);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  // 展開は、初手を作ったときのこのデッキの警戒する誘発で始める。後の変更は useDeckWarnings が伝える。
  const startRoute = useMemo(() => (made: MadeOpening) => createRouteWorkspace(made, cardDb,
    authored, readDeckWarnings(warnings, made.deck.deckId)), [cardDb, authored, warnings]);
  const { state, actions, updateOpening, updateRoute } = useDeckWorkspace(createDeckId, startRoute);
  const warningSettings = useDeckWarnings(warnings, state.draft.deckId, updateRoute);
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
        warnings={warningSettings}
      />
      <OpeningSection draft={state.draft} workspace={state.opening} deck={deck} cardDb={cardDb}
        getCard={getCard} isUseLocked={isRouteStarted}
        isLockedByEarlierRevisions={hasEarlierRevisionMoves(state.route)}
        actions={openingActions} />
      {state.route && <RouteSection route={state.route} dispatch={updateRoute} />}
      {state.route?.book && <GoalSection route={state.route} dispatch={updateRoute} />}
    </>
  );
}
