import { useCallback, useMemo, useState } from 'react';
import type { CardData } from '../../carddb';
import * as deck from '../../deck';
import type { DeckDraft, DeckSection, SlotKind } from '../../deck';
import type { OpeningWorkspace } from '../opening/openingWorkspace';
import {
  addCardToWorkspace, changeDraft, createWorkspaceState,
} from './deckWorkspaceState';

/** 初手の状態を、デッキの下書きを変えずに更新する関数。 */
export type OpeningChange = (workspace: OpeningWorkspace) => OpeningWorkspace;

/** 新しい種類だけの枠は、手札コストの例に多い「魔法・罠」から始める。 */
export const DEFAULT_SLOT_KIND: SlotKind = 'spellTrap';

/** 登録画面からデッキの下書きを変える操作。どれも src/deck の関数を通す。 */
export interface DeckActions {
  setFormat: (format: DeckDraft['format']) => void;
  setRegistration: (registration: DeckDraft['registration']) => void;
  setPartialMainSize: (size: number) => void;
  addCard: (section: DeckSection, card: CardData, cardLabel: string) => void;
  setCardCount: (section: DeckSection, konamiId: number, copies: number) => void;
  removeCard: (section: DeckSection, konamiId: number) => void;
  addKindSlot: () => void;
  setKindSlot: (slotIndex: number, kind: SlotKind, copies: number) => void;
  removeKindSlot: (slotIndex: number) => void;
}

/** 画面の状態を一つにまとめ、各操作で一度だけ更新する。 */
export function useDeckWorkspace(createDeckId: () => string) {
  const [state, setState] = useState(() => createWorkspaceState(createDeckId()));
  const actions = useMemo<DeckActions>(() => {
    const update = (change: (draft: DeckDraft) => DeckDraft) =>
      setState(current => changeDraft(current, change(current.draft)));
    return {
      setFormat: format => update(draft => deck.setFormat(draft, format)),
      setRegistration: registration => update(draft => deck.setRegistration(draft, registration)),
      setPartialMainSize: size => update(draft => deck.setPartialMainSize(draft, size)),
      addCard: (section, card, cardLabel) =>
        setState(current => addCardToWorkspace(current, section, card, cardLabel)),
      setCardCount: (section, konamiId, copies) =>
        update(draft => deck.setCardCount(draft, section, konamiId, copies)),
      removeCard: (section, konamiId) => update(draft => deck.removeCard(draft, section, konamiId)),
      addKindSlot: () => update(draft => deck.addKindSlot(draft, DEFAULT_SLOT_KIND)),
      setKindSlot: (slotIndex, kind, copies) =>
        update(draft => deck.setKindSlot(draft, slotIndex, kind, copies)),
      removeKindSlot: slotIndex => update(draft => deck.removeKindSlot(draft, slotIndex)),
    };
  }, []);
  // 初手の操作も同じ state を一度だけ更新する。変わらなければ描き直さない。
  const updateOpening = useCallback((change: OpeningChange) => setState(current => {
    const opening = change(current.opening);
    return opening === current.opening ? current : { ...current, opening };
  }), []);
  return { state, actions, updateOpening };
}
