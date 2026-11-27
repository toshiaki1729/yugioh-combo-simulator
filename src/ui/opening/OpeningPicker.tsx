import { useId } from 'react';
import { OPENING_HAND_SIZE, type DeckVersion, type HandUse } from '../../core';
import type { CardLookup, DeckDraft } from '../../deck';
import { listOpeningCandidates, type OpeningCandidate, type SpecifiedPicks } from '../../opening';
import type { CardDb } from '../cards/useCardDb';
import { REMOVE_BUTTON_ATTRIBUTE, useRemovalFocus } from '../deck/useRemovalFocus';
import { getChoiceKey, isSameChoice, labelCandidate } from './candidateLabels';
import { openingScreenMessages as messages } from './openingScreenMessages';
import type { OpeningActions } from './useOpeningActions';

/** 指定中の画面が受け取るもの。deck と picks は同じ版を指す。 */
export interface OpeningPickerProps {
  deck: DeckVersion;
  draft: DeckDraft;
  picks: SpecifiedPicks;
  cardDb: CardDb | undefined;
  getCard: CardLookup;
  actions: OpeningActions;
}

// 押せないときも aria-disabled にとどめ、押した直後にフォーカスが外れないようにする。
function CandidateRow({ candidate, isHandFull, onPick }: {
  candidate: OpeningCandidate; isHandFull: boolean; onPick: (candidate: OpeningCandidate) => void;
}) {
  const canPick = candidate.available > 0 && !isHandFull;
  function handleClick() {
    if (canPick) onPick(candidate);
  }
  return (
    <li className="OpeningRow">
      <span className="OpeningRow-name">{candidate.label}</span>
      <span className="OpeningRow-note tabular-nums">
        {messages.remainingCopies(candidate.available)}
      </span>
      <button type="button" className="OpeningRow-action"
        aria-label={messages.addToHandLabel(candidate.label)}
        aria-disabled={!canPick} onClick={handleClick}>
        {messages.addToHand}
      </button>
    </li>
  );
}

function PickedRow({ position, label, use, actions, onRemoving }: {
  position: number; label: string; use: HandUse; actions: OpeningActions; onRemoving: () => void;
}) {
  const removeProps = { [REMOVE_BUTTON_ATTRIBUTE]: '' };
  function handleRemove() {
    onRemoving();
    actions.unpick(position);
  }
  return (
    <li className="OpeningRow">
      <span className="OpeningRow-position tabular-nums">{messages.position(position + 1)}</span>
      <span className="OpeningRow-name">{label}</span>
      <label className="OpeningRow-use">
        <input type="checkbox" checked={use === 'reserved'}
          aria-label={messages.notUseLabel(position + 1, label)}
          onChange={() => actions.togglePicked(position)} />
        {messages.notUse}
      </label>
      <button type="button" className="OpeningRow-action"
        aria-label={messages.removeLabel(position + 1, label)} onClick={handleRemove}
        {...removeProps}>
        {messages.remove}
      </button>
    </li>
  );
}

/** メインデッキの候補から 5 枚を選び、選んだ順に「使わない」を付けて初手を作る。 */
export function OpeningPicker({
  deck, draft, picks, cardDb, getCard, actions,
}: OpeningPickerProps) {
  const headingId = useId();
  const listId = useId();
  const requestFocus = useRemovalFocus();
  const listed = listOpeningCandidates(deck, picks, getCard);
  if (!listed.ok) return <p className="OpeningSection-error">{listed.diagnostic.reason}</p>;
  const candidates = listed.value.map(candidate =>
    ({ ...candidate, label: labelCandidate(candidate, draft, cardDb) }));
  const isHandFull = picks.hand.length >= OPENING_HAND_SIZE;
  const findLabel = (pick: SpecifiedPicks['hand'][number]) =>
    candidates.find(candidate => isSameChoice(candidate.card, pick.card))?.label ?? '';

  return (
    <div className="OpeningPicker">
      <h3 className="OpeningSection-subheading">{messages.candidatesHeading}</h3>
      <ul className="OpeningSection-rows">
        {candidates.map(candidate => (
          <CandidateRow key={getChoiceKey(candidate.card)} candidate={candidate}
            isHandFull={isHandFull} onPick={() => actions.pick(candidate.card)} />
        ))}
      </ul>
      <h3 className="OpeningSection-subheading" id={headingId} tabIndex={-1}>
        {messages.pickedHeading(picks.hand.length)}
      </h3>
      {picks.hand.length > 0 && (
        <ol className="OpeningSection-rows" id={listId}>
          {picks.hand.map((pick, position) => (
            <PickedRow key={position} position={position} label={findLabel(pick)} use={pick.use}
              actions={actions}
              onRemoving={() => requestFocus({ listId, rowIndex: position, headingId })} />
          ))}
        </ol>
      )}
      <button type="button" className="OpeningPicker-make" disabled={!isHandFull}
        onClick={actions.makeSpecified}>
        {messages.make}
      </button>
    </div>
  );
}
