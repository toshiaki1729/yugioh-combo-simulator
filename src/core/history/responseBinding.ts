import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import type { NodeId, Player } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { findFieldOccurrence, isField, sharesSlot } from '../state/locations';
import { findPendingDisposal } from '../operations/negatedCardActivation';
import type { ActivationChoices, ChainLink } from './chain';
import type { CardNameResolver } from './activationConditions';
import type { ClauseOutcome } from './history';
import { activationContractMessages, failNode } from './historyMessages';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from './history';
import { evaluateConditions, type Verdict } from './evaluateConditions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { checkSelector } from '../judgment/checkSelector';
import { getKnownCardName } from '../state/cardProperties';

interface TimingContext {
  catalog: Catalog;
  getName?: CardNameResolver;
  actor: Player;
  source: LocatedCard;
  evaluator?: string;
  triggerSource?: LocatedCard | null;
}

/** 発動元と、その手が応答するリンクの発動元を同じ盤面から読む。 */
export function createActivationTimingContext(state: GameState, catalog: Catalog, actor: Player,
  source: LocatedCard, evaluator = CURRENT_EVALUATOR_VERSION, link?: ChainLink,
  getName?: CardNameResolver): TimingContext {
  const { chain, window } = state;
  const top = chain?.links.at(-1)?.link;
  const atWindow = window?.kind === 'link' && top?.id === window.linkId
    && top.chainId === window.chainId ? top : undefined;
  const responded = link ? getRespondedLink(state, link) : atWindow;
  return { catalog, actor, source, evaluator, getName,
    triggerSource: getActivationSource(state, responded) ?? null };
}

function getConditionalTiming(state: GameState, definition: EffectDefinition,
  context?: TimingContext) {
  const { conditional } = definition.timing;
  if (!conditional || !context) return;
  const { catalog, actor, source, evaluator = CURRENT_EVALUATOR_VERSION } = context;
  if (!isEvaluatorAtLeast(evaluator, '7')) return;
  const fact = evaluateConditions(state, catalog, definition, actor, source, evaluator,
    context, [conditional.condition]);
  return { opportunity: conditional.opportunity, fact };
}

/** 発動の機会を照合し、誘発した効果が未記録の場合は未確認とする。 */
export function matchActivationTiming(state: GameState, definition?: EffectDefinition,
  context?: TimingContext) {
  if (!definition) return 'unavailable';
  const base = matchOpportunities(state, definition.timing.opportunity);
  if (base === 'verified') return base;
  // 順番を指定せず単独で発動する場合も、直前の出来事を発動条件で照合する。
  if (base === 'unconfirmed' && context
    && isEvaluatorAtLeast(context.evaluator ?? CURRENT_EVALUATOR_VERSION, '7')
    && definition.conditions.some(condition => condition.kind === 'summoned'
      || condition.kind === 'moved')) return 'verified';
  const conditional = getConditionalTiming(state, definition, context);
  if (!conditional || conditional.fact.kind === 'disproved') return base;
  const alternative = matchOpportunities(state, conditional.opportunity);
  if (alternative === 'unavailable') return base;
  return conditional.fact.kind === 'satisfied' ? alternative : 'conditionalUnconfirmed';
}

function matchOpportunities(state: GameState, timing: EffectDefinition['timing']['opportunity']) {
  const options = typeof timing === 'string' ? [timing] : timing ?? [];
  let unconfirmed = false;
  for (const option of options) {
    if (option === 'open' && !state.window && !state.chain) return 'verified';
    if (option === 'response' && state.window) return 'verified';
    if (option === 'linkResponse' && state.window?.kind === 'link') return 'verified';
    if (option === 'trigger') {
      if (state.pendingTriggers.length) return 'verified';
      unconfirmed = !!state.window && state.window.kind !== 'link';
    }
  }
  return unconfirmed ? 'unconfirmed' : 'unavailable';
}

/** 解決中は窓が閉じているため、発動時に保存した窓を使う。 */
export function getRespondedLink(state: GameState, link?: ChainLink) {
  if (!link || state.chain?.id !== link.chainId) return;
  const committed = state.chain.links.find(entry => entry.link.id === link.id);
  const window = committed ? committed.respondsTo : state.window;
  if (window?.kind !== 'link' || window.chainId !== link.chainId) return;
  return state.chain.links.find(entry => entry.link.id === window.linkId
    && entry.link.chainId === window.chainId && entry.link.number + 1 === link.number)?.link;
}

