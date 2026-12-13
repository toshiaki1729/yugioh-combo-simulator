import type { Catalog, EffectClause, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import { checkReservedInstance } from '../operations/moveRules';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { CURRENT_EVALUATOR_VERSION } from './history';
import { failResponse, responseMessages } from './responseMessages';
import { listSelectionCards } from '../state/hiddenSelectionCandidates';
import { confirmHiddenSelection, getHiddenOrigin }
  from '../state/confirmDeckSelection';
import { listCopyAlternatives } from '../state/copyAlternatives';
import { checkSelectedCard } from './selectedCard';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import { getActivationSource, getRespondedLink } from './responseBinding';
import { unnamedCardsDiagnostic, type OperationFailure } from '../operations/operationMessages';

type Card = GameState['cards'][number];

/** 選ぶ側の知識で、この手札が予約した個体である可能性を調べる。 */
export function couldBeReservedHandCard(state: GameState, card: LocatedCard, actor: Player) {
  const reserved = new Set(state.reserved);
  return card.location.zone === 'hand' && reserved.size > 0
    && listCopyAlternatives(state, actor, card, reserved)
      .some(({ aliases }) => state.reserved.some(id => aliases.has(id)));
}

/** 手札の発動元を使えると確かめられないときは、その個体と名前を診断に残す。 */
export function checkResponseSourceReservation(state: GameState, actor: Player,
  source: LocatedCard | undefined, cardName: string): OperationFailure | undefined {
  if (!source || !couldBeReservedHandCard(state, source, actor)) return;
  const code = 'response-source-reservation-unverified';
  return { ok: false, status: '情報不足', diagnostic: { code, path: ['source'],
    detail: source.instanceId, reason: responseMessages[code](cardName) } };
}

/** 選択条件を満たす個体と、記録の不足で判断できない候補を分ける。 */
export function listSelectableCards(state: GameState, selector: Selector, catalog: Catalog,
  link: ChainLink, requiresSource: boolean, discard?: Selector, declaredName?: number,
  trigger = getActivationSource(state, getRespondedLink(state, link)) ?? null,
  evaluator = CURRENT_EVALUATOR_VERSION) {
  const selected: Card[] = [];
  const possible: { card: Card; issue: OperationFailure }[] = [];
  const zones = discard ? ['hand'] as const : selector.zones;
  for (const card of listSelectionCards(state, catalog, link.actor, zones)) {
    if (requiresSource && card.instanceId !== link.source.instanceId) continue;
    const { location } = card;
    if (!selector.zones.includes(location.zone) || (discard && location.zone !== 'hand')) continue;
    if (discard && (checkReservedInstance(state, card.instanceId, ['card'], 'reserved-hand-cost')
      || couldBeReservedHandCard(state, card, link.actor))) {
      continue;
    }
    const origin = getHiddenOrigin(location);
    let issue = checkSelectedCard(state, selector, card.instanceId, catalog, link.actor,
      link.source, origin ? card : undefined, declaredName, trigger, !!origin,
      evaluator);
    if (!issue && discard && discard !== selector) {
      issue = checkSelectedCard(state, discard, card.instanceId, catalog, link.actor,
        link.source, card, undefined, trigger, true, evaluator);
    }
    if (!issue && origin) {
      const proven = confirmHiddenSelection(state, [origin], [card.instanceId], catalog,
        link.actor, evaluator);
      if (!proven.ok) issue = proven;
    }
    if (!issue) selected.push(card);
    else if (issue.status === '情報不足') possible.push({ card, issue });
  }
  return { selected, possible };
}

/** 同じ節の選択と手札コストを一緒に満たす、所在が確かな支払い候補を返す。 */
export function listHandDiscardPayments(state: GameState, entry: EffectClause, catalog: Catalog,
  link: ChainLink) {
  if (entry.capability !== 'supported') return;
  const { action } = entry;
  if (action.kind !== 'move' || action.reason !== 'discard' || action.cause !== 'cost'
    || !action.selector.zones.includes('hand')) return;
  if (action.selector.relation && action.selector.relation !== 'effectSource') return;
  const choices = entry.choices.filter(choice => 'minimum' in choice);
  const [choice] = choices;
  if (choices.length > 1 || (choice && (choice.minimum !== 1 || choice.maximum !== 1))
    || (entry.subjectChoice !== undefined && entry.subjectChoice !== choice?.key)) return;
  const candidates = listSelectableCards(state, choice?.selector ?? action.selector,
    catalog, link, false, action.selector);
  if (candidates.selected.length) return { ok: true, cards: candidates.selected } as const;
  if (choice) {
    const targets = selectResponseCards(state, choice.selector, choice.minimum, catalog, link);
    if (!targets.ok) return targets;
  }
  if (candidates.possible.length) {
    const ids = candidates.possible.map(({ card }) => card.instanceId);
    const diagnostic = unnamedCardsDiagnostic(state, ids);
    return { ok: false, status: '情報不足', diagnostic } as const;
  }
  return failResponse('activation-cost-unverified', choice?.key ?? entry.key);
}

/** 選ぶ側が所在を確かめられる個体から、指定枚数を同時に選ぶ。 */
export function selectResponseCards(state: GameState, selector: Selector, minimum: number,
  catalog: Catalog, link: ChainLink, requiresSource = false) {
  const first = chooseResponseCards(state, selector, minimum, minimum, catalog, link,
    requiresSource).next();
  return first.done ? first.value : { ok: true as const, cards: first.value };
}

/** 同じ選択を別の配置でも試せるよう、成立する候補の組を順に返す。 */
export function* chooseResponseCards(state: GameState, selector: Selector, minimum: number,
  maximum: number, catalog: Catalog, link: ChainLink, requiresSource = false,
  declaredName?: number): Generator<Card[], OperationFailure> {
  const { selected, possible } = listSelectableCards(state, selector, catalog, link,
    requiresSource, undefined, declaredName);
  const count = requiresSource && selected.length ? Math.max(1, minimum) : minimum;
  if (selected.length >= count) {
    for (let size = count; size <= Math.min(selected.length, Math.max(count, maximum)); size++) {
      yield* distinctTargets(0, [], size);
    }
    return failResponse('activation-target-unknown');
  }
  const bound = countRecordedMatches(state, catalog, selector, count, {
    actor: link.actor, source: link.source, evaluator: CURRENT_EVALUATOR_VERSION, declaredName,
    triggerSource: getActivationSource(state, getRespondedLink(state, link)) ?? null,
  });
  if (bound.kind === 'short') return failResponse('activation-target-missing');
  if (bound.kind === 'unknown' || possible.length) return { ok: false, status: '情報不足',
    diagnostic: bound.kind === 'unknown' ? bound.diagnostic
      : unnamedCardsDiagnostic(state, possible.map(({ card }) => card.instanceId)) };
  return failResponse('activation-target-unknown');

  function* distinctTargets(start: number, chosen: Card[], size: number): Generator<Card[]> {
    if (chosen.length === size) {
      yield chosen;
      return;
    }
    for (let i = start; i <= selected.length - (size - chosen.length); i++) {
      const next = [...chosen, selected[i]];
      if (chosen.length && next.some(card => ['hand', 'deck'].includes(card.location.zone))) {
        const origins = next.map(card => getHiddenOrigin(card.location));
        if (!confirmHiddenSelection(state, origins, next.map(card => card.instanceId),
          catalog, link.actor).ok) continue;
      }
      yield* distinctTargets(i + 1, next, size);
    }
  }
}
