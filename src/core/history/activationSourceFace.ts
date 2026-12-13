import type { Condition, EffectClause, EffectDefinition } from '../catalog/definitions';
import type { LocatedCard } from '../state/cards';
import { combine, type Verdict } from './evaluateConditions';

function mustFlipSource(row: EffectClause, activation: readonly EffectClause[]) {
  function isRequired(entry: EffectClause) {
    return entry.isMandatory && !entry.whenOption && entry.requiresApplied === undefined;
  }
  if (!isRequired(row)) return false;
  const choices = row.subjectChoice === undefined ? row.choices : activation
    .slice(0, activation.indexOf(row) + 1).filter(isRequired).flatMap(entry => entry.choices)
    .filter(choice => choice.key === row.subjectChoice);
  if (!choices.length) return row.subjectChoice === undefined;
  const [choice] = choices;
  return choices.length === 1 && 'minimum' in choice && choice.minimum === 1
    && choice.maximum === 1 && choice.selector.relation === 'effectSource';
}

/** 裏側からの発動を認める条件、支払い、未確認の本文を区別する。 */
export function checkMonsterSourceFace(definition: EffectDefinition, source: LocatedCard,
  conditions: Verdict, evaluate: (condition: Condition) => Verdict, isCurrent: boolean,
  recordedFlips?: ReadonlySet<string>): Verdict {
  if (definition.domain !== 'monster' && definition.domain !== 'granted') return conditions;
  const { location } = source;
  if (location.zone !== 'monster' && location.zone !== 'extraMonster') return conditions;
  if (location.face !== 'down') return conditions;
  const activation = definition.clauses.filter(row => row.phase === 'activation');
  const flipCosts = activation.filter(row => row.capability === 'supported'
    && row.action.kind === 'move' && row.action.cause === 'cost'
    && row.action.reason === 'place'
    && row.action.selector.relation === 'effectSource' && row.action.selector.face !== 'up'
    && row.action.selector.zones.includes(location.zone) && row.action.to === location.zone
    && row.action.destinationFace === 'up');
  if (recordedFlips ? flipCosts.some(row => recordedFlips.has(row.key))
    : flipCosts.some(row => mustFlipSource(row, activation))) return conditions;
  function evaluateException(condition: Condition): Verdict {
    if (condition.kind === 'all' || condition.kind === 'any') {
      const permission = combine('any', condition.conditions.map(evaluateException));
      if (condition.kind === 'any') return permission;
      return combine('all', [permission, evaluate(condition)]);
    }
    if (condition.kind === 'unsupported' || (condition.kind === 'present' && condition.minimum > 0
      && condition.selector.relation === 'effectSource' && condition.selector.face === 'down')) {
      return evaluate(condition);
    }
    return { kind: 'disproved' };
  }
  const permission = combine('any', definition.conditions.map(evaluateException));
  if (permission.kind !== 'disproved') return combine('all', [conditions, permission]);
  const unread = activation.find(row => row.capability === 'unsupported');
  if (unread || (flipCosts.length && !recordedFlips)) {
    return { kind: 'undecidable', cause: 'unsupported',
      ...(isCurrent && unread && { sourceText: unread.sourceText }) };
  }
  return { kind: 'disproved', code: 'activation-source-face-down',
    selector: { zones: [location.zone], side: 'actor', relation: 'effectSource', face: 'up' } };
}

