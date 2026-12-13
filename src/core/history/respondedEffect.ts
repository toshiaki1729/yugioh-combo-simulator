import type { Player as StatePlayer } from '../identifiers';
import type { Catalog, ChoiceDefinition, Condition, EffectClause, EffectDefinition, MoveReason,
  ResolutionActionPattern, Selector, SummonMethod } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { matchesSummonMethod } from '../operations/restrictions';
import { readCardProperties } from '../state/cardProperties';
import type { Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import type { ChainState } from './chain';
import { matchesResponseFieldSource } from './responseBinding';
import { isEvaluatorAtLeast } from './history';
import { responseMessages } from './responseMessages';

type PendingLink = ChainState['links'][number];
type Declarations = NonNullable<PendingLink['activationChoices']>;
type CardChoice = Extract<ChoiceDefinition, { maximum: number }>;
type ResponseCondition = Extract<Condition,
  { kind: 'respondedResolution' | 'respondedFieldEffect' | 'outsideCounterTrapResponse' }>;

function canSelectMonster(selectors: readonly Selector[], catalog: Catalog) {
  const traits = selectors.map(selector => readCardProperties(
    { kind: 'anonymous', attributes: selector.attributes ?? {} }, catalog).isMonster);
  if (traits.includes(false)) return false;
  const ids = selectors.find(selector => selector.konamiIds)?.konamiIds;
  if (!ids) return traits.includes(true) || undefined;
  const allowed = ids.filter(id => selectors.every(selector =>
    !selector.excludedKonamiIds?.includes(id) && (!selector.konamiIds
      || selector.konamiIds.includes(id))));
  const kinds = allowed.map(konamiId => readCardProperties({ kind: 'known', konamiId },
    catalog).isMonster);
  if (kinds.every(kind => kind === false)) return false;
  if (traits.includes(true) || kinds.every(kind => kind === true)) return true;
}

function matchesMoveReason(reason: MoveReason,
  pattern: Extract<ResolutionActionPattern, { kind: 'move' }>, method?: SummonMethod) {
  if (reason !== 'material') return reason === pattern.reason;
  if (method === 'ritual') return pattern.reason === 'release';
  const sendsToGraveyard = pattern.reason === 'send' && pattern.to === 'graveyard';
  if (method === 'fusion') return pattern.reason === 'material' || sendsToGraveyard;
  if (pattern.reason === 'material' && method === undefined) return true;
  if (sendsToGraveyard || pattern.reason === 'material' || pattern.reason === 'release') {
    return undefined;
  }
  return false;
}

function matchesChoiceZone(entry: EffectClause, choice: CardChoice, from: Location['zone'],
  prior: readonly EffectClause[], declarations: Declarations) {
  if (choice.maximum === 0) return false;
  const beforeUse = prior.slice(prior.indexOf(entry), -1);
  if (beforeUse.some(row => row.phase === 'resolution' && (row.capability === 'unsupported'
    || ['move', 'summon', 'attach', 'detach', 'draw', 'banishTop'].includes(row.action.kind)))) {
    return undefined;
  }
  if (!choice.selector.zones.includes(from)) return false;
  if (entry.phase !== 'activation') return true;
  const group = declarations.find(row => row.clauseKey === entry.key);
  const selected = group?.choices.find(value => value.choiceKey === choice.key);
  if (!selected || !('cards' in selected)) return undefined;
  if (!selected.cards.length) return false;
  if (choice.selector.zones.length === 1) return true;
  const zones = selected.cards.map(id =>
    group?.targetLocations?.find(card => card.instanceId === id)?.location.zone);
  if (zones.includes(from)) return true;
  if (!zones.includes(undefined)) return false;
}

function matchesAction(clause: Extract<EffectClause, { capability: 'supported' }>,
  pattern: ResolutionActionPattern, prior: readonly EffectClause[], catalog: Catalog,
  declarations: Declarations) {
  const { action } = clause;
  if (pattern.kind === 'draw') return action.kind === 'draw';
  if (action.kind !== 'summon' && action.kind !== 'move') return false;
  const bindings = prior.flatMap(entry => entry.choices.flatMap(choice =>
    'maximum' in choice ? [{ entry, choice }] : []));
  if (action.kind === 'summon' && pattern.kind === 'move') {
    const materials = action.materials;
    if (!materials || materials.to !== pattern.to) return false;
    const matchesReason = matchesMoveReason('material', pattern, action.method);
    if (matchesReason === false) return false;
    const origins = bindings.filter(({ choice }) => choice.key === materials.choiceKey);
    if (origins.length !== 1) return undefined;
    const [{ entry, choice }] = origins;
    return matchesChoiceZone(entry, choice, pattern.from, prior, declarations) && matchesReason;
  }
  if (!action.selector.zones.includes(pattern.from)) return false;
  const subjects = bindings.filter(({ entry, choice }) => clause.subjectChoice
    ? choice.key === clause.subjectChoice : entry === clause
      && !(action.kind === 'summon' && choice.key === action.materials?.choiceKey));
  let matchesKind: boolean | undefined;
  if (action.kind === 'move') {
    matchesKind = pattern.kind === 'move' && action.cause === 'effect' && action.to === pattern.to
      && matchesMoveReason(action.reason, pattern);
  } else {
    if (pattern.kind !== 'summon' || action.asMonster
      || !matchesSummonMethod([pattern.method], action.method, action.treatedAs)) return false;
    const selectors = [action.selector];
    if (subjects.length === 1) selectors.push(subjects[0].choice.selector);
    matchesKind = canSelectMonster(selectors, catalog);
  }
  if (matchesKind === false) return false;
  if (!subjects.length && clause.subjectChoice === undefined) return matchesKind;
  if (subjects.length !== 1) return undefined;
  const [{ entry, choice }] = subjects;
  if (entry !== clause && (entry.phase !== 'activation' || choice.kind !== 'targets')) {
    return matchesKind;
  }
  const matchesZone = matchesChoiceZone(entry, choice, pattern.from, prior, declarations);
  return matchesZone && matchesKind;
}

function canReachClause(entry: EffectClause, definition: EffectDefinition, pending: PendingLink,
  declarations: Declarations) {
  const needed = [entry];
  const visited = new Set<EffectClause>();
  const options = new Map<string, string>();
  let missing = false;
  while (needed.length) {
    const clause = needed.pop()!;
    if (visited.has(clause)) continue;
    visited.add(clause);
    if (clause.phase === 'activation') {
      if (!pending.appliedActivationClauses?.includes(clause.key)) return false;
      continue;
    }
    if (clause.requiresApplied !== undefined) {
      needed.push(definition.clauses.find(row => row.key === clause.requiresApplied)!);
    }
    if (!clause.whenOption) continue;
    const { choiceKey, optionKey } = clause.whenOption;
    // 同じ選択で互いに排他的な節を、先行条件と後続処理に同時には使えない。
    if (options.has(choiceKey) && options.get(choiceKey) !== optionKey) return false;
    options.set(choiceKey, optionKey);
    const origin = definition.clauses.find(row => row.phase !== 'procedure'
      && row.choices.some(choice => choice.kind === 'option' && choice.key === choiceKey))!;
    if (origin.phase === 'resolution') needed.push(origin);
    else {
      const group = declarations.find(row => row.clauseKey === origin.key);
      const selected = group?.choices.find(choice => choice.choiceKey === choiceKey);
      if (selected?.kind !== 'option') missing = true;
      else if (selected.optionKey !== optionKey) return false;
    }
  }
  if (!missing) return true;
}

function includesResolution(definition: EffectDefinition, pending: PendingLink, catalog: Catalog,
  patterns: readonly ResolutionActionPattern[]) {
  const declarations = pending.activationChoices?.filter(group => !group.effect
    || findEffectDefinition(catalog, group.effect) === definition) ?? [];
  let unknownClause: string | undefined;
  const prior: EffectClause[] = [];
  for (const clause of definition.clauses) {
    if (clause.phase !== 'procedure') prior.push(clause);
    if (clause.phase !== 'resolution') continue;
    const matches = clause.capability === 'supported'
      ? patterns.map(pattern => matchesAction(clause, pattern, prior, catalog, declarations))
      : [undefined];
    if (matches.every(match => match === false)) continue;
    const reachable = canReachClause(clause, definition, pending, declarations);
    if (reachable === false) continue;
    if (reachable && matches.includes(true)) return true;
    unknownClause ??= clause.key;
  }
  return unknownClause ?? false;
}

/** 直前のリンクの発動時の記録と、そのリンクが参照した版だけを使う。 */
export function evaluateRespondedEffect(state: GameState, catalog: Catalog,
  condition: ResponseCondition, evaluator: string, actor?: StatePlayer) {
  const window = state.window;
  const pending = window?.kind === 'link' && state.chain?.links.at(-1);
  if (!pending) {
    if (condition.kind === 'outsideCounterTrapResponse') return { kind: 'satisfied' } as const;
    return { kind: 'disproved' } as const;
  }
  const { link } = pending;
  const described = link.effect.kind && link.effect.domain === 'spellTrap' && link.effect;
  const cardActivation = !!pending.activationPlacement
    || (!!described && described.activation !== 'effect');
  let matches: boolean | string | undefined;
  if (condition.kind === 'outsideCounterTrapResponse') {
    if (!cardActivation) return { kind: 'satisfied' } as const;
    const card = catalog.cards.find(row => row.konamiId === link.effect.konamiId);
    const kinds = card?.attributes.kinds;
    if (card?.isCounterTrap === true) return { kind: 'disproved' } as const;
    if (card?.isCounterTrap === false || (kinds?.length && !kinds.includes('trap'))) {
      return { kind: 'satisfied' } as const;
    }
    return { kind: 'undecidable', cause: 'fact', finding: { code: 'trap-subtype-unknown',
      detail: link.id, path: ['chain', 'links', link.number - 1],
      reason: responseMessages['trap-subtype-unknown'] } } as const;
  }
  if (condition.kind === 'respondedFieldEffect') {
    const isCurrent = isEvaluatorAtLeast(evaluator, '7');
    const source = isCurrent && condition.includesCardActivation && pending.activationPlacement
      ? { ...link, source: { ...link.source, location: pending.activationPlacement } } : link;
    const matchesActor = !isCurrent || !condition.side
      || (link.actor === actor) === (condition.side === 'actor');
    matches = matchesActor && condition.domains.includes(link.effect.domain)
      && ((isCurrent && condition.includesCardActivation) || !cardActivation)
      && matchesResponseFieldSource(state, condition.source, source, evaluator,
        isCurrent && condition.sourceAtActivation);
  } else {
    const definition = findEffectDefinition(catalog, link.effect);
    if (definition) matches = includesResolution(definition, pending, catalog, condition.actions);
  }
  if (matches === true) return { kind: 'satisfied' } as const;
  if (matches === false) return { kind: 'disproved' } as const;
  return { kind: 'undecidable', cause: 'fact', finding: { code: 'responded-resolution-unknown',
    ...(typeof matches === 'string' && { clauseKey: matches }),
    detail: link.id, path: ['chain', 'links', link.number - 1],
    reason: responseMessages['responded-resolution-unknown'] } } as const;
}
