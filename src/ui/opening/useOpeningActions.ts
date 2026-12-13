import type { DeckVersion, HandCardChoice, RandomSource } from '../../core';
import type { CardLookup } from '../../deck';
import {
  makeRandomOpening, makeSpecifiedOpening, pickOpeningCard, togglePickedUse, unpickOpeningCard,
} from '../../opening';
import type { OpeningChange } from '../deck/useDeckWorkspace';
import {
  cancelRemake, changePicks, replaceOpening, requestRemake, startPicking, toggleMadeUse,
  type RemakeMethod,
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
  /** 新しいルートを作ることを確認したうえで、待っていた作り方で作り直す。 */
  confirmRemake: (method: RemakeMethod) => void;
  cancelRemake: () => void;
}

/** 操作に使うもの。deck は問題のないデッキの今の版で、問題があれば undefined。 */
export interface OpeningActionInputs {
  updateOpening: (change: OpeningChange) => void;
  deck: DeckVersion | undefined;
  getCard: CardLookup;
  random: RandomSource;
  /** 展開の手順を入力済みなら、作り直す前に確認し、「使わない」を変えさせない。 */
  hasRouteMoves: boolean;
}

function createOpeningId(): string {
  return crypto.randomUUID();
}

/** 初手を作る・選ぶ操作。デッキに問題があるときは、作った初手の「使わない」だけを変えられる。 */
export function useOpeningActions({
  updateOpening, deck, getCard, random, hasRouteMoves,
}: OpeningActionInputs): OpeningActions {
  function updateWithDeck(change: (version: DeckVersion) => OpeningChange) {
    if (deck) updateOpening(change(deck));
  }
  function makeSpecified() {
    const id = createOpeningId();
    updateWithDeck(current => workspace => workspace.picks
      ? replaceOpening(workspace, makeSpecifiedOpening(current, workspace.picks, id), undefined,
        current)
      : workspace);
  }
  // 乱数は更新関数の外で一度だけ使う。更新関数が二度呼ばれても引き直さない。
  function makeRandom() {
    if (!deck) return;
    const result = makeRandomOpening(deck, createOpeningId(), random);
    updateOpening(workspace => replaceOpening(workspace, result, workspace.picks, deck));
  }
  function askBefore(method: RemakeMethod, make: () => void) {
    if (!hasRouteMoves) make();
    else if (deck) updateOpening(workspace => requestRemake(workspace, method));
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
    makeSpecified: () => askBefore('specified', makeSpecified),
    makeRandom: () => askBefore('random', makeRandom),
    toggleMadeUse: position => {
      if (!hasRouteMoves) updateOpening(workspace => toggleMadeUse(workspace, position));
    },
    confirmRemake: method => {
      if (method === 'random') makeRandom();
      else makeSpecified();
    },
    cancelRemake: () => updateOpening(cancelRemake),
  };
}
