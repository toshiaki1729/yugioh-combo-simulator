import type { Diagnostic } from '../judgment/judgment';
import type { InstanceId } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import { findPossibleRetiredCopies } from '../state/copyAlternatives';
import type { GameState } from '../state/gameState';
import { isField, matchesLocatedOccurrence } from '../state/locations';
import { compareRecordedReferences, resolveRecordedReference } from '../state/recordedCards';
import { checkRetiredDeckResults, unnamedCardsDiagnostic } from './operationMessages';

type RestrictionSourceMatch = { kind: 'same' | 'different' }
  | { kind: 'undecidable'; finding: Diagnostic };

/** 場では登場、場以外では記録した個体を使い、未確定のドローは区別する。 */
export function matchRestrictionSource(state: GameState, card: LocatedCard, source: LocatedCard,
  evaluator: string, aliases?: ReadonlySet<InstanceId>, original?: InstanceId):
  RestrictionSourceMatch {
  if (isField(source.location)) {
    return { kind: matchesLocatedOccurrence(card, source, evaluator) ? 'same' : 'different' };
  }
  if (aliases?.has(source.instanceId)) return { kind: 'same' };
  if (!aliases) {
    if (card.instanceId === source.instanceId) return { kind: 'same' };
    const operand = resolveRecordedReference(state, card.instanceId);
    const anchor = resolveRecordedReference(state, source.instanceId);
    const originals = original ? [original] : operand.originals;
    if (originals?.length && anchor.originals?.length
      && !originals.some(id => anchor.originals!.includes(id))) return { kind: 'different' };
    if (original && anchor.kind === 'original') return { kind: 'same' };
    if (state.retiredDeckResults?.includes(card.instanceId)) {
      return { kind: 'undecidable',
        finding: unnamedCardsDiagnostic(state, [card.instanceId], ['card', 'instanceId']) };
    }
  }
  const match = aliases ? 'different'
    : compareRecordedReferences(state, card.instanceId, source.instanceId);
  const path = ['card', 'instanceId'];
  if (match === 'same') return { kind: 'same' };
  const retired = findPossibleRetiredCopies(state, card, [source.instanceId]);
  const issue = checkRetiredDeckResults(state, retired, path);
  if (issue) return { kind: 'undecidable', finding: issue.diagnostic };
  if (match === 'possible') {
    return { kind: 'undecidable', finding: unnamedCardsDiagnostic(state, [card.instanceId], path) };
  }
  return { kind: 'different' };
}
