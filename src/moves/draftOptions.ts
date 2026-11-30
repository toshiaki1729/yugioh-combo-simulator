import type { ChoiceDefinition, EffectClause, EffectDefinition } from '../core';
import type { DraftCandidate, OptionPart } from './draftTypes';
import { checkDraftSelector, type EffectFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';

type Option = Extract<ChoiceDefinition, { kind: 'option' }>;

// セレクターの属性順とゾーンの列挙順は、選択肢の意味を変えない。
function describeValue(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.map(describeValue).sort());
  if (value && typeof value === 'object') {
    return JSON.stringify(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, describeValue(item)]));
  }
  return JSON.stringify(value);
}

/** 選択肢や召喚条件を、節に記された操作・枚数・行き先で説明する。 */
export function describeClause(entry: EffectClause): OptionPart {
  if (entry.capability === 'unsupported') return { action: 'manual', sourceText: entry.sourceText };
  const { action } = entry;
  const choices = entry.choices.flatMap(value => 'minimum' in value ? [{
    minimum: value.minimum, maximum: value.maximum, selector: value.selector }] : []);
  return { action: action.kind, choices,
    ...('selector' in action && { selector: action.selector }),
    ...('to' in action && { destination: action.to, face: action.destinationFace,
      reason: action.reason }),
    ...('destinationSide' in action && { side: action.destinationSide }),
    ...('recipient' in action && { side: action.recipient }),
    ...('method' in action && { method: action.method }),
    ...('count' in action && { quantity: action.count }),
    ...('amount' in action && { quantity: action.amount }) };
}

/** キーのつづりを解釈せず、選んだ先の処理から表示する内容を得る。 */
export function describeDraftOptions(effect: EffectDefinition, choice: Option) {
  const rows: DraftCandidate[] = [];
  const groups = new Map<string, string[]>();
  for (const id of choice.optionKeys) {
    const labels = choice.optionLabels;
    const label = labels && Object.hasOwn(labels, id) ? labels[id] : undefined;
    const description: OptionPart[] = [];
    for (const entry of effect.clauses) {
      if (entry.whenOption?.choiceKey !== choice.key || entry.whenOption.optionKey !== id) continue;
      description.push(describeClause(entry));
    }
    const signature = label ? JSON.stringify(label.trim())
      : description.map(describeValue).join('/');
    groups.set(signature, [...groups.get(signature) ?? [], id]);
    rows.push(label ? { id, label } : { id, description });
  }
  const ambiguous = [...groups].filter(([key, ids]) => !key || ids.length > 1)
    .flatMap(([, ids]) => ids);
  if (ambiguous.length) {
    const code = 'draft-option-labels';
    return { ok: false, diagnostic: { code, path: ['choices', choice.key],
      detail: ambiguous.join(', '),
      reason: moveMessages.draftProblems[code]() } } as const;
  }
  return { ok: true, value: rows } as const;
}

/** 発動元の現在の所在から、配置が一意に決まる選択肢を求める。 */
export function getPlacementOption(frame: EffectFrame, choice: Option) {
  if (frame.phase !== 'activation') return;
  const source = frame.state.cards.find(row => row.instanceId === frame.source.instanceId);
  if (!source) return;
  const options = new Map<string, boolean>();
  for (const entry of frame.effect.clauses) {
    if (entry.phase !== 'activation' || !entry.isMandatory || entry.capability !== 'supported'
      || entry.whenOption?.choiceKey !== choice.key) continue;
    const { action } = entry;
    if (action.kind !== 'move' || action.reason !== 'place' || action.cause !== 'rule'
      || action.selector.relation !== 'effectSource') continue;
    const issue = checkDraftSelector(frame, action.selector, source);
    if (issue?.status === '情報不足') return;
    options.set(entry.whenOption.optionKey, !issue);
  }
  if (choice.optionKeys.some(key => !options.has(key))) return;
  const matches = choice.optionKeys.filter(key => options.get(key));
  if (matches.length === 1) return matches[0];
}
