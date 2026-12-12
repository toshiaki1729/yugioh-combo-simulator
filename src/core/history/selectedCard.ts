import { findChoiceTimeOperand } from './deckSelectionOrigins';
import { hasRecordedInstance } from './applyPremises';
import { failNode } from './historyMessages';
import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast, usesResponseRules,
  type ClauseOutcome, type ExecutableNode }
  from './history';
import type { Judgment } from '../judgment/judgment';
import type { InstanceId, Player } from '../identifiers';
import { bindMaterialSelector, checkSelector } from '../judgment/checkSelector';
import { getChoiceDeckPlayer, type RecordedChoice } from './chain';
import { getDeckSelectionIdentity } from '../state/confirmDeckSelection';
import { selectLocatedInstance } from '../operations/deckObservations';
import { describeUnnamedSelection, failOperation }
  from '../operations/operationMessages';
import { checkRecordedReferences } from '../state/recordedSelection';
import type { CardIdentity, LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getCertainDeckOrigin } from '../state/assumeDeckIdentity';
import { matchesLocation } from '../state/locations';

/** 今の盤面で選んだ個体を照合する。素材の側は重ね先のコントローラーで決まる。 */
export function checkSelectedCard(state: GameState, selector: Selector, id: InstanceId,
  catalog: Catalog, actor: Player, source?: LocatedCard, origin?: LocatedCard,
  declaredName?: number, triggerSource?: LocatedCard | null, useDeckKnowledge = false,
  evaluator = CURRENT_EVALUATOR_VERSION, _usesObservedIdentity = false) {
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const unresolved = checkRecordedReferences(state, [id]);
    if (unresolved) return unresolved;
  }
  function check(card: LocatedCard & { identity: CardIdentity }) {
    const issue = checkSelector(state, selector, card, catalog, actor, source,
      declaredName, triggerSource, undefined, evaluator);
    if (isEvaluatorAtLeast(evaluator, '7')) return describeUnnamedSelection(state, card, issue);
    return issue;
  }
  if (useDeckKnowledge && (origin?.location.zone === 'deck' || origin?.location.zone === 'hand')) {
    return check({ ...origin, identity: getDeckSelectionIdentity(state, id, actor, evaluator) });
  }
  let card = state.cards.find(entry => entry.instanceId === id);
  if (origin && (!card || !matchesLocation(card.location, origin.location)
    || card.identity.kind === 'unresolved')) {
    const draft = { ...state, players: { ...state.players } };
    const issue = selectLocatedInstance(draft, origin, [], evaluator);
    if (issue) return issue;
    card = draft.cards.find(entry => entry.instanceId === id);
  }
  if (!card) return failOperation('instance-not-in-origin', id);
  return check(card);
}

/** 各節の選択時点で、その個体が指定された条件に合うか調べる。 */
export function checkChoiceSelectors(state: GameState, definition: EffectClause,
  node: ExecutableNode, clauseIndex: number, catalog: Catalog, source?: LocatedCard,
  declaredName?: number, triggerSource?: LocatedCard | null,
  selection?: { index: number; choice: RecordedChoice }, remaining?: readonly RecordedChoice[]) {
  const clause = node.clauses[clauseIndex];
  const responseRules = usesResponseRules(node.versions.evaluator);
  const checkTargets = node.lifecycle.kind === 'activate' && responseRules;
  let judgment: Judgment | undefined;
  for (const [index, choice] of selection ? [[selection.index, selection.choice] as const]
    : (remaining ?? clause.choices).entries()) {
    if (!('cards' in choice)) continue;
    const expected = definition.choices.find(entry => entry.key === choice.choiceKey);
    if (!expected || !('minimum' in expected)) continue;
    const effective = expected.selector.forEffectNegation && !responseRules
      ? { ...expected.selector, forEffectNegation: false } : expected.selector;
    const selector = checkTargets && expected.kind === 'targets'
      ? { ...effective, forTarget: true }
      : bindMaterialSelector(effective, definition, expected.key);
    for (const [position, id] of choice.cards.entries()) {
      const player = getChoiceDeckPlayer(choice.fromDeck, position);
      const hand = choice.fromHand?.[position];
      if ((selection && !player && !hand) || (remaining && (player || hand))) continue;
      let origin: LocatedCard | undefined;
      if (responseRules && player) origin = { instanceId: id, location: { zone: 'deck', player } };
      else if (responseRules && hand) {
        origin = { instanceId: id, location: { zone: 'hand', player: hand } };
      } else if (responseRules && selector.zones.includes('deck')) {
        origin = findChoiceTimeOperand(clause.operations, id, state, node.actor,
          node.versions.evaluator);
      } else {
        const selected = clause.operations.find(op => 'card' in op && op.card.instanceId === id);
        origin = selected && 'card' in selected ? selected.card : undefined;
      }
      const assumed = node.premises.some(premise => premise.kind === 'assumeDeckIdentity'
        && premise.instanceId === id);
      if (!origin && responseRules && selector.zones.includes('deck')
        && (assumed || !state.cards.some(card => card.instanceId === id))) {
        origin = getCertainDeckOrigin(state, id);
      }
      const issue = checkSelectedCard(state, selector, id, catalog, node.actor, source,
        origin, declaredName, triggerSource, responseRules, node.versions.evaluator);
      if (!issue) continue;
      const path = ['clauses', clauseIndex, 'choices', index, 'cards', position];
      const diagnostic = { ...issue.diagnostic, path, nodeId: node.id,
        clauseKey: clause.clauseKey };
      if (checkTargets && !isEvaluatorAtLeast(node.versions.evaluator, '7')
        && !player && !hand && expected.kind === 'targets'
        && issue.status === '情報不足') {
        judgment ??= { status: issue.status, origin: 'recomputed', scope: 'condition',
          finding: diagnostic, evidenceIds: [definition.evidenceId] };
      } else return { failure: { ...issue, diagnostic } };
    }
  }
  return { judgment };
}

/** 記録にない個体を節から参照していないか確かめる。 */
export function checkChoiceInstances(state: GameState, clause: ClauseOutcome, node: ExecutableNode,
  index: number) {
  const { clauseKey } = clause;
  const path = ['clauses', index];
  for (const [choiceIndex, choice] of clause.choices.entries()) {
    if (!('cards' in choice)) continue;
    if (isEvaluatorAtLeast(node.versions.evaluator, '7')) {
      const choicePath = [...path, 'choices', choiceIndex];
      const unresolved = checkRecordedReferences(state, choice.cards, choicePath);
      if (unresolved) return { ...unresolved, diagnostic: { ...unresolved.diagnostic,
        nodeId: node.id, clauseKey } };
    }
    const missing = choice.cards.find(id => !hasRecordedInstance(state, id));
    if (missing) {
      return failNode('history-card-missing', node.id, [...path, 'choices', choiceIndex],
        missing, clauseKey);
    }
  }
}
