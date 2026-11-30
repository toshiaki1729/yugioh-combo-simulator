import type { CardData } from '../../carddb';
import { addCard, createDeckDraft, type DeckDraft, type DeckSection } from '../../deck';
import type { CardDb } from '../cards/useCardDb';
import { carryRouteGoals } from '../goals/goalActions';
import {
  followDeckChange, getDraftReference, initialOpeningWorkspace, type MadeOpening,
  type OpeningWorkspace,
} from '../opening/openingWorkspace';
import { reduceRoute, type RouteAction, type RouteWorkspace } from '../route/routeWorkspace';
import { deckScreenMessages as messages } from './deckScreenMessages';

/** 登録と初手で共有する画面の状態。 */
export interface DeckWorkspaceState {
  readonly draft: DeckDraft;
  /** 直前の追加の結果。読み上げる status に出し、ほかの変更で消す。 */
  readonly announcement: string;
  /** 初手の指定中の手札と作った初手。下書きが変わると同じ更新で指定中の手札を取り消す。 */
  readonly opening: OpeningWorkspace;
  /** 作った初手から入力する展開。初手が無ければ undefined。デッキを変えても残す。 */
  readonly route: RouteWorkspace | undefined;
}

/** 作った初手から空の展開を始める関数。カードデータと定義を読み込んだ側が用意する。 */
export type RouteStarter = (made: MadeOpening) => RouteWorkspace;

/** 空のデッキから始める。 */
export function createWorkspaceState(deckId: string): DeckWorkspaceState {
  return { draft: createDeckDraft(deckId), announcement: '', opening: initialOpeningWorkspace,
    route: undefined };
}

/** 内容が変わらない操作では、状態をそのまま返す。 */
export function changeDraft(state: DeckWorkspaceState, draft: DeckDraft): DeckWorkspaceState {
  if (draft === state.draft) return state;
  const opening = followDeckChange(state.opening, getDraftReference(draft));
  return { ...state, draft, announcement: '', opening };
}

/**
 * 作った初手が変わったら（作り直し・引き直し・「使わない」の切り替え）、その初手から展開を始め直す。
 * 目標は同じデッキのカードで決めたものなので、新しい初手の展開にも引き継ぐ（確認なしに作り直せる、
 * 手順の無いときにも、目標を黙って失わないため）。
 */
export function followOpening(
  state: DeckWorkspaceState, opening: OpeningWorkspace, startRoute: RouteStarter,
): DeckWorkspaceState {
  if (opening === state.opening) return state;
  if (opening.made === state.opening.made) return { ...state, opening };
  const route = opening.made && startRoute(opening.made);
  return { ...state, opening, route: carryRouteGoals(state.route, route) };
}

/** 展開の入力の操作を、作った初手の展開にだけ適用する。 */
export function changeRoute(state: DeckWorkspaceState, action: RouteAction): DeckWorkspaceState {
  if (!state.route) return state;
  const route = reduceRoute(state.route, action);
  return route === state.route ? state : { ...state, route };
}

/** 追加した行の枚数を、追加の結果として伝える。 */
export function addCardToWorkspace(
  state: DeckWorkspaceState, section: DeckSection, card: CardData, cardLabel: string,
): DeckWorkspaceState {
  const draft = addCard(state.draft, section, card);
  const entry = draft.entries[section].find(({ konamiId }) => konamiId === card.konamiId);
  const announcement = messages.added(cardLabel, section, entry?.copies ?? 0);
  const opening = followDeckChange(state.opening, getDraftReference(draft));
  return { ...state, draft, announcement, opening };
}

/** 同じ日本語名の別カードがあれば CID を添え、操作の名前から見分けられるようにする。 */
export function getCardLabel(card: CardData, cardDb: CardDb): string {
  const hasSameName = cardDb.findByExactName(card.name).length > 1;
  return hasSameName ? messages.cardWithId(card.name, card.konamiId) : card.name;
}
