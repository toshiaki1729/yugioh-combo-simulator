import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { goalMessages, type GoalAlternative, type GoalCondition, type GoalTier }
  from '../../moves';
import type { BookSources } from '../route/bookWorkspace';
import type { RouteAction } from '../route/routeWorkspace';
import { GoalCardPicker } from './GoalCardPicker';
import { describeAlternative } from './goalRows';
import { goalScreenMessages as words } from './goalScreenMessages';

/**
 * 1 つの段階の編集欄が受け取るもの。focus は、操作の後にフォーカスを移す先を data-goal-focus の
 * 値で親に伝える。
 */
export interface GoalTierEditorProps {
  tier: GoalTier;
  index: number;
  count: number;
  sources: BookSources;
  dispatch: (action: RouteAction) => void;
  focus: (key: string) => void;
}

/** 段階の操作の後にフォーカスを移す先の data-goal-focus の値。 */
export const tierFocusKeys = {
  name: (index: number) => `tier-name-${index}`,
  up: (index: number) => `tier-up-${index}`,
  down: (index: number) => `tier-down-${index}`,
  add: 'tier-add',
};

// 名前は欄を離れたときか Enter で記録する。空にしたときは元の名前に戻す。Enter で記録すると欄を
// 作り直すため、同じ段階の名前の欄へフォーカスを戻す。
function TierNameField({ tier, index, dispatch, focus }: Pick<GoalTierEditorProps, 'tier'
  | 'index' | 'dispatch' | 'focus'>) {
  const fieldId = useId();
  const [text, setText] = useState(tier.name);
  function save() {
    if (!text.trim()) setText(tier.name);
    else if (text !== tier.name) dispatch({ type: 'renameTier', index, name: text });
  }
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    focus(tierFocusKeys.name(index));
    save();
  }
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setText(event.target.value);
  }
  return (
    <form className="GoalEditor-name" onSubmit={handleSubmit}>
      <label htmlFor={fieldId}>{words.tierName}</label>
      <input id={fieldId} type="text" value={text} data-goal-focus={tierFocusKeys.name(index)}
        onChange={handleChange} onBlur={save} />
    </form>
  );
}

// 上へ・下へで並べ替えた後は、動かした段階の同じ向きのボタン（端に着いたら逆向き）へ移す。
function TierButtons({ tier, index, count, dispatch, focus }: Omit<GoalTierEditorProps,
  'sources'>) {
  function move(to: number) {
    const isTop = to === 0;
    const isBottom = to === count - 1;
    const isUp = to < index;
    let key = isUp ? tierFocusKeys.up(to) : tierFocusKeys.down(to);
    if (isUp && isTop) key = tierFocusKeys.down(to);
    if (!isUp && isBottom) key = tierFocusKeys.up(to);
    focus(key);
    dispatch({ type: 'editGoals', edit: { list: 'tiers', kind: 'reorder', index, to } });
  }
  function handleRemove() {
    focus(tierFocusKeys.add);
    dispatch({ type: 'editGoals', edit: { list: 'tiers', kind: 'remove', index } });
  }
  return (
    <div className="MoveForm-buttons">
      {index > 0 && (
        <button type="button" data-goal-focus={tierFocusKeys.up(index)}
          aria-label={words.moveUpLabel(tier.name)} onClick={() => move(index - 1)}>
          {words.moveUp}
        </button>
      )}
      {index < count - 1 && (
        <button type="button" data-goal-focus={tierFocusKeys.down(index)}
          aria-label={words.moveDownLabel(tier.name)} onClick={() => move(index + 1)}>
          {words.moveDown}
        </button>
      )}
      <button type="button" aria-label={words.removeTierLabel(tier.name)} onClick={handleRemove}>
        {words.removeTier}
      </button>
    </div>
  );
}

interface ConditionProps extends GoalTierEditorProps {
  condition: GoalCondition;
  number: number;
}

// 1 つの条件。候補が 2 つ以上なら「どれか 1 つ」と書き、候補ごとに外すボタンを置く。
function ConditionRow({ tier, index, condition, number, sources, dispatch, focus }:
  ConditionProps) {
  const position = number - 1;
  const base = { tier: index, condition: position } as const;
  function removeAlternative(alternative: number) {
    focus(tierFocusKeys.name(index));
    dispatch({ type: 'editGoals', edit: { list: 'alternatives', ...base, kind: 'remove',
      index: alternative } });
  }
  function addAlternative(value: GoalAlternative) {
    dispatch({ type: 'editGoals', edit: { list: 'alternatives', ...base, kind: 'add',
      index: condition.alternatives.length, value } });
  }
  function removeCondition() {
    focus(tierFocusKeys.name(index));
    dispatch({ type: 'editGoals', edit: { list: 'conditions', tier: index, kind: 'remove',
      index: position } });
  }
  return (
    <li className="GoalEditor-condition">
      <p className="GoalEditor-conditionName">
        {words.conditionName(number, condition.alternatives.length > 1)}
      </p>
      {condition.alternatives.length === 0
        ? <p className="MoveForm-problem">{goalMessages['empty-condition']}</p> : (
          <ul className="GoalEditor-alternatives">
            {condition.alternatives.map((alternative, row) => (
              <li className="GoalEditor-alternative" key={row}>
                <span>{describeAlternative(alternative)}</span>
                <button type="button" onClick={() => removeAlternative(row)}
                  aria-label={words.removeAlternativeLabel(describeAlternative(alternative))}>
                  {words.removeAlternative}
                </button>
              </li>
            ))}
          </ul>
        )}
      <div className="MoveForm-buttons">
        <GoalCardPicker label={words.addAlternative} sources={sources} onAdd={addAlternative}
          labelName={words.addAlternativeLabel(tier.name, number)} />
        <button type="button" aria-label={words.removeConditionLabel(tier.name, number)}
          onClick={removeCondition}>{words.removeCondition}</button>
      </div>
    </li>
  );
}

/** 段階の名前・並べ替え・外す、条件の一覧、「条件を追加する」。条件の無い段階は注意を出す。 */
export function GoalTierEditor(props: GoalTierEditorProps) {
  const { tier, index, sources, dispatch, focus } = props;
  function addCondition(value: GoalAlternative) {
    dispatch({ type: 'editGoals', edit: { list: 'conditions', tier: index, kind: 'add',
      index: tier.conditions.length, value: { alternatives: [value] } } });
  }
  return (
    <li className="GoalEditor-tier" role="group" aria-label={words.tierGroup(tier.name)}>
      <TierNameField key={tier.name} tier={tier} index={index} dispatch={dispatch}
        focus={focus} />
      <TierButtons {...props} />
      {tier.conditions.length === 0
        ? <p className="MoveForm-problem">{goalMessages['empty-tier']}</p> : (
          <ol className="GoalEditor-conditions">
            {tier.conditions.map((condition, row) => (
              <ConditionRow key={row} {...props} condition={condition} number={row + 1} />
            ))}
          </ol>
        )}
      <GoalCardPicker label={words.addCondition} sources={sources} onAdd={addCondition}
        labelName={words.addConditionLabel(tier.name)} />
    </li>
  );
}
