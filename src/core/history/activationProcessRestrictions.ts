import type { Selector } from '../catalog/definitions';
import { intersectSelectors } from '../judgment/intersectSelectors';
import { bindDeclaredName, checkSelector } from '../judgment/checkSelector';
import { checkRestrictions, checkRestrictionsForCopy, getActiveRestrictions,
  matchesMoveRestriction, matchesSummonMethod, recordRestrictionChecks }
  from '../operations/restrictions';
import { getActionSide, getHandRecipient } from '../operations/handAddition';
import { matchRestrictionSource } from '../operations/restrictionSource';
import { isField } from '../state/locations';
import type { InstanceId } from '../identifiers';
import type { GameState } from '../state/gameState';
import { resolveRecordedReference } from '../state/recordedCards';
import { refuseUnresolvedReference } from '../state/recordedSelection';
import type { CardProcess, ProcessContext, ResolvedProcess } from './activationProcessFacts';
import { getSubjectScope, preservesFieldRestriction } from './activationChoiceDependencies';
import { checkRestrictionCoverage } from './activationRestrictionCoverage';
import { combine, type Verdict } from './evaluateConditions';

const satisfied = { kind: 'satisfied' } as const;
const disproved = { kind: 'disproved' } as const;

/** 処理の種類と召喚方法に該当する制約を読む。 */
export function getProcessRestrictions({ state, link, evaluator }: ProcessContext,
  action: CardProcess['action']) {
  const recipient = getHandRecipient(link.actor, action);
  const rules = getActiveRestrictions(state, evaluator).filter(rule => {
    if (rule.definition.action !== 'move') {
      return rule.player === link.actor && rule.definition.action === action.kind;
    }
    return ['move', 'summon', 'attach', 'detach'].includes(action.kind)
      && matchesMoveRestriction(rule, link.actor, recipient);
  });
  return recordRestrictionChecks(state, rules);
}

/** 候補として照合中の属性と元個体を、そのまま制約の判定に渡す。 */
export function checkProcessPermissions(context: ProcessContext, action: CardProcess['action'],
  card: GameState['cards'][number], original: InstanceId) {
  const { state, catalog, evaluator } = context;
  const rules = getProcessRestrictions(context, action);
  const { method, treatedAs } = action.kind === 'summon' ? action : {};
  return checkRestrictionsForCopy(state, catalog, card, rules, method, treatedAs, undefined,
    evaluator, original);
}

function checkScopeAnchor(context: ProcessContext,
  source: GameState['restrictions'][number]['source'], id: InstanceId): Verdict {
  const { state, link, evaluator } = context;
  // リンクには発動時の所在が残るため、支払い後はその盤面にある枠を読む。
  const { kind, slots } = resolveRecordedReference(state, id);
  if (kind === 'unknown' || slots.length > 1) {
    const operand = id === link.source.instanceId ? link.source : { ...source, instanceId: id };
    const possible = matchRestrictionSource(state, operand, source, evaluator);
    if (possible.kind === 'different') return disproved;
    const { diagnostic } = refuseUnresolvedReference(state, id, ['card', 'instanceId']);
    return { kind: 'undecidable', cause: 'fact', finding: diagnostic };
  }
  const operand = state.cards[slots[0]];
  if (!operand) return disproved;
  const match = matchRestrictionSource(state, operand, source, evaluator);
  if (match.kind === 'undecidable') return { ...match, cause: 'fact' };
  return match.kind === 'same' ? satisfied : disproved;
}

function compareScopeRelation(context: ProcessContext, process: CardProcess,
  relation: Selector['relation'], source: GameState['restrictions'][number]['source'],
): Verdict {
  if (!relation) return satisfied;
  const { selection, bound } = process;
  const sameRelation = relation === selection?.selector.relation
    || relation === selection?.additionalRelation;
  if (sameRelation && (relation === 'effectSource'
    || (relation === 'itsMaterial' && isField(source.location)))) {
    return checkScopeAnchor(context, source, context.link.source.instanceId);
  }
  if (relation === 'effectSource' && bound?.length === 1) {
    return checkScopeAnchor(context, source, bound[0]);
  }
  return disproved;
}

function scopeOf(context: ProcessContext, process: CardProcess) {
  const { state, link, evaluator, declaredName } = context;
  const { selector, additionalRelation } = process.selection!;
  const readsSource = selector.relation === 'effectSource' || additionalRelation === 'effectSource';
  const id = readsSource ? link.source.instanceId : process.bound?.[0];
  const reference = id && resolveRecordedReference(state, id);
  const cards = reference && reference.slots.length === 1 ? state.cards[reference.slots[0]] : null;
  const { relation, forOwnFaceDownMaterial, ...scope } = selector;
  const named = relation === 'declaredName' && declaredName !== undefined
    ? bindDeclaredName(state, scope, declaredName, evaluator) : scope;
  if (!readsSource && process.bound?.length !== 1) return intersectSelectors(named)?.selector;
  const identity = cards?.identity;
  return intersectSelectors(named, identity?.kind === 'known'
    ? { ...named, konamiIds: [identity.konamiId] } : named)?.selector;
}

