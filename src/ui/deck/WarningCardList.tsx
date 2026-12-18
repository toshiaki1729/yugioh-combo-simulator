import { useId, useLayoutEffect, useState } from 'react';
import type { WarningEnvironment } from '../../warnings';
import { cardSearchMessages } from '../cards/cardSearchMessages';
import type { RunWarningAction } from './WarningEnvironmentControls';
import { warningScreenMessages as messages } from './warningScreenMessages';
import type { WarningAction, WarningRow } from './warningWorkspace';

/** 警戒する誘発の一覧が受け取るもの。definitions は CID ごとの効果の定義の有無。 */
export interface WarningCardListProps {
  rows: readonly WarningRow[];
  deckId: string;
  selected: WarningEnvironment | undefined;
  nameOf: (konamiId: number) => string;
  definitions: ReadonlyMap<number, boolean> | undefined;
  run: RunWarningAction;
  /** 行が残らなかったときにフォーカスを移す見出し。 */
  headingId: string;
}

interface RowButton {
  label: string;
  action: WarningAction;
  notice: string;
}

interface FocusRequest {
  key: string;
  index: number;
  previous: Element | null;
}

// 押したボタンが行ごと入れ替わるため、描き直した後に同じ行・次の行・前の行・見出しの順で移す。
function useRowFocus(listId: string, headingId: string) {
  const [request, requestFocus] = useState<FocusRequest>();
  useLayoutEffect(() => {
    if (!request || request.previous?.isConnected) return;
    const list = document.getElementById(listId);
    const rows = [...list?.children ?? []];
    const row = rows.find(item => item.getAttribute('data-row-key') === request.key)
      ?? rows[request.index] ?? rows[request.index - 1];
    const target = row?.querySelector<HTMLElement>('button') ?? document.getElementById(headingId);
    target?.focus();
  }, [request, listId, headingId]);
  return requestFocus;
}

function listButtons(row: WarningRow, name: string, deckId: string,
  selected: WarningEnvironment | undefined): RowButton[] {
  const { konamiId } = row;
  const reset: WarningAction = { type: 'resetDeckCard', deckId, konamiId };
  const fromEnvironment: RowButton[] = selected ? [{ label: messages.removeFromEnvironment,
    action: { type: 'setEnvironmentCard', id: selected.id, konamiId, isWarned: false },
    notice: messages.removedFromEnvironment(name, selected.name) }] : [];
  switch (row.kind) {
    case 'inherited': return [{ label: messages.removeForDeck,
      action: { type: 'setDeckCard', deckId, konamiId, isWarned: false },
      notice: messages.removedForDeck(name) }, ...fromEnvironment];
    case 'removed': return [{ label: messages.undoRemoval, action: reset,
      notice: messages.removalUndone(name) }, ...fromEnvironment];
    case 'added': return [{ label: messages.undoAddition, action: reset,
      notice: messages.additionUndone(name) }];
    case 'removedOnly':
      return [{ label: messages.undoRemoval, action: reset, notice: messages.removalUndone(name) }];
  }
}

function describeMark(kind: WarningRow['kind']) {
  if (kind === 'added') return messages.marks.added;
  return kind === 'inherited' ? '' : messages.marks.removed;
}

function describeDefinition(hasDefinition: boolean | undefined) {
  if (hasDefinition === undefined) return '';
  return hasDefinition ? cardSearchMessages.hasEffectDefinitions
    : cardSearchMessages.hasNoEffectDefinitions;
}

/**
 * 選んでいる環境の誘発と、このデッキでの変更（「このデッキだけ追加」「このデッキでは外す」）を
 * 1 つの一覧に並べる。変更した行には、取り消すボタンを置く。
 */
export function WarningCardList({
  rows, deckId, selected, nameOf, definitions, run, headingId,
}: WarningCardListProps) {
  const listId = useId();
  const requestFocus = useRowFocus(listId, headingId);
  if (rows.length === 0) return <p className="DeckList-summary">{messages.noCards}</p>;
  return (
    <ul className="DeckList-rows" id={listId}>
      {rows.map((row, index) => {
        const name = nameOf(row.konamiId);
        const mark = describeMark(row.kind);
        const definition = describeDefinition(definitions?.get(row.konamiId));
        async function handleClick(button: RowButton) {
          const previous = document.activeElement;
          const problem = await run(button.action, button.notice);
          requestFocus({ key: row.key, index, previous: problem ? previous : null });
        }
        return (
          <li className="DeckRow" key={row.key} data-row-key={row.key}>
            <span className="DeckRow-name">{name}</span>
            {definition && <span className="DeckRow-note">{definition}</span>}
            {mark && <span className="DeckWarnings-mark">{mark}</span>}
            <span className="DeckRow-controls">
              {listButtons(row, name, deckId, selected).map(button => (
                <button type="button" key={button.label} onClick={() => handleClick(button)}
                  aria-label={messages.withTarget(button.label, name)}>
                  {button.label}
                </button>
              ))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
