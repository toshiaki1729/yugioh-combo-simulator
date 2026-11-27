import type { DeckVersion, HandCardChoice, RandomSource } from '../../core';
import type { CardLookup } from '../../deck';
import {
  makeRandomOpening, makeSpecifiedOpening, pickOpeningCard, togglePickedUse, unpickOpeningCard,
} from '../../opening';
import type { OpeningChange } from '../deck/useDeckWorkspace';
import {
  changePicks, replaceOpening, startPicking, toggleMadeUse,
} from './openingWorkspace';

/** 初手の画面の操作。位置はどれも 0 始まり。 */
export interface OpeningActions {
  startPicking: () => void;
  pick: (card: HandCardChoice) => void;
  unpick: (position: number) => void;
  togglePicked: (position: number) => void;
  makeSpecified: () => void;
  makeRandom: () => void;
  toggleMadeUse: (position: number) => void;
}

/** 操作に使うもの。deck は問題のないデッキの今の版で、問題があれば undefined。 */
export interface OpeningActionInputs {
  updateOpening: (change: OpeningChange) => void;
  deck: DeckVersion | undefined;
  getCard: CardLookup;
  random: RandomSource;
}

function createOpeningId(): string {
  return crypto.randomUUID();
}

/** 初手を作る・選ぶ操作。デッキに問題があるときは、作った初手の「使わない」だけを変えられる。 */
export function useOpeningActions({
  updateOpening, deck, getCard, random,
}: OpeningActionInputs): OpeningActions {
  function updateWithDeck(change: (version: DeckVersion) => OpeningChange) {
    if (deck) updateOpening(change(deck));
  }
  return {
    startPicking: () => updateWithDeck(current => workspace => startPicking(workspace, current)),
    pick: card => updateWithDeck(current => workspace => workspace.picks
      ? changePicks(workspace, pickOpeningCard(current, workspace.picks, card, getCard))
      : workspace),
    unpick: position => updateOpening(workspace => workspace.picks
      ? changePicks(workspace, unpickOpeningCard(workspace.picks, position)) : workspace),
    togglePicked: position => updateOpening(workspace => workspace.picks
      ? changePicks(workspace, togglePickedUse(workspace.picks, position)) : workspace),
    makeSpecified: () => {
      const id = createOpeningId();
      updateWithDeck(current => workspace => workspace.picks
        ? replaceOpening(workspace, makeSpecifiedOpening(current, workspace.picks, id), undefined)
        : workspace);
    },
    // 乱数は更新関数の外で一度だけ使う。更新関数が二度呼ばれても引き直さない。
    makeRandom: () => {
      if (!deck) return;
      const result = makeRandomOpening(deck, createOpeningId(), random);
      updateOpening(workspace => replaceOpening(workspace, result, workspace.picks));
    },
    toggleMadeUse: position => updateOpening(workspace => toggleMadeUse(workspace, position)),
  };
}