/** 実在する候補に依存せず、処理する範囲と禁止・例外を照合する。 */
export function checkProcessProhibition(context: ProcessContext, process: CardProcess): Verdict {
  if (!process.selection) return satisfied;
  const scope = scopeOf(context, process);
  if (!scope) return satisfied;
  const { action } = process;
  const active = getProcessRestrictions(context, action);
  const rules = active.flatMap(({ definition, source, player }) => {
    if (definition.action === 'summon' && action.kind === 'summon' && definition.methods
      && !matchesSummonMethod(definition.methods, action.method, action.treatedAs)) return [];
    const { relation, forOwnFaceDownMaterial, ...forbidden } = definition.forbidden;
    forbidden.side = getActionSide(forbidden.side, player, context.link.actor);
    const applies = compareScopeRelation(context, process, relation, source);
    if (applies.kind === 'disproved') return [];
    const exceptions = (definition.exceptAny ?? []).map(exception => {
      const { relation, forOwnFaceDownMaterial, ...selector } = exception;
      selector.side = getActionSide(selector.side, player, context.link.actor);
      return { selector, applies: compareScopeRelation(context, process, relation, source) };
    });
    return [{ forbidden, applies, exceptions }];
  });
  const ordinary = checkRestrictionCoverage(context, scope, rules);
  const { selector, additionalRelation } = process.selection;
  if (ordinary.kind === 'satisfied' || process.bound || selector.relation === 'effectSource'
    || additionalRelation === 'effectSource') {
    return ordinary;
  }
  // 発生元そのものは一枚だけなので、通常の範囲とは別に実際の所在・例外を照合する。
  const special: Verdict[] = [ordinary];
  for (const rule of active) {
    if (!rule.definition.exceptAny?.some(row => row.relation === 'effectSource')) continue;
    const ref = resolveRecordedReference(context.state, rule.source.instanceId);
    for (const index of ref.slots) {
      const card = context.state.cards[index];
      const match = checkSelector(context.state, scope, card, context.catalog, context.link.actor,
        context.link.source, context.declaredName, context.triggerSource, undefined,
        context.evaluator);
      if (match && match.status !== '情報不足') continue;
      const { state, catalog, link, evaluator } = context;
      const recipient = getHandRecipient(link.actor, action);
      const actions = [...new Set(active.map(rule => rule.definition.action))];
      const checks = actions.map(kind => checkRestrictions(state, catalog, link.actor, card, kind,
        evaluator, action.kind === 'summon' ? action.method : undefined,
        action.kind === 'summon' ? action.treatedAs : undefined,
        recipient && { zone: 'hand', player: recipient }));
      const blocked = checks.find(issue => issue && issue.status !== '情報不足')
        ?? checks.find(Boolean);
      if (blocked && blocked.status !== '情報不足') continue;
      const issue = match ?? blocked;
      special.push(issue ? { kind: 'undecidable', cause: 'fact', finding: issue.diagnostic }
        : satisfied);
    }
  }
  return combine('any', special);
}

/** 手順が省かれても続く制約だけで、必須の操作すべての候補が禁止されるか調べる。 */
export function hasPersistentProhibition(context: ProcessContext,
  steps: readonly ResolvedProcess[]) {
  if (!context.state.restrictions.length) return false;
  const rows = context.effect.clauses.filter(row => row.phase === 'resolution');
  return steps.some((step, index) => {
    if (step.kind !== 'cards' || !(step.bound?.length ?? step.minimum)) return false;
    const position = rows.findIndex(row => row.key === step.clauseKey);
    const earlier = new Set(steps.slice(0, index).map(prior => prior.clauseKey));
    const restrictions = context.state.restrictions.filter(({ definition, source }) => {
      if (definition.forbidden.relation || definition.exceptAny?.some(row => row.relation)) {
        return false;
      }
      if (!['whileFaceUp', 'whileOnField'].includes(definition.duration)) return true;
      return rows.every((row, i) => (i >= position && !earlier.has(row.key))
        || preservesFieldRestriction(context, row, source));
    });
    if (!restrictions.length) return false;
    const facts = { ...context, state: { ...context.state, restrictions } };
    return checkProcessProhibition(facts, { ...step, bound: undefined,
      selection: getSubjectScope(step) }).kind === 'disproved';
  });
}
