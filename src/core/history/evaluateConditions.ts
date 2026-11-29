import type { Catalog, Condition, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { Diagnostic } from '../judgment/judgment';
import { failUnknownFact } from '../operations/operationMessages';
import type { LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { queryDeckPresence } from '../state/queryDeckPresence';
import { usesResponseRules } from './history';
import { responseMessages } from './responseMessages';

type Verdict =
  | { kind: 'satisfied' }
  | { kind: 'disproved'; selector?: Selector }
  | { kind: 'undecidable'; cause: 'unsupported' }
  | { kind: 'undecidable'; cause: 'hidden'; zone: Location['zone'] }
  | { kind: 'undecidable'; cause: 'fact'; finding: Diagnostic };

function combine(kind: 'all' | 'any', members: Verdict[]): Verdict {
  if (kind === 'all') {
    const negative = members.find(member => member.kind === 'disproved');
    if (negative) return negative;
  } else if (members.some(member => member.kind === 'satisfied')) return { kind: 'satisfied' };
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
  condition: Extract<Condition, { kind: 'present' | 'absent' }>): Verdict {
  const { selector } = condition;
  if (selector.zones.length !== 1 || selector.side === 'either' || selector.konamiIds?.length !== 1
    || selector.relation || selector.face || selector.attributes || selector.excludedKonamiIds) {
    return { kind: 'undecidable', cause: 'unsupported' };
  }
  if (condition.kind === 'present' && condition.minimum !== 1) {
    return { kind: 'undecidable', cause: 'hidden', zone: 'deck' };
  }
  const other = actor === 'self' ? 'opponent' : 'self';
  const player = selector.side === 'actor' ? actor : other;
  const result = queryDeckPresence(state, selector.konamiIds[0], catalog, player, actor);
  if (result.presence === 'undetermined') {
    return { kind: 'undecidable', cause: 'fact', finding: result.diagnostic };
  }
  return condition.kind === result.presence
    ? { kind: 'satisfied' } : { kind: 'disproved', selector };
}

/** 発動前の盤面で条件を照合する。許可元には応答リンクの情報を渡さない。 */
export function evaluateConditions(state: GameState, catalog: Catalog,
  conditions: readonly Condition[], actor: Player, source: LocatedCard,
  evaluator: string, activation?: { triggerSource?: LocatedCard | null; declaredName?: number },
): Verdict {
  function evaluate(condition: Condition): Verdict {
    if (condition.kind === 'all' || condition.kind === 'any') {
      return combine(condition.kind, condition.conditions.map(evaluate));
    }
    if (condition.kind === 'outsideDamageStep' && usesResponseRules(evaluator)) {
      if (state.phase !== 'battle') return { kind: 'satisfied' };
      return { kind: 'undecidable', cause: 'fact', finding: { code: 'battle-step-unknown',
        path: ['phase'], reason: responseMessages['battle-step-unknown'] } };
    }
    if (condition.kind !== 'present' && condition.kind !== 'absent') {
      return { kind: 'undecidable', cause: 'unsupported' };
    }
    const { selector } = condition;
    if (usesResponseRules(evaluator) && selector.zones.includes('deck')) {
      return evaluateDeck(state, catalog, actor, condition);
    }
    if (activation && selector.relation === 'declaredName'
      && activation.declaredName === undefined) {
      const issue = failUnknownFact(source.instanceId, 'declaredName', ['declaredName']);
      return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
    }
    const checks = state.cards.map(card => checkSelector(state, selector, card, catalog, actor,
      source, activation?.declaredName, activation?.triggerSource));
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
      const zone = findHiddenZone(state, selector, actor);
      if (zone) return { kind: 'undecidable', cause: 'hidden', zone };
    }
    return condition.kind === 'absent' ? { kind: 'satisfied' } : { kind: 'disproved', selector };
  }
  return combine('all', conditions.map(evaluate));
}
