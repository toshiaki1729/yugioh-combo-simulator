import type { Catalog, Condition, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { Diagnostic } from '../judgment/judgment';
import { failUnknownFact } from '../operations/operationMessages';
import type { LocatedCard, Location } from '../state/cards';
import type { GameState } from '../state/gameState';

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

function findHiddenZone(state: GameState, selector: Selector, actor: Player) {
  const sides = (['self', 'opponent'] as const).filter(player => selector.side === 'either'
    || (player === actor) === (selector.side === 'actor'));
  return selector.zones.find(zone => sides.some(player => {
    const registration = state.players[player].registeredDeck;
    if (zone === 'extra' && selector.face === 'up') return false;
    if (zone === 'extra' || zone === 'side') return registration?.registration !== 'full';
    return !registration && (zone === 'deck' || zone === 'hand');
  }));
}

/** 発動前の盤面で条件を照合する。許可元には応答リンクの情報を渡さない。 */
export function evaluateConditions(state: GameState, catalog: Catalog,
  conditions: readonly Condition[], actor: Player, source: LocatedCard,
  activation?: { triggerSource?: LocatedCard | null; declaredName?: number }): Verdict {
  function evaluate(condition: Condition): Verdict {
    if (condition.kind === 'all' || condition.kind === 'any') {
      return combine(condition.kind, condition.conditions.map(evaluate));
    }
    if (condition.kind !== 'present' && condition.kind !== 'absent') {
      return { kind: 'undecidable', cause: 'unsupported' };
    }
    const { selector } = condition;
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
