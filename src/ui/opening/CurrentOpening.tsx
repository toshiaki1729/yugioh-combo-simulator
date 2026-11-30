import { useId, useLayoutEffect, useRef } from 'react';
import type { CardLookup, DeckDraft } from '../../deck';
import { summarizeOpening } from '../../opening';
import { getDraftReference, type MadeOpening } from './openingWorkspace';
import { openingScreenMessages as messages } from './openingScreenMessages';
import type { OpeningActions } from './useOpeningActions';

/** 作った初手の表示が受け取るもの。canRedraw はデッキに問題が無いときだけ真。 */
export interface CurrentOpeningProps {
  made: MadeOpening;
  draft: DeckDraft;
  getCard: CardLookup;
  canRedraw: boolean;
  /** 引き直せない理由の要素の id。 */
  reasonId: string | undefined;
  /** 展開の手順を入力済みなら真。「使わない」の切り替えを止め、理由を出す。 */
  isUseLocked: boolean;
  /** 保持した前の版に手順があり、今の版の手順を取り消しても切り替えられないとき真。 */
  isLockedByEarlierRevisions?: boolean;
  actions: OpeningActions;
}

// 新しい初手を作ったときだけ見出しへ移す。「使わない」の切り替えでは識別子が変わらない。
function useFocusOnNewOpening(openingId: string) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    headingRef.current?.focus();
  }, [openingId]);
  return headingRef;
}

/** 記録した初手を、記録だけから表示する。今のデッキとは版の比較にだけ使う。 */
export function CurrentOpening({
  made, draft, getCard, canRedraw, reasonId, isUseLocked, isLockedByEarlierRevisions = false,
  actions,
}: CurrentOpeningProps) {
  const lockId = useId();
  const { opening } = made;
  const headingRef = useFocusOnNewOpening(opening.id);
  const summary = summarizeOpening(opening, getDraftReference(draft), getCard);
  const { remaining } = summary;
  return (
    <div className="CurrentOpening">
      <h3 className="OpeningSection-subheading" ref={headingRef} tabIndex={-1}>
        {messages.currentHeading}
      </h3>
      {summary.isFromEarlierVersion && (
        <p className="CurrentOpening-earlier">{messages.earlierVersion}</p>
      )}
      <p>{messages.method(summary.method)}</p>
      {isUseLocked && (
        <p className="CurrentOpening-locked" id={lockId}>
          {isLockedByEarlierRevisions ? messages.useLockedByEarlierRevisions : messages.useLocked}
        </p>
      )}
      <ol className="OpeningSection-rows">
        {summary.hand.map(({ label, use }, position) => (
          <li className="OpeningRow" key={position}>
            <span className="OpeningRow-position tabular-nums">
              {messages.position(position + 1)}
            </span>
            <span className="OpeningRow-name">{label}</span>
            <label className="OpeningRow-use">
              <input type="checkbox" checked={use === 'reserved'} disabled={isUseLocked}
                aria-label={messages.notUseLabel(position + 1, label)}
                aria-describedby={isUseLocked ? lockId : undefined}
                onChange={() => actions.toggleMadeUse(position)} />
              {messages.notUse}
            </label>
          </li>
        ))}
      </ol>
      <div className="CurrentOpening-remaining tabular-nums">
        <p>{messages.remainingMain(remaining)}</p>
        <p>{messages.extra(remaining.extra)}</p>
        {remaining.side > 0 && <p>{messages.side(remaining.side)}</p>}
      </div>
      {opening.method === 'sampled' && (
        <button type="button" className="CurrentOpening-redraw" disabled={!canRedraw}
          aria-describedby={reasonId} onClick={actions.makeRandom}>
          {messages.redraw}
        </button>
      )}
    </div>
  );
}
