import type { Selector } from '../catalog/definitions';
import { findRuleNameGroup } from '../deck/copyRules';
import type { InstanceId } from '../identifiers';
import { unnamedCardsDiagnostic } from '../operations/operationMessages';
import { checkProcessCount, verdictFor, type ProcessContext } from './activationProcessFacts';
import type { Verdict } from './evaluateConditions';

/** 候補の名前をルール上の名前でまとめ、種類数の上下限を求める。 */
export function checkDistinctNames(context: ProcessContext, selector: Selector, minimum: number):
  Verdict {
  const { state } = context;
  const names = new Map<number, Set<number>>();
  const unnamed = new Set<InstanceId>();
  const count = checkProcessCount(context, selector, minimum, {
    observeCandidate(card) {
      const { identity } = card;
      if (identity.kind !== 'known') {
        unnamed.add(card.instanceId);
        return;
      }
      const group = findRuleNameGroup(state.rulesContext, identity.konamiId)?.nameId
        ?? identity.konamiId;
      const printed = names.get(group) ?? new Set();
      printed.add(identity.konamiId);
      names.set(group, printed);
    },
  });
  if (count.kind === 'disproved' || minimum < 2) return count;
  if (names.size + unnamed.size < minimum) return verdictFor(false);
  const groups = [...names.values()].map(ids =>
    checkProcessCount(context, { ...selector, konamiIds: [...ids] }, 1));
  const certain = groups.filter(group => group.kind === 'satisfied');
  if (certain.length >= minimum) return verdictFor(true);
  if (count.kind === 'undecidable') return count;
  const unconfirmed = groups.find(group => group.kind === 'undecidable');
  if (unconfirmed) return unconfirmed;
  return { kind: 'undecidable', cause: 'fact',
    finding: unnamedCardsDiagnostic(state, [...unnamed]) };
}
