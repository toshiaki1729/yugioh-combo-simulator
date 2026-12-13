import type { Catalog, Condition } from '../catalog/definitions';
import type { Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import { matchesSummonMethod } from '../operations/restrictions';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, matchesLocatedOccurrence, matchesLocation } from '../state/locations';
import type { Verdict } from './evaluateConditions';

type EventCondition = Extract<Condition, { kind: 'summoned' | 'moved' | 'addedFromDeckToHand' }>;

/** 発動元自身の誘発はその登場に限る。手札に加えた事実は、その後の移動では消えない。 */
export function evaluateEvent(state: GameState, condition: EventCondition, source: LocatedCard,
  actor: Player, catalog: Catalog, evaluator: string): Verdict {
  const events = state.windowEvents ?? [];
  if (condition.kind === 'addedFromDeckToHand') {
    const added = events.some(({ from, to }) => from.zone === 'deck' && to.zone === 'hand'
      && (to.player === actor) === (condition.side === 'actor'));
    return { kind: state.window && added ? 'satisfied' : 'disproved' };
  }
  const selector = condition.kind === 'moved' ? condition.to : condition.selector;
  if (selector.relation !== 'effectSource') return { kind: 'undecidable', cause: 'unsupported' };
  const card = state.cards.find(row => row.instanceId === source.instanceId);
  const failed = { kind: 'disproved', selector } as const;
  if (!card || !state.window) return failed;
  const event = events.filter(row => row.instanceId === source.instanceId
    || matchesLocatedOccurrence(source, { instanceId: row.instanceId, location: row.to },
      evaluator)).at(-1);
  if (!event || !matchesLocation(event.to, source.location)) return failed;
  if (condition.kind === 'summoned') {
    if (event.kind !== 'summon' || !isField(event.to) || event.to.face !== 'up'
      || !matchesSummonMethod(condition.methods, event.method, event.treatedAs)) return failed;
  } else if (!condition.from.includes(event.from.zone)) return failed;
  const issue = checkSelector(state, selector, card, catalog, actor, source,
    undefined, undefined, undefined, evaluator);
  if (issue?.status === '情報不足') {
    return { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic };
  }
  return issue ? failed : { kind: 'satisfied' };
}
