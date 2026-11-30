import { useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import { DEFAULT_GOAL_COUNT, goalZones, type GoalAlternative, type GoalZone } from '../../moves';
import { CardSearchPanel, type CardSearchPanelProps } from '../cards/CardSearch';
import type { CardSearchResult } from '../cards/CardSearchResults';
import type { BookSources } from '../route/bookWorkspace';
import { goalScreenMessages as words } from './goalScreenMessages';

/**
 * 目標の候補を 1 つ選ぶ欄が受け取るもの。label は開くボタンの文、labelName はどこに加えるかを
 * 添えたボタンの名前。onAdd は選んだ候補を受け取る。
 */
export interface GoalCardPickerProps {
  label: string;
  labelName: string;
  sources: BookSources;
  onAdd: (alternative: GoalAlternative) => void;
}

// カードの種類などの属性は、手札などの特定できないカードと照合できるように候補へ添える。
function buildAlternative(sources: BookSources, card: CardSearchResult['card'], zone: GoalZone,
  count: number): GoalAlternative {
  const { catalog } = assembleCatalog([card.konamiId], sources.cardDb, sources.authored);
  const attributes = catalog.cards.find(row => row.konamiId === card.konamiId)?.attributes;
  return { konamiId: card.konamiId, cardName: card.name, zone, count,
    ...(attributes && { attributes }) };
}

function readCount(text: string) {
  const count = Number(text);
  return Number.isInteger(count) && count > 0 ? count : undefined;
}

// 開いたときは「領域」の選んである候補へ、閉じたときは開いたボタンへフォーカスを移す。DOM との
// 同期だけを行う。
function usePickerFocus(isOpen: boolean) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (isOpen) panelRef.current?.querySelector<HTMLElement>('input:checked')?.focus();
    else if (wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);
  return { buttonRef, panelRef };
}

interface FieldsProps {
  zone: GoalZone;
  countText: string;
  onZone: (zone: GoalZone) => void;
  onCount: (text: string) => void;
}

// 領域は手順の入力と同じく、矢印キーで選べるラジオボタンにする。
function PickerFields({ zone, countText, onZone, onCount }: FieldsProps) {
  const groupName = useId();
  const countId = useId();
  return (
    <div className="GoalPicker-fields">
      <fieldset className="MoveForm-fieldset">
        <legend className="MoveForm-legend">{words.zone}</legend>
        {goalZones.map(value => (
          <label className="MoveForm-option" key={value}>
            <input type="radio" name={groupName} value={value} checked={value === zone}
              onChange={() => onZone(value)} />
            <span className="MoveForm-optionText">{words.zones[value]}</span>
          </label>
        ))}
      </fieldset>
      <div className="MoveForm-field">
        <label htmlFor={countId}>{words.count}</label>
        <input id={countId} type="number" min={1} step={1} inputMode="numeric"
          value={countText} onChange={(event: ChangeEvent<HTMLInputElement>) =>
            onCount(event.target.value)} />
      </div>
    </div>
  );
}

/**
 * 「条件を追加する」「候補を追加する」で開く欄。領域と枚数を選び、カード名で検索した結果の
 * 「追加する」で、そのカードを目標の候補にする。
 */
export function GoalCardPicker({ label, labelName, sources, onAdd }: GoalCardPickerProps) {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [zone, setZone] = useState<GoalZone>('field');
  const [countText, setCountText] = useState(String(DEFAULT_GOAL_COUNT));
  const { buttonRef, panelRef } = usePickerFocus(isOpen);
  const count = readCount(countText);
  const search: CardSearchPanelProps = { load: { status: 'ready', cardDb: sources.cardDb },
    authored: { ok: true, value: sources.authored } };
  function handleAdd(card: CardSearchResult['card']) {
    if (count === undefined) return;
    setIsOpen(false);
    onAdd(buildAlternative(sources, card, zone, count));
  }
  function renderActions({ card }: CardSearchResult) {
    return (
      <button type="button" disabled={count === undefined}
        aria-label={words.addCardLabel(card.name)} onClick={() => handleAdd(card)}>
        {words.addCard}
      </button>
    );
  }
  return (
    <div className="GoalPicker">
      <button type="button" ref={buttonRef} aria-expanded={isOpen} aria-controls={panelId}
        aria-label={labelName} onClick={() => setIsOpen(!isOpen)}>{label}</button>
      {isOpen && (
        <div className="GoalPicker-panel" id={panelId} ref={panelRef} role="group"
          aria-label={labelName}>
          <PickerFields zone={zone} countText={countText} onZone={setZone}
            onCount={setCountText} />
          {count === undefined && <p className="MoveForm-problem">{words.countInvalid}</p>}
          <CardSearchPanel {...search} renderActions={renderActions} />
          <div className="MoveForm-buttons">
            <button type="button" onClick={() => setIsOpen(false)}>{words.cancel}</button>
          </div>
        </div>
      )}
    </div>
  );
}
