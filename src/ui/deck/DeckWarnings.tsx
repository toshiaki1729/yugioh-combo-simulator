import { useId, useMemo, useState } from 'react';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { Catalog, DecodeResult } from '../../core';
import type { CardDbLoadState } from '../cards/useCardDb';
import { getCardLabel } from './deckWorkspaceState';
import { WarningCardList } from './WarningCardList';
import { WarningCardSearch } from './WarningCardSearch';
import { WarningEnvironmentControls } from './WarningEnvironmentControls';
import { warningScreenMessages as messages } from './warningScreenMessages';
import {
  getSelectedEnvironment, listWarningRows, type WarningAction, type WarningRow,
  type WarningWorkspace,
} from './warningWorkspace';

/** 警戒する誘発の設定が受け取るもの。apply は受け付けなかった理由を返す（受け付けたら空）。 */
export interface DeckWarningsProps {
  workspace: WarningWorkspace;
  deckId: string;
  load: CardDbLoadState;
  authored: DecodeResult<Catalog>;
  apply: (action: WarningAction) => Promise<string>;
  createEnvironmentId: () => string;
}

// 定義の有無はカタログの組み立て結果から取る。読み込めていなければ表示しない。
function findDefinitions(rows: readonly WarningRow[], load: CardDbLoadState,
  authored: DecodeResult<Catalog>) {
  if (load.status !== 'ready' || !authored.ok) return undefined;
  const { requested } = assembleCatalog(rows.map(row => row.konamiId), load.cardDb, authored.value);
  return new Map([...requested].map(([konamiId, row]) => [konamiId, row.hasEffectDefinitions]));
}

/**
 * デッキの登録の中の「警戒する誘発」。環境を選び、環境の誘発とこのデッキだけの追加・解除を
 * 見ながら切り替える。環境はページ全体で共有し、ほかのデッキからも選べる。
 */
export function DeckWarnings({
  workspace, deckId, load, authored, apply, createEnvironmentId,
}: DeckWarningsProps) {
  const headingId = useId();
  const [announcement, setAnnouncement] = useState('');
  const selected = getSelectedEnvironment(workspace, deckId);
  const rows = useMemo(() => listWarningRows(workspace, deckId), [workspace, deckId]);
  const definitions = useMemo(() => findDefinitions(rows, load, authored), [rows, load, authored]);
  const cardDb = load.status === 'ready' ? load.cardDb : undefined;
  function nameOf(konamiId: number) {
    const card = cardDb?.getCard(konamiId);
    return card && cardDb ? getCardLabel(card, cardDb) : messages.unknownCard(konamiId);
  }
  // 受け付けなかった理由は、操作した入力欄の横に出す。
  async function run(action: WarningAction, notice: string) {
    const problem = await apply(action);
    setAnnouncement(problem ? '' : notice);
    return problem;
  }
  return (
    <div className="DeckWarnings" role="group" aria-labelledby={headingId}>
      <h3 className="DeckList-heading" id={headingId} tabIndex={-1}>{messages.heading}</h3>
      <WarningEnvironmentControls environments={workspace.environments} deckId={deckId}
        selected={selected} run={run} createEnvironmentId={createEnvironmentId} />
      <WarningCardList rows={rows} deckId={deckId} selected={selected} nameOf={nameOf}
        definitions={definitions} run={run} headingId={headingId} />
      <WarningCardSearch load={load} authored={authored} deckId={deckId} selected={selected}
        run={run} />
      <p className="DeckWorkspace-status" role="status">{announcement}</p>
    </div>
  );
}