function findCurrentOccurrence(state: GameState, source: LocatedCard, evaluator: string) {
  if (!isField(source.location)) return;
  const current = findFieldOccurrence(state, { instanceId: source.instanceId,
    occurrenceId: source.location.occurrenceId }, evaluator)?.location;
  if (current && isField(current)) return current;
}

/** カードの発動では、場に置いたときの登場を選択・解決の基準にする。 */
export function getActivationSource(state: GameState, link?: ChainLink) {
  if (!link) return;
  const placed = state.chain?.links.find(entry => entry.link.id === link.id
    && entry.link.source.instanceId === link.source.instanceId)?.activationPlacement;
  return placed ? { instanceId: link.source.instanceId, location: placed } : link.source;
}

/** 直前の効果を発動した時点の所在と、応答の機会まで残った登場を照合する。 */
export function matchesResponseFieldSource(state: GameState,
  requirement: NonNullable<EffectDefinition['timing']['responseFieldSource']>, link: ChainLink,
  evaluator: string, useActivationLocation = false) {
  const source = link?.source;
  if (!source || (!useActivationLocation && !findCurrentOccurrence(state, source, evaluator))) {
    return false;
  }
  const origin = source.location;
  const alternatives = 'anyOf' in requirement ? requirement.anyOf : [requirement];
  return isField(origin) && alternatives.some(({ zones, face }) =>
    zones.includes(origin.zone) && (!face || face === origin.face));
}

/** 照会と入力で同じ発動元・応答先を使って、選択前の発動タイミングを確認する。 */
export function checkLinkTiming(state: GameState, link: ChainLink, definition: EffectDefinition,
  catalog: Catalog) {
  const evaluator = CURRENT_EVALUATOR_VERSION;
  const context = createActivationTimingContext(state, catalog, link.actor, link.source,
    evaluator, link);
  return checkActivationTiming(state, definition, getRespondedLink(state, link), link.committedAt,
    matchActivationTiming(state, definition, context), evaluator, context);
}

/** コストや置く枠を選ぶ前の盤面で、発動の機会と応答先の登場を照合する。 */
export function checkActivationTiming(state: GameState, definition: EffectDefinition,
  respondedLink: ChainLink | undefined, nodeId: NodeId,
  opportunity = matchActivationTiming(state, definition), evaluator = CURRENT_EVALUATOR_VERSION,
  context?: TimingContext) {
  if (!definition.timing.phases.includes(state.phase) || opportunity === 'unavailable') {
    return failNode('effect-timing-invalid', nodeId, ['lifecycle']);
  }
  const requiredSource = definition.timing.responseFieldSource;
  if (requiredSource && (!respondedLink
    || !matchesResponseFieldSource(state, requiredSource, respondedLink, evaluator))) {
    return failNode('response-source-invalid', nodeId, ['lifecycle', 'respondsTo']);
  }
  if (opportunity === 'conditionalUnconfirmed' && context) {
    const condition = getConditionalTiming(state, definition, context)?.fact;
    const path = ['lifecycle', 'link', 'effect', 'timing', 'conditional'];
    if (condition?.kind === 'undecidable' && condition.cause === 'fact') {
      return { ok: false, status: '情報不足', diagnostic: {
        ...condition.finding, path: [...path, ...condition.finding.path], nodeId } } as const;
    }
    const name = context.getName?.({ kind: 'known', konamiId: definition.konamiId })
      ?? getKnownCardName(context.catalog, definition.konamiId, String(definition.konamiId))!;
    return { ok: false, status: '自動判定未対応', diagnostic: {
      code: 'activation-timing-unsupported', path, nodeId,
      reason: activationContractMessages.timing(name) } } as const;
  }
}

