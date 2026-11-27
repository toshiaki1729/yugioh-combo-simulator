import type { CardData } from '../../carddb';
import { addCard, createDeckDraft, type DeckDraft, type DeckSection } from '../../deck';
import type { CardDb } from '../cards/useCardDb';
import {
  followDeckChange, getDraftReference, initialOpeningWorkspace, type OpeningWorkspace,
} from '../opening/openingWorkspace';
import { deckScreenMessages as messages } from './deckScreenMessages';

/** 登録と初手で共有する画面の状態。 */
export interface DeckWorkspaceState {
  readonly draft: DeckDraft;
  /** 直前の追加の結果。読み上げる status に出し、ほかの変更で消す。 */
  readonly announcement: string;
  /** 初手の指定中の手札と作った初手。下書きが変わると同じ更新で指定中の手札を取り消す。 */
  readonly opening: OpeningWorkspace;
}

/** 空のデッキから始める。 */
export function createWorkspaceState(deckId: string): DeckWorkspaceState {
  return { draft: createDeckDraft(deckId), announcement: '', opening: initialOpeningWorkspace };
}

/** 内容が変わらない操作では、状態をそのまま返す。 */
export function changeDraft(state: DeckWorkspaceState, draft: DeckDraft): DeckWorkspaceState {
  if (draft === state.draft) return state;
  const opening = followDeckChange(state.opening, getDraftReference(draft));
  return { draft, announcement: '', opening };
}

/** 追加した行の枚数を、追加の結果として伝える。 */
export function addCardToWorkspace(
  state: DeckWorkspaceState, section: DeckSection, card: CardData, cardLabel: string,
): DeckWorkspaceState {
  const draft = addCard(state.draft, section, card);
  const entry = draft.entries[section].find(({ konamiId }) => konamiId === card.konamiId);
  const announcement = messages.added(cardLabel, section, entry?.copies ?? 0);
  const opening = followDeckChange(state.opening, getDraftReference(draft));
  return { draft, announcement, opening };
}

/** 同じ日本語名の別カードがあれば CID を添え、操作の名前から見分けられるようにする。 */
export function getCardLabel(card: CardData, cardDb: CardDb): string {
  const hasSameName = cardDb.findByExactName(card.name).length > 1;
  return hasSameName ? messages.cardWithId(card.name, card.konamiId) : card.name;
}
