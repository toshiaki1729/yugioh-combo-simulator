import type { Catalog, Condition, EffectDefinition } from '../catalog/definitions';
import type { Judgment } from '../judgment/judgment';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import { isActivationPlacement, isCardActivation } from './activationConditions';
import { evaluateConditions } from './evaluateConditions';
import type { ChainLink, LinkResolution } from './chain';
import { findResolvingLink } from './bindingReferences';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode } from './historyMessages';
import { getActivationSource, getRespondedLink } from './responseBinding';
import { checkSelectedCard } from './selectedCard';

function readOrigin(state: GameState, catalog: Catalog, link: ChainLink,
  definition: EffectDefinition, outcomes?: readonly ClauseOutcome[]) {
  const rows = definition.clauses.filter(row => row.phase === 'activation');
  const placements = rows.filter(isActivationPlacement);
  if (!placements.length) {
    const first = rows.find(row => row.capability !== 'supported'
      || !['choose', 'declareName', 'reveal', 'payLifePoints'].includes(row.action.kind));
    if (!definition.requiresSourceCleanup && first?.isMandatory && !first.whenOption
      && !first.requiresApplied && first.capability === 'supported' && first.action.kind === 'move'
      && first.action.cause === 'cost' && first.action.selector.relation === 'effectSource'
      && !checkSelectedCard(state, first.action.selector, link.source.instanceId, catalog,
        link.actor, link.source)) {
      return 'effect';
    }
    return 'unknown';
  }
  const hand = placements.filter(row => row.action.selector.zones.includes('hand'));
  if (hand.length && (!outcomes || outcomes.some(outcome =>
    outcome.status === 'applied' && hand.some(row => row.key === outcome.clauseKey)
    && outcome.operations.some(op => op.kind === 'move' && op.reason === 'place'
      && op.cause === 'rule' && op.card.location.zone === 'hand')))) return 'hand';
  // 先行する移動や未対応の発動処理があれば、元の手札からの配置を排除できない。
  const first = placements[0];
  if (placements.length === 1 && first.isMandatory && !first.whenOption && !first.requiresApplied
    && first.subjectChoice === undefined && first.action.selector.face === 'down'
    && first.action.selector.zones.length > 0
    && first.action.selector.zones.every(zone => zone === 'spellTrap' || zone === 'fieldSpell')
    && rows.every(row => row.capability === 'supported')
    && rows.slice(0, rows.indexOf(first)).every(row => row.capability === 'supported'
      && row.action.kind === 'choose')) return 'set';
  return 'unknown';
}

function hasPossiblePermission(state: GameState, catalog: Catalog, evaluator: string) {
  if (state.manualNodeIds.length || state.unverifiedResolution) return true;
  return state.cards.some(source => {
    const { identity, location } = source;
    const isOnField = isField(location);
    if (isOnField && location.face === 'down') return false;
    if (!isOnField && location.zone !== 'graveyard'
      && !(location.zone === 'banished' && location.face === 'up')) return false;
    const card = identity.kind === 'known'
      && catalog.cards.find(row => row.konamiId === identity.konamiId);
    if (!card || !card.effects.length) return isOnField;
    return card.effects.some(effect => {
      // 素材指定だけの定義は、罠を手札から発動する許可を与えない。
      if (effect.domain === 'procedure' && effect.fusionMaterials && !effect.clauses.length) {
        return false;
      }
      if (effect.timing.opportunity !== 'continuous' || (effect.clauses.length
        && effect.clauses.every(row => row.capability === 'supported'))) return false;
      if (isOnField) return true;
      const player = location.player ?? source.owner;
      const players = player ? [player] : ['self', 'opponent'] as const;
      return players.some(actor => evaluateConditions(state, catalog, effect, actor, source,
        evaluator).kind !== 'disproved');
    });
  });
}

