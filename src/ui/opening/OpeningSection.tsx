import { useId, type RefObject } from 'react';
import type { DeckVersion } from '../../core';
import type { CardLookup, DeckDraft } from '../../deck';
import type { CardDb } from '../cards/useCardDb';
import { CurrentOpening } from './CurrentOpening';
import { OpeningPicker } from './OpeningPicker';
import { openingScreenMessages as messages } from './openingScreenMessages';
import { RemakeConfirm } from './RemakeConfirm';
import type { OpeningWorkspace } from './openingWorkspace';
import type { OpeningActions } from './useOpeningActions';
import './OpeningSection.css';

/** 初手の画面が受け取るもの。deck は問題のないデッキの今の版で、問題があれば undefined。 */
export interface OpeningSectionProps {
  headingRef?: RefObject<HTMLHeadingElement>;
  draft: DeckDraft;
  workspace: OpeningWorkspace;
  deck: DeckVersion | undefined;
  cardDb: CardDb | undefined;
  getCard: CardLookup;
  /** 展開の手順を入力済みなら真。作った初手の「使わない」を切り替えさせない。 */
  isUseLocked: boolean;
  /** 保持した前の版に手順があり、今の版の手順を取り消しても切り替えられないとき真。 */
  isLockedByEarlierRevisions?: boolean;
  lockReason?: string;
  actions: OpeningActions;
}

/** 手札を指定するか、ランダムに引いて初手を作り、最後に作った初手を表示する。 */
export function OpeningSection({
  draft, workspace, deck, cardDb, getCard, isUseLocked, isLockedByEarlierRevisions,
  actions, lockReason, headingRef,
}: OpeningSectionProps) {
  const headingId = useId();
  const reasonId = useId();
  const canMake = deck !== undefined && cardDb !== undefined;
  const describedBy = canMake ? undefined : reasonId;
  const { picks, made, notice, error, pendingRemake } = workspace;
  return (
    <section className="OpeningSection" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>{messages.heading}</h2>
      {!canMake && (
        <p className="OpeningSection-reason" id={reasonId}>
          {cardDb ? messages.needsValidDeck : messages.needsCardData}
        </p>
      )}
      <div className="OpeningSection-actions">
        <button type="button" disabled={!canMake} aria-describedby={describedBy}
          onClick={actions.startPicking}>
          {messages.specify}
        </button>
        <button type="button" disabled={!canMake} aria-describedby={describedBy}
          onClick={actions.makeRandom}>
          {messages.random}
        </button>
      </div>
      {/* 同じ文でも、作り直すたびに要素を入れ替えて読み上げさせる。 */}
      <p className="OpeningSection-notice" role="status">
        {notice && <span key={made?.opening.id}>{notice}</span>}
      </p>
      <div className="OpeningSection-error" aria-live="polite">{error}</div>
      {canMake && pendingRemake && <RemakeConfirm method={pendingRemake} actions={actions} />}
      {canMake && picks && (
        <OpeningPicker deck={deck} draft={draft} picks={picks} cardDb={cardDb} getCard={getCard}
          actions={actions} />
      )}
      {made && (
        <CurrentOpening lockReason={lockReason} made={made} draft={draft} getCard={getCard}
          canRedraw={canMake}
          reasonId={describedBy} isUseLocked={isUseLocked}
          isLockedByEarlierRevisions={isLockedByEarlierRevisions} actions={actions} />
      )}
    </section>
  );
}
