import type { Catalog, Condition, EffectClause, EffectDefinition, Selector }
  from '../catalog/definitions';
import type { Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { Diagnostic } from '../judgment/judgment';
import { failUnknownFact, unnamedCardsDiagnostic } from '../operations/operationMessages';
import type { LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { queryDeckPresence } from '../state/queryDeckPresence';
import { isEvaluatorAtLeast, usesResponseRules } from './history';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import { findPendingDisposal } from '../operations/negatedCardActivation';
import { responseMessages } from './responseMessages';
import { evaluateRespondedEffect } from './respondedEffect';

type PresenceCondition = Extract<Condition, { kind: 'present' | 'absent' }>;
type Verdict =
  | { kind: 'satisfied' }
  | { kind: 'disproved'; selector?: Selector; code?: 'activation-source-face-down' }
  | { kind: 'undecidable'; cause: 'unsupported' }
  | { kind: 'undecidable'; cause: 'hidden'; zone: Location['zone'] }
  | { kind: 'undecidable'; cause: 'fact'; finding: Diagnostic };

function combine(kind: 'all' | 'any', members: Verdict[], recorded?: GameState): Verdict {
  if (kind === 'all') {
    const negative = members.find(member => member.kind === 'disproved');
    if (negative) return negative;
  } else if (members.some(member => member.kind === 'satisfied')) return { kind: 'satisfied' };
  if (recorded) {
    const unnamed = members.flatMap(member => member.kind === 'undecidable'
      && member.cause === 'fact' && member.finding.code === 'unnamed-cards'
      ? member.finding.unnamedCardIds ?? [] : []);
    if (unnamed.length) {
      const finding = unnamedCardsDiagnostic(recorded, unnamed);
      return { kind: 'undecidable', cause: 'fact', finding };
    }
  }
  const unknown = members.find(member => member.kind === 'undecidable'
    && member.cause !== 'unsupported') ?? members.find(member => member.kind === 'undecidable');
  if (unknown) return unknown;
  return kind === 'all' ? { kind: 'satisfied' } : { kind: 'disproved' };
}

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

// 裏側の発動元を指定した条件は、その条件を含む選択肢が成立するときだけ使う。
function checkMonsterSourceFace(definition: EffectDefinition, source: LocatedCard,
  conditions: Verdict, evaluate: (condition: Condition) => Verdict): Verdict {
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
  if (flipCosts.some(row => mustFlipSource(row, activation))) return conditions;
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
  if (flipCosts.length || activation.some(row => row.capability === 'unsupported')) {
    return { kind: 'undecidable', cause: 'unsupported' };
  }
  return { kind: 'disproved', code: 'activation-source-face-down',
    selector: { zones: [location.zone], side: 'actor', relation: 'effectSource', face: 'up' } };
}

/** 選択範囲に、まだ記録されていない個体があり得る領域を探す。 */
export function findHiddenZone(state: GameState, selector: Selector, actor: Player) {
  const sides = (['self', 'opponent'] as const).filter(player => selector.side === 'either'
    || (player === actor) === (selector.side === 'actor'));
  return selector.zones.find(zone => sides.some(player => {
    const registration = state.players[player].registeredDeck;
    if (zone === 'extra' && selector.face === 'up') return false;
    if (zone === 'extra' || zone === 'side') return registration?.registration !== 'full';
    return !registration && (zone === 'deck' || zone === 'hand');
  }));
}

function evaluateDeck(state: GameState, catalog: Catalog, actor: Player,
  condition: PresenceCondition, evaluator: string): Verdict {
  const { selector } = condition;
  if (selector.zones.length !== 1 || selector.side === 'either' || selector.konamiIds?.length !== 1
    || selector.relation || selector.face || selector.attributes || selector.excludedKonamiIds
    || selector.forEffectNegation) {
    return { kind: 'undecidable', cause: 'unsupported' };
  }
  if (condition.kind === 'present' && condition.minimum !== 1) {
    return { kind: 'undecidable', cause: 'hidden', zone: 'deck' };
  }
  const other = actor === 'self' ? 'opponent' : 'self';
  const player = selector.side === 'actor' ? actor : other;
  const result = queryDeckPresence(state, selector.konamiIds[0], catalog, player, actor,
    undefined, [], evaluator);
  if (result.presence === 'undetermined') {
    return { kind: 'undecidable', cause: 'fact', finding: result.diagnostic };
  }
  return condition.kind === result.presence
    ? { kind: 'satisfied' } : { kind: 'disproved', selector };
}

/** 発動前の盤面で条件を照合する。許可元には応答リンクの情報を渡さない。 */
export function evaluateConditions(state: GameState, catalog: Catalog,
  definition: EffectDefinition, actor: Player, source: LocatedCard,
  evaluator: string, activation?: { triggerSource?: LocatedCard | null; declaredName?: number },
): Verdict {
  const { location } = source;
  const isCurrent = isEvaluatorAtLeast(evaluator, '7');
  const recorded = isCurrent ? state : undefined;
  const checksSource = activation && usesResponseRules(evaluator);
  let missingSourceFact: 'face' | 'zone' | undefined;
  if (checksSource) {
    const isMonster = definition.domain === 'monster' || definition.domain === 'granted';
    const fieldSource = isMonster ? location.zone === 'monster' || location.zone === 'extraMonster'
      : location.zone === 'spellTrap' || location.zone === 'fieldSpell';
    const face = 'face' in location ? location.face : undefined;
    if (!location.zone) missingSourceFact = 'zone';
    else if (fieldSource && face !== 'up' && face !== 'down') missingSourceFact = 'face';
  }
  function evaluate(condition: Condition): Verdict {
    if (condition.kind === 'all' || condition.kind === 'any') {
      return combine(condition.kind, condition.conditions.map(evaluate), recorded);
    }
    if (usesResponseRules(evaluator)) {
      if (condition.kind === 'respondedResolution' || condition.kind === 'respondedFieldEffect'
        || condition.kind === 'outsideCounterTrapResponse') {
        return evaluateRespondedEffect(state, catalog, condition, evaluator);
      }
      if (condition.kind === 'controlsNoCards') {
        const occupied = state.cards.some(card => isField(card.location)
          && card.location.controller === actor && !findPendingDisposal(state, card, evaluator));
        return { kind: occupied ? 'disproved' : 'satisfied' };
      }
      if (condition.kind === 'targetAvailable') {
        const clause = definition.clauses.find(entry => entry.phase === 'activation'
          && entry.key === condition.clauseKey);
        const choice = clause?.choices.find(entry => entry.key === condition.choiceKey);
        if (choice?.kind !== 'targets') return { kind: 'undecidable', cause: 'unsupported' };
        return evaluatePresence({ kind: 'present', selector: choice.selector,
          minimum: choice.minimum }, state);
      }
    }
    if (condition.kind === 'outsideDamageStep' && usesResponseRules(evaluator)) {
      if (state.phase !== 'battle') return { kind: 'satisfied' };
      return { kind: 'undecidable', cause: 'fact', finding: { code: 'battle-step-unknown',
        path: ['phase'], reason: responseMessages['battle-step-unknown'] } };
    }
    if (condition.kind !== 'present' && condition.kind !== 'absent') {
      return { kind: 'undecidable', cause: 'unsupported' };
    }
    return evaluatePresence(condition, state);
  }
  function evaluatePresence(condition: PresenceCondition, board: GameState): Verdict {
    const { selector } = condition;
    if (isCurrent && condition.kind === 'present'
      && condition.minimum === 0) return { kind: 'satisfied' };
    if (isCurrent) {
      if (activation && selector.relation === 'declaredName'
        && activation.declaredName === undefined) {
        const issue = failUnknownFact(source.instanceId, 'declaredName', ['declaredName']);
        return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
      }
      const result = countRecordedMatches(board, catalog, selector,
        condition.kind === 'present' ? condition.minimum : 1, {
          actor, source, evaluator, missingSourceFact, ...activation,
        });
      if (result.kind === 'unknown') {
        return { kind: 'undecidable', cause: 'fact', finding: result.diagnostic };
      }
      return (result.kind === 'enough') === (condition.kind === 'present')
        ? { kind: 'satisfied' } : { kind: 'disproved', selector };
    }
    if (usesResponseRules(evaluator) && selector.zones.includes('deck')) {
      return evaluateDeck(board, catalog, actor, condition, evaluator);
    }
    if (activation && selector.relation === 'declaredName'
      && activation.declaredName === undefined) {
      const issue = failUnknownFact(source.instanceId, 'declaredName', ['declaredName']);
      return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
    }
    const checks = board.cards.map(card => checkSelector(board, selector, card, catalog, actor,
      source, activation?.declaredName, activation?.triggerSource, missingSourceFact, evaluator));
    const minimum = condition.kind === 'present' ? condition.minimum : 1;
    const confirmed = checks.filter(issue => !issue).length;
    if (confirmed >= minimum) {
      return condition.kind === 'present' ? { kind: 'satisfied' } : { kind: 'disproved' };
    }
    const possible = checks.filter(issue => issue?.status === '情報不足');
    if (confirmed + possible.length >= minimum && possible[0]) {
      return { kind: 'undecidable', cause: 'fact', finding: possible[0].diagnostic };
    }
    if (selector.relation !== 'effectSource' && selector.relation !== 'itsMaterial'
      && !(selector.relation === 'triggerSource' && activation)) {
      const zone = findHiddenZone(board, selector, actor);
      if (zone) return { kind: 'undecidable', cause: 'hidden', zone };
    }
    return condition.kind === 'absent' ? { kind: 'satisfied' } : { kind: 'disproved', selector };
  }
  const conditions = combine('all', definition.conditions.map(evaluate), recorded);
  if (conditions.kind === 'disproved') return conditions;
  if (checksSource) {
    if (missingSourceFact) {
      const issue = failUnknownFact(source.instanceId, missingSourceFact,
        ['lifecycle', 'link', 'source', 'location', missingSourceFact]);
      return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
    }
    return checkMonsterSourceFace(definition, source, conditions, evaluate);
  }
  return conditions;
}
