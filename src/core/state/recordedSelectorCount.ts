import type { Catalog, Selector } from '../catalog/definitions';
import { findRuleNameGroup } from '../deck/copyRules';
import { isMainDeckOriginal } from '../deck/deckInstances';
import type { InstanceId, Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import { bindDeclaredName, checkSelector } from '../judgment/checkSelector';
import { unnamedCardsDiagnostic, type OperationFailure } from '../operations/operationMessages';
import { getDeckCopyBudget } from './assumeDeckIdentity';
import type { CardIdentity, LocatedCard } from './cards';
import { extraDeckTypes, matchCardAttributes, readCardProperties } from './cardProperties';
import type { GameState } from './gameState';
import { getRecordedOriginals, resolveRecordedReference } from './recordedCards';

interface CountContext {
  actor: Player;
  evaluator: string;
  source?: LocatedCard;
  triggerSource?: LocatedCard | null;
  declaredName?: number;
  missingSourceFact?: 'zone' | 'face';
  excluded?: readonly InstanceId[];
  includedOriginals?: ReadonlySet<InstanceId>;
  includedSlots?: ReadonlySet<number>;
  qualifies?: (card: GameState['cards'][number], original: InstanceId) =>
    OperationFailure | undefined;
  observeCandidate?: (card: GameState['cards'][number], original: InstanceId,
    isCertain: boolean) => void;
  observeMatch?: (slot: InstanceId, originals: readonly InstanceId[], isCertain: boolean) => void;
}

type Card = GameState['cards'][number];
type Contribution = 'certain' | 'possible' | 'none';

function indexExclusions(state: GameState, requested: readonly InstanceId[] | undefined,
  originals: ReadonlyMap<InstanceId, unknown>) {
  const excluded = new Set(requested);
  const uncertain = new Set<InstanceId>();
  const bySlot = new Map<number, readonly InstanceId[]>();
  const byOriginal = new Map<InstanceId, readonly InstanceId[]>();
  const whollyExcluded = new Set<number>();
  for (const id of excluded) {
    const reference = resolveRecordedReference(state, id);
    if (reference.slots.length === 1) whollyExcluded.add(reference.slots[0]);
    else if (reference.kind === 'unknown' && !reference.slots.length) {
      if (!reference.originals) uncertain.add(id);
      reference.originals?.forEach(key => byOriginal.set(key, [...byOriginal.get(key) ?? [], id]));
    } else if (!originals.has(id)) {
      reference.slots.forEach(index => bySlot.set(index, [...bySlot.get(index) ?? [], id]));
    }
  }
  return { excluded, whollyExcluded, uncertain, bySlot, byOriginal };
}

function readNamedOptions(state: GameState, selector: Selector, catalog: Catalog,
  evaluator: string) {
  const budget = new Map<number, number>();
  const registration = state.players.self.registeredDeck;
  const options = (selector.konamiIds ?? []).flatMap(id => {
    const exact = registration?.registration === 'full' || registration?.entries.main.some(entry =>
      'konamiId' in entry && entry.konamiId === id && entry.certainty === 'exact');
    const group = findRuleNameGroup(state.rulesContext, id)?.nameId ?? id;
    if (!budget.has(group)) budget.set(group, getDeckCopyBudget(state, id, catalog, evaluator));
    return [{ identity: { kind: 'known' as const, konamiId: id }, group, exact }];
  });
  return { budget, options };
}

function checkCountedCard(state: GameState, selector: Selector, card: Card, catalog: Catalog,
  context: CountContext, original: InstanceId) {
  const { actor, source, declaredName, triggerSource, missingSourceFact, evaluator, qualifies } =
    context;
  const issue = checkSelector(state, selector, card, catalog, actor, source,
    declaredName, triggerSource, missingSourceFact, evaluator);
  if (!qualifies || (issue && issue.status !== '情報不足')) return issue;
  const qualification = qualifies(card, original);
  if (qualification && qualification.status !== '情報不足') return qualification;
  return issue ?? qualification;
}

/** 記録した枠と候補だけを読み、一つの条件に一致する枚数の範囲を求める。 */
export function countRecordedMatches(state: GameState, catalog: Catalog, selector: Selector,
  minimum: number, context: CountContext) {
  if (minimum === 0) return { kind: 'enough' } as const;
  const { evaluator, declaredName, missingSourceFact, qualifies } = context;
  const bound = selector.relation === 'declaredName' && declaredName !== undefined
    ? bindDeclaredName(state, selector, declaredName, evaluator) : selector;
  const { budget, options } = readNamedOptions(state, bound, catalog, evaluator);
  const originals = new Map((state.identitySources ?? state.cards)
    .map(card => [card.instanceId, card]));
  const { excluded, whollyExcluded, uncertain, bySlot, byOriginal } =
    indexExclusions(state, context.excluded, originals);
  const unresolved = new Set<InstanceId>(), removable = new Set<InstanceId>();
  const knownPossible = new Set<InstanceId>(), nonCertain = new Set<InstanceId>();
  const unknownNames = new Set<number>(), unnamed = new Set<InstanceId>();
  const classifications = new Map<string, Contribution>();
  let missingFact: Diagnostic | undefined;
  let certain = 0, possible = 0, considered = 0;

  function check(card: Card, id: InstanceId, identity: CardIdentity): Contribution {
    const key = `${card.location.zone}:${id}`;
    const canMemoize = !qualifies && !context.observeCandidate && !bound.relation
      && !bound.forEffectNegation
      && !missingSourceFact && (card.location.zone === 'deck' || card.location.zone === 'hand');
    const remembered = canMemoize && classifications.get(key);
    if (remembered) return remembered;
    const fromMain = originals.get(id)?.identity.kind === 'anonymous' && isMainDeckOriginal(id);
    if (impossibleDeckTraits(card, fromMain, bound, identity, catalog)) return 'none';
    const candidate = { ...card, identity, owner: originals.get(id)?.owner ?? card.owner };
    const issue = checkCountedCard(state, bound, candidate, catalog, context, id);
    let result: Contribution = 'certain';
    if (issue) result = issue.status === '情報不足' ? 'possible' : 'none';
    if (issue?.status === '情報不足' && identity.kind === 'known') {
      missingFact ??= issue.diagnostic;
    }
    if (result === 'possible' && identity.kind === 'anonymous' && bound.konamiIds) {
      result = 'none';
      for (const option of options) {
        const original = originals.get(id);
        if (original?.owner === 'self' && (option.exact || !budget.get(option.group))) continue;
        if (matchCardAttributes(option.identity, identity.attributes, catalog) === false
          || impossibleDeckTraits(card, fromMain, bound, option.identity, catalog)) continue;
        const named = checkCountedCard(state, bound, { ...candidate, identity: option.identity },
          catalog, context, id);
        if (named && named.status !== '情報不足') continue;
        if (original?.owner === 'self') unknownNames.add(option.group);
        else knownPossible.add(id);
        result = 'possible';
        context.observeCandidate?.({ ...candidate, identity: option.identity }, id, false);
      }
    } else if (result !== 'none') {
      context.observeCandidate?.(candidate, id, result === 'certain');
    }
    if (canMemoize) classifications.set(key, result);
    return result;
  }

  for (const [index, card] of state.cards.entries()) {
    if (whollyExcluded.has(index) || !inSelectedZone(card, bound, context)
      || (context.includedSlots && !context.includedSlots.has(index))) continue;
    const ids = getRecordedOriginals(card);
    if (!ids.length) continue;
    const contributions = ids.map(id => {
      if (excluded.has(id) || (context.includedOriginals
        && !context.includedOriginals.has(id))) return 'none';
      const identity = card.identity.kind === 'unresolved'
        ? originals.get(id)?.identity ?? card.identity : card.identity;
      return check(card, id, identity);
    });
    const couldMatch = contributions.some(value => value !== 'none');
    const isCertain = contributions.every(value => value === 'certain');
    considered++;
    if (isCertain) certain++;
    else if (couldMatch) {
      if (card.identity.kind !== 'known' || ids.length > 1) unnamed.add(card.instanceId);
      possible++;
    }
    if (couldMatch) context.observeMatch?.(card.instanceId,
      ids.filter((_, index) => contributions[index] !== 'none'), isCertain);
    for (const [candidateIndex, value] of contributions.entries()) {
      const id = ids[candidateIndex];
      if (value !== 'certain') nonCertain.add(id);
      if (value === 'none') continue;
      collectExclusions(index, id);
      if (!bound.konamiIds || originals.get(id)?.identity.kind !== 'anonymous') {
        knownPossible.add(id);
      }
    }
  }
  // 同じ元個体を指し得る結果を除外しても、その個体は一枚分しか減らない。
  const removed = uncertain.size + Math.min(unresolved.size, removable.size);
  if (Math.max(certain, considered - nonCertain.size) - removed >= minimum) {
    return { kind: 'enough' } as const;
  }
  const extraNames = [...unknownNames].reduce((sum, group) => sum + (budget.get(group) ?? 0), 0);
  if (Math.min(certain + possible, knownPossible.size + extraNames) < minimum) {
    return { kind: 'short' } as const;
  }
  uncertain.forEach(id => unnamed.add(id));
  unresolved.forEach(id => unnamed.add(id));
  const diagnostic = unnamed.size || !missingFact
    ? unnamedCardsDiagnostic(state, [...unnamed]) : missingFact;
  return { kind: 'unknown', diagnostic } as const;

  function collectExclusions(index: number, id: InstanceId) {
    const refs = bySlot.get(index), retired = byOriginal.get(id);
    if (!refs && !retired) return;
    removable.add(id);
    for (const reference of [...refs ?? [], ...retired ?? []]) unresolved.add(reference);
  }
}

function inSelectedZone(card: Card, selector: Selector, context: CountContext) {
  if (card.countsOnly) return false;
  const { location } = card;
  if (context.missingSourceFact === 'zone' && card.instanceId === context.source?.instanceId) {
    return true;
  }
  if (!selector.zones.includes(location.zone)) return false;
  const side = 'controller' in location ? location.controller : undefined;
  const player = side ?? ('player' in location ? location.player : undefined);
  return !player || selector.side === 'either'
    || (selector.side === 'actor') === (player === context.actor);
}

function impossibleDeckTraits(card: Card, fromMain: boolean,
  selector: Selector, identity: CardIdentity,
  catalog: Catalog) {
  const isMain = card.location.zone === 'deck' || fromMain;
  if (!isMain && card.location.zone !== 'extra') return false;
  const { isMonster, hasType } = readCardProperties(identity, catalog);
  const required = selector.attributes;
  const requiresExtra = required?.rank !== undefined || !!required?.linkArrows?.length
    || required?.monsterTypes?.some(type => extraDeckTypes.some(extra => extra === type));
  return isMain ? !!requiresExtra || hasType(...extraDeckTypes) === true
    : isMonster === false || hasType(...extraDeckTypes, 'pendulum') === false
      || (!!required?.kinds?.length && !required.kinds.includes('monster'));
}