/** 前提を、節の実行時と発動の試算で同じように確かめる。 */
export function readPresence(state: GameState, entry?: EffectClause, link?: ChainLink,
  respondedLink?: ChainLink, nodeId?: NodeId, evaluator = CURRENT_EVALUATOR_VERSION,
  catalog?: Catalog, declaredName?: number): Verdict {
  if (entry?.capability !== 'supported' || entry.action.kind !== 'checkPresence') {
    return { kind: 'satisfied' };
  }
  const action = entry.action;
  if (action.subject === 'condition') {
    const effect = link && catalog && findEffectDefinition(catalog, link.effect);
    if (!effect || !link || !catalog || !isEvaluatorAtLeast(evaluator, '7')) {
      return { kind: 'undecidable', cause: 'unsupported' };
    }
    return evaluateConditions(state, catalog, effect, link.actor, link.source, evaluator,
      { declaredName, triggerSource: getActivationSource(state, respondedLink) ?? null },
      [action.condition]);
  }
  let present = !!respondedLink;
  if (action.subject === 'triggerSource') {
    const source = getActivationSource(state, respondedLink);
    if (!source || !isField(source.location)) return { kind: 'disproved' };
    const pending = findPendingDisposal(state, source, evaluator);
    present = !!findCurrentOccurrence(state, source, evaluator) && (!pending
      || (pending.disposalNode === nodeId && pending.link.id === respondedLink?.id));
  } else if (action.subject === 'faceUpSourceInZone') {
    const source = getActivationSource(state, link);
    if (!source || !isField(source.location)) return { kind: 'disproved' };
    const origin = source.location;
    const current = findCurrentOccurrence(state, source, evaluator);
    const field = action.requiredField;
    const zones = field?.zones ?? [origin.zone];
    present = !!current && !findPendingDisposal(state, source, evaluator)
      && current.face === 'up' && zones.includes(current.zone)
      && (!field?.requiresSameController || current.controller === origin.controller)
      && (!field?.requiresSameSlot || sharesSlot(current, origin));
  }
  return { kind: present ? 'satisfied' : 'disproved' };
}

/** 前提の成否は、その節に入った時点の盤面で確かめる。無効のリンクは解決側で扱う。 */
export function matchesPresence(state: GameState, clause: ClauseOutcome, entry?: EffectClause,
  link?: ChainLink, respondedLink?: ChainLink, nodeId?: NodeId,
  evaluator = CURRENT_EVALUATOR_VERSION, catalog?: Catalog, declaredName?: number) {
  if (entry?.capability !== 'supported' || entry.action.kind !== 'checkPresence'
    || clause.status === 'skipped') return true;
  const subject = entry.action.subject;
  if (subject === 'triggerSource' || subject === 'faceUpSourceInZone') {
    const source = getActivationSource(state, subject === 'triggerSource' ? respondedLink : link);
    if (!source || !isField(source.location)) return false;
  }
  const fact = readPresence(state, entry, link, respondedLink, nodeId, evaluator, catalog,
    declaredName);
  if (fact.kind === 'undecidable') return false;
  return fact.kind === 'satisfied' ? clause.status === 'applied'
    : clause.status === 'failed' && clause.choices.length === 0;
}

/** 1 体を対象とする無効は、発動時の登場が解決時にも適用範囲にいるかで決まる。 */
export function canNegateTarget(state: GameState, entry: EffectClause,
  activation: readonly ActivationChoices[], actor: Player, catalog: Catalog,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  if (entry.phase !== 'resolution' || !entry.isMandatory || !entry.subjectChoice
    || entry.capability !== 'supported' || entry.action.kind !== 'negateInstance') return;
  for (const group of activation) {
    const choice = group.choices.find(row => row.choiceKey === entry.subjectChoice);
    if (choice?.kind !== 'targets' || choice.cards.length !== 1) continue;
    const [instanceId] = choice.cards;
    const original = group.targetLocations?.find(row => row.instanceId === instanceId);
    if (!original || !isField(original.location)) return;
    const card = findFieldOccurrence(state, { instanceId,
      occurrenceId: original.location.occurrenceId }, evaluator);
    if (!card || !isField(card.location) || card.location.face !== 'up') return false;
    const issue = checkSelector(state, entry.action.selector, card, catalog, actor,
      undefined, undefined, undefined, undefined, evaluator);
    if (!issue) return true;
    if (issue.status !== '情報不足') return false;
  }
}
