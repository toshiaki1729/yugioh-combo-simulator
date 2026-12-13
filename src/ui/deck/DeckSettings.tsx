import { useId, type ChangeEvent } from 'react';
import { deckLimits, deckMessages, getDeckRulesContext, type DeckDraft } from '../../deck';
import { deckScreenMessages as messages } from './deckScreenMessages';
import type { DeckActions } from './useDeckWorkspace';

const formats: DeckDraft['format'][] = ['MD', 'OCG'];
const registrations: DeckDraft['registration'][] = ['full', 'partial'];

// 空欄や整数でない値も丸めずに渡し、検証の問題として伝える。
function parseSize(value: string): number {
  return value.trim() === '' ? Number.NaN : Number(value);
}

function SizeField({ draft, actions }: { draft: DeckDraft; actions: DeckActions }) {
  const inputId = useId();
  const size = draft.partialMainSize;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    actions.setPartialMainSize(parseSize(event.target.value));
  }

  return (
    <div className="DeckSettings-size">
      <label className="DeckSettings-label" htmlFor={inputId}>{messages.partialMainSize}</label>
      <input
        id={inputId}
        className="DeckSettings-sizeInput"
        type="number"
        inputMode="numeric"
        min={deckLimits.minimumMain}
        max={deckLimits.maximumMain}
        step={1}
        value={Number.isNaN(size) ? '' : size}
        onChange={handleChange}
      />
    </div>
  );
}

/** ルールの形式・登録の方法・部分登録のメインデッキの枚数を選ぶ。 */
export function DeckSettings({ draft, actions }: { draft: DeckDraft; actions: DeckActions }) {
  const groupName = useId();
  return (
    <div className="DeckSettings">
      <fieldset className="DeckSettings-group">
        <legend className="DeckSettings-label">{messages.formatLegend}</legend>
        {formats.map(format => (
          <label className="DeckSettings-option" key={format}>
            <input type="radio" name={`${groupName}-format`} checked={draft.format === format}
              onChange={() => actions.setFormat(format)} />
            {messages.formats[format]}
          </label>
        ))}
      </fieldset>
      <p>{deckMessages.copyLimitPolicy(getDeckRulesContext(draft.format))}</p>
      <fieldset className="DeckSettings-group">
        <legend className="DeckSettings-label">{messages.registrationLegend}</legend>
        {registrations.map(registration => (
          <label className="DeckSettings-option" key={registration}>
            <input type="radio" name={`${groupName}-registration`}
              checked={draft.registration === registration}
              onChange={() => actions.setRegistration(registration)} />
            {messages.registrations[registration]}
          </label>
        ))}
      </fieldset>
      {draft.registration === 'partial' && <SizeField draft={draft} actions={actions} />}
    </div>
  );
}
