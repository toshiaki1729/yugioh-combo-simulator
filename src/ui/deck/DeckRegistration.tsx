import { useId, useMemo } from 'react';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import type { DeckDraft, DeckProblem } from '../../deck';
import { CardSearchPanel } from '../cards/CardSearch';
import type { CardSearchResult } from '../cards/CardSearchResults';
import type { CardDb, CardDbLoadState } from '../cards/useCardDb';
import { CardAddButtons } from './CardAddButtons';
import { DeckList } from './DeckList';
import { DeckProblems } from './DeckProblems';
import { deckScreenMessages as messages } from './deckScreenMessages';
import { DeckSettings } from './DeckSettings';
import { DeckWarnings, type DeckWarningsProps } from './DeckWarnings';
import type { DeckWorkspaceState } from './deckWorkspaceState';
import { getCardLabel } from './deckWorkspaceState';
import type { DeckActions } from './useDeckWorkspace';
import './DeckWorkspace.css';

/** 登録の画面が受け取る、読み込み済みのデータと下書き。 */
export interface DeckRegistrationProps {
  load: CardDbLoadState;
  authored: DecodeResult<Catalog>;
  state: DeckWorkspaceState;
  actions: DeckActions;
  problems: readonly DeckProblem[];
  /** 警戒する誘発の設定。ページの持ち主が設定を持つときだけ出す。 */
  warnings?: Omit<DeckWarningsProps, 'load' | 'authored'>;
}

// 定義を読み込めなかったときは、定義の有無を表示しない。
function findDefinitionStatuses(
  draft: DeckDraft, cardDb: CardDb | undefined, authored: DecodeResult<Catalog>,
) {
  if (!cardDb || !authored.ok) return undefined;
  const { main, extra, side } = draft.entries;
  const konamiIds = [...main, ...extra, ...side].map(({ konamiId }) => konamiId);
  return assembleCatalog(konamiIds, cardDb, authored.value).requested;
}

/** 形式と登録方法を選び、検索したカードを追加し、デッキの内容と問題を表示する。 */
export function DeckRegistration({
  load, authored, state, actions, problems, warnings,
}: DeckRegistrationProps) {
  const headingId = useId();
  const { draft } = state;
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  const definitions = useMemo(
    () => findDefinitionStatuses(draft, cardDb, authored), [draft, cardDb, authored],
  );

  function renderAddButtons({ card }: CardSearchResult) {
    if (!cardDb) return null;
    const cardLabel = getCardLabel(card, cardDb);
    return <CardAddButtons card={card} cardLabel={cardLabel} format={draft.format}
      onAdd={actions.addCard} />;
  }

  return (
    <section className="DeckWorkspace" aria-labelledby={headingId}>
      <h2 id={headingId}>{messages.heading}</h2>
      <DeckSettings draft={draft} actions={actions} />
      <CardSearchPanel load={load} authored={authored} renderActions={renderAddButtons} />
      <p className="DeckWorkspace-status" role="status">{state.announcement}</p>
      <DeckList draft={draft} cardDb={cardDb} definitions={definitions} actions={actions} />
      <DeckProblems problems={problems} />
      {warnings && <DeckWarnings load={load} authored={authored} {...warnings} />}
    </section>
  );
}