// 外部の許可でセット済みの発動元を手札から使う場合にも、対象やタイミングの条件は残る。
function allowHandInsteadOfSet(condition: Condition): Condition {
  if (condition.kind === 'all' || condition.kind === 'any') {
    return { ...condition, conditions: condition.conditions.map(allowHandInsteadOfSet) };
  }
  if (condition.kind !== 'present' || condition.selector.relation !== 'effectSource'
    || condition.selector.face !== 'down' || !condition.selector.zones.some(zone =>
      zone === 'spellTrap' || zone === 'fieldSpell')) return condition;
  return { ...condition, selector: { ...condition.selector, zones: ['hand'], face: undefined } };
}

function assessHandMethod(state: GameState, catalog: Catalog, link: ChainLink,
  definition: EffectDefinition, evaluator: string, outcomes?: readonly ClauseOutcome[]) {
  const origin = readOrigin(state, catalog, link, definition, outcomes);
  // 手動の記述には、手札から発動する方法があるかだけを使い、個別の効果の条件は課さない。
  if (link.effect.kind && origin === 'hand') return origin;
  if (origin === 'effect' || !definition.conditions.length) return origin;
  const triggerSource = getActivationSource(state, getRespondedLink(state, link)) ?? null;
  const isDisproved = (conditions: readonly Condition[]) => evaluateConditions(state, catalog,
    { ...definition, conditions }, link.actor, link.source, evaluator,
    { triggerSource }).kind === 'disproved';
  if (!isDisproved(definition.conditions)) return origin;
  if ((!link.effect.kind || origin === 'unknown')
    && isDisproved(definition.conditions.map(allowHandInsteadOfSet))) return 'conditions-disproved';
  return origin === 'hand' ? 'hand-condition-disproved' : origin;
}

/** 解決処理の定義が空なら、適用した節に誤りがなくても手札発動の許可を除外できない。 */
export function hasUnverifiedResolution(state: GameState, node: ExecutableNode, catalog: Catalog,
  resolution?: LinkResolution, judgment?: Judgment) {
  if (resolution !== 'normal') return false;
  if (judgment?.status !== '合法') return true;
  const link = findResolvingLink(state, node)?.link;
  const definition = link && findEffectDefinition(catalog, link.effect);
  return !definition?.clauses.some(row => row.phase === 'resolution');
}

/** 試算の選択に依存せず、罠の手札発動方法と、未確認の許可が残るかを調べる。 */
export function checkTrapHandMethod(state: GameState, link: ChainLink, catalog: Catalog,
  evaluator: string, outcomes?: readonly ClauseOutcome[]) {
  const { effect, source } = link;
  if (source.location.zone !== 'hand' || source.location.player !== link.actor
    || effect.domain !== 'spellTrap'
    || (effect.kind && effect.activation === 'effect')) return;
  const identity = state.cards.find(row => row.instanceId === source.instanceId)?.identity;
  if (identity?.kind !== 'known' || identity.konamiId !== effect.konamiId) return;
  const card = catalog.cards.find(row => row.konamiId === identity.konamiId);
  if (!card) return;
  const kinds = card.attributes.kinds;
  if (kinds?.length && !kinds.includes('trap')) return;
  const pinned = findEffectDefinition(catalog, effect);
  if (!effect.kind && !pinned) return;
  const definitions = pinned ? [pinned] : card.effects.filter(row => row.domain === 'spellTrap');
  let unknown = kinds?.length !== 1 || (!!effect.kind && !definitions.some(isCardActivation));
  for (const definition of definitions) {
    const bound = pinned && outcomes?.filter(row => !row.effect
      || findEffectDefinition(catalog, row.effect) === pinned);
    const origin = assessHandMethod(state, catalog, link, definition, evaluator, bound);
    if (origin === 'effect' || origin === 'conditions-disproved') {
      if (pinned) return;
      continue;
    }
    if (origin === 'hand') return;
    if (origin === 'hand-condition-disproved' && pinned
      && !hasPossiblePermission(state, catalog, evaluator)) return;
    unknown ||= origin === 'unknown';
  }
  const uncertain = unknown || hasPossiblePermission(state, catalog, evaluator);
  if (uncertain && effect.kind) return;
  const code = uncertain ? 'trap-hand-method-unknown' : 'trap-hand-method-excluded';
  return failNode(code, link.committedAt, ['lifecycle', 'link', 'source'], source.instanceId,
    undefined, `「${card.name}」`);
}
