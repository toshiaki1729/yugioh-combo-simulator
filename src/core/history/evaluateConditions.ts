import type { Catalog, Condition, EffectDefinition, Selector }
  from '../catalog/definitions';
import type { Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { Diagnostic } from '../judgment/judgment';
import { failUnknownFact, unnamedCardsDiagnostic } from '../operations/operationMessages';
import type { LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { readCardProperties } from '../state/cardProperties';
import { queryDeckPresence } from '../state/queryDeckPresence';
import { isEvaluatorAtLeast, usesResponseRules } from './history';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import { findPendingDisposal } from '../operations/negatedCardActivation';
import { responseMessages } from './responseMessages';
import { evaluateRespondedEffect } from './respondedEffect';
import { checkMonsterSourceFace } from './activationSourceFace';
import { evaluateEvent } from './eventConditions';

type PresenceCondition = Extract<Condition, { kind: 'present' | 'absent' }>;
/** 条件を確かめた結果と、確かめられなかった事実。 */
export type Verdict =
  | { kind: 'satisfied' }
  | { kind: 'disproved'; selector?: Selector; code?: 'activation-source-face-down' }
  | { kind: 'undecidable'; cause: 'unsupported'; reason?: string; sourceText?: string }
  | { kind: 'undecidable'; cause: 'hidden'; zone: Location['zone'] }
  | { kind: 'undecidable'; cause: 'fact'; finding: Diagnostic };

/** 同じ盤面の複数の条件を三値でまとめる。 */
export function combine(kind: 'all' | 'any', members: Verdict[], recorded?: GameState): Verdict {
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

function evaluateDistinctRaces(state: GameState, catalog: Catalog,
  condition: Extract<Condition, { kind: 'distinctRaces' }>, actor: Player,
  evaluator: string): Verdict {
  const known = new Set<string>();
  const unknown: LocatedCard['instanceId'][] = [];
  for (const card of state.cards) {
    const issue = checkSelector(state, condition.selector, card, catalog, actor,
      undefined, undefined, undefined, undefined, evaluator);
    if (issue && issue.status !== '情報不足') continue;
    const race = !issue && readCardProperties(card.identity, catalog).attributes?.race;
    if (race) known.add(race);
    else unknown.push(card.instanceId);
  }
  if (known.size >= condition.minimum) return { kind: 'satisfied' };
  if (known.size + unknown.length < condition.minimum) return { kind: 'disproved' };
  return { kind: 'undecidable', cause: 'fact', finding: unnamedCardsDiagnostic(state, unknown) };
}

/** 発動前の盤面で条件を照合する。許可元には応答リンクの情報を渡さない。 */
export function evaluateConditions(state: GameState, catalog: Catalog,
  definition: EffectDefinition, actor: Player, source: LocatedCard,
  evaluator: string, activation?: { triggerSource?: LocatedCard | null; declaredName?: number;
    recordedSourceFlips?: ReadonlySet<string> },
  conditionsOverride?: readonly Condition[],
): Verdict {
  const { location } = source;
  const isCurrent = isEvaluatorAtLeast(evaluator, '7');
  const recorded = isCurrent ? state : undefined;
  const checksSource = !conditionsOverride && activation && usesResponseRules(evaluator);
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
        return evaluateRespondedEffect(state, catalog, condition, evaluator, actor);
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
        const selector = { ...choice.selector, forTarget: true };
        return evaluatePresence({ kind: 'present', selector, minimum: choice.minimum }, state);
      }
    }
    if (condition.kind === 'outsideDamageStep' && usesResponseRules(evaluator)) {
      if (state.phase !== 'battle') return { kind: 'satisfied' };
      return { kind: 'undecidable', cause: 'fact', finding: { code: 'battle-step-unknown',
        path: ['phase'], reason: responseMessages['battle-step-unknown'] } };
    }
    if (isCurrent && (condition.kind === 'summoned' || condition.kind === 'moved'
      || condition.kind === 'addedFromDeckToHand')) {
      return evaluateEvent(state, condition, source, actor, catalog, evaluator);
    }
    if (isCurrent && condition.kind === 'turnPlayer') {
      return (actor === state.turnPlayer) === (condition.side === 'actor')
        ? { kind: 'satisfied' } : { kind: 'disproved' };
    }
    if (isCurrent && condition.kind === 'distinctRaces') {
      return evaluateDistinctRaces(state, catalog, condition, actor, evaluator);
    }
    if (isCurrent && condition.kind === 'unsupported') {
      return { kind: 'undecidable', cause: 'unsupported', sourceText: condition.sourceText };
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
  const conditions = combine('all', (conditionsOverride ?? definition.conditions).map(evaluate),
    recorded);
  if (conditions.kind === 'disproved') return conditions;
  if (checksSource) {
    if (missingSourceFact) {
      const issue = failUnknownFact(source.instanceId, missingSourceFact,
        ['lifecycle', 'link', 'source', 'location', missingSourceFact]);
      return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
    }
    return checkMonsterSourceFace(definition, source, conditions, evaluate, isCurrent,
      activation.recordedSourceFlips);
  }
  return conditions;
}
