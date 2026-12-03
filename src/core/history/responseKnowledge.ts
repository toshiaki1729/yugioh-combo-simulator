import type { Catalog, Condition, EffectDefinition, RestrictionDefinition, Selector }
  from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { matchesRecord } from '../decoding/recordEquality';
import type { GameState, IdentityLayout } from '../state/gameState';
import type { LocatedCard } from '../state/cards';
import { nameSelectedSlot } from '../operations/deckOrder';
import { getLayouts, projectCards, projectOrders } from '../state/identityLayouts';
import { getCandidates, pruneCandidates } from '../state/instanceAssignments';
import { projectCandidates } from '../state/layoutBounds';
import { collectReferencedInstances } from '../state/deckCopyExchange';
import { couldSelectSameCard } from '../state/confirmDeckSelection';
import { checkRestrictions, getActiveRestrictions } from '../operations/restrictions';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome } from './history';
import { failResponse } from './responseMessages';

function selectsHiddenCard(selector: Selector) {
  if (selector.relation === 'effectSource') return false;
  return selector.zones.some(zone => zone === 'hand' || zone === 'deck' || zone === 'side'
    || (selector.face !== 'up' && zone !== 'graveyard' && zone !== 'material'));
}

function checksHiddenCard(condition: Condition): boolean {
  if ('conditions' in condition) return condition.conditions.some(checksHiddenCard);
  return 'selector' in condition && selectsHiddenCard(condition.selector);
}

function usesHiddenSelection(effect: EffectDefinition) {
  if (effect.conditions.some(checksHiddenCard)) return true;
  return effect.clauses.some(row => {
    if (row.phase !== 'activation') return false;
    if (row.choices.some(choice => 'minimum' in choice && selectsHiddenCard(choice.selector))) {
      return true;
    }
    return row.capability === 'supported' && row.action.kind === 'move'
      && selectsHiddenCard(row.action.selector);
  });
}

/** コストの公開で初めて分かるカード名を、発動前の判断に使わない。 */
export function projectResponseKnowledge(state: GameState, actor: Player,
  effect?: EffectDefinition, checksSourceOriginals = false): GameState {
  if (!effect || (!checksSourceOriginals && !usesHiddenSelection(effect))) return state;
  const limited = state.limitedViews?.includes(actor);
  const layouts = state.layouts ?? { actual: getLayouts(state, 'actual'),
    self: getLayouts(state, 'self'), opponent: getLayouts(state, 'opponent') };
  const hasFullLayouts = !state.layouts || (!limited && !state.limitedViews?.includes('actual'));
  if (hasFullLayouts && matchesRecord(layouts.actual, layouts[actor])) return state;
  const actual = limited ? layouts.actual : layouts[actor];
  const board = { ...state, layouts: { ...layouts, actual },
    players: { ...state.players } };
  if (limited && !board.limitedViews?.includes('actual')) {
    board.limitedViews = [...board.limitedViews ?? [], 'actual'];
  }
  const self = state.layouts ? state.cards.map(card => getCandidates(card, 'self'))
    : projectCandidates(layouts.self);
  const opponent = state.layouts ? state.cards.map(card => getCandidates(card, 'opponent'))
    : projectCandidates(layouts.opponent);
  projectCards(board, { self, opponent, actual: actor === 'self' ? self : opponent });
  for (const player of ['self', 'opponent'] as const) {
    const current = board.players[player];
    board.players[player] = { ...current, recordedDeckOrder: current.deckKnowledgeByViewer[actor] };
  }
  return board;
}

function* locateOriginals(layout: IdentityLayout, id: InstanceId, direct: number,
  isOriginal: boolean) {
  if (isOriginal) {
    for (const [slot, ids] of layout.domains.entries()) {
      if (ids.includes(id)) yield { slot, original: id };
    }
  } else {
    const bound = layout.bindings.findIndex(ids => ids.includes(id));
    const slot = bound < 0 ? direct : bound;
    for (const original of layout.domains[slot] ?? []) yield { slot, original };
  }
}

function* listHandOriginalBoards(state: GameState, actor: Player, card: LocatedCard,
  isOriginal: boolean) {
  const direct = state.cards.findIndex(row => row.instanceId === card.instanceId);
  if (state.limitedViews?.includes(actor)) return;
  for (const layout of getLayouts(state, actor)) {
    const assignments = locateOriginals(layout, card.instanceId, direct, isOriginal);
    for (const { slot, original } of assignments) {
      const domains = pruneCandidates(layout.domains.map((ids, i) =>
        i === slot ? [original] : ids));
      if (!domains) continue;
      const layouts = [{ ...layout, domains }];
      const board = { ...state, players: { ...state.players }, limitedViews: undefined,
        layouts: { actual: layouts, self: layouts, opponent: layouts } };
      projectCards(board, { actual: domains, self: domains, opponent: domains });
      if (slot !== direct) nameSelectedSlot(board, slot, card.instanceId, [slot, direct]);
      const aliases = new Set([...layout.bindings[slot], original]);
      board.restrictions = board.restrictions.map(rule => aliases.has(rule.source.instanceId)
        ? { ...rule, source: { ...rule.source, instanceId: card.instanceId } } : rule);
      projectOrders(board, 'self');
      projectOrders(board, 'opponent');
      yield board;
    }
  }
}

/** 手札の結果が指し得る元個体を固定し、同じ結果 ID で発動を試せる盤面を作る。 */
export function listResponseSourceBoards(state: GameState, actor: Player, source: LocatedCard) {
  if (source.location.zone !== 'hand' || !state.identitySources) return;
  const originals = new Set(state.identitySources.map(card => card.instanceId));
  const isOriginal = originals.has(source.instanceId);
  if (isOriginal && ![...collectReferencedInstances(state, true)].some(id =>
    !originals.has(id) && couldSelectSameCard(state, source.instanceId, id, actor))) return;
  if (!state.cards.some(card => card.instanceId === source.instanceId)) return;
  return [...listHandOriginalBoards(state, actor, source, isOriginal)];
}

function restrictsHandInstance(definition: RestrictionDefinition) {
  return [definition.forbidden, ...(definition.exceptAny ?? [])].some(
    selector => selector.relation === 'effectSource' && selector.zones.includes('hand'));
}

/** 手札を捨てる時点で、その札が制約の発生元と同じ個体になり得る場合を照合する。 */
export function checkPaymentRestrictions(state: GameState, actor: Player, payment: LocatedCard,
  catalog: Catalog) {
  if (!state.identitySources || !state.restrictions.length) return;
  const rules = getActiveRestrictions(state).filter(({ player, definition, source }) =>
    player === actor && definition.action === 'move' && source.instanceId !== payment.instanceId
    && restrictsHandInstance(definition)
    && couldSelectSameCard(state, payment.instanceId, source.instanceId, actor));
  if (!rules.length) return;
  const isOriginal = state.identitySources.some(row => row.instanceId === payment.instanceId);
  let allowed = false;
  let refused;
  for (const board of listHandOriginalBoards({ ...state, restrictions: rules }, actor, payment,
    isOriginal)) {
    const issue = checkRestrictions(board, catalog, actor, payment, 'move',
      CURRENT_EVALUATOR_VERSION);
    if (issue && issue.diagnostic.code !== 'restriction-violated') return issue;
    if (issue) refused = issue;
    else allowed = true;
    if (allowed && refused) break;
  }
  if (!allowed && refused) return refused;
  if (!allowed || refused) return failResponse('activation-cost-unverified', payment.instanceId);
}

/** 配置の履歴を縮約した後も、発動元と捨てる札を元の個体として特定できるかを調べる。 */
export function hasKnownCompactedBindings(state: GameState, actor: Player, source: LocatedCard,
  effect: EffectDefinition, clauses: readonly ClauseOutcome[]) {
  if (!state.limitedViews?.includes(actor)) return false;
  const payments = clauses.flatMap(row => row.operations.flatMap(op =>
    op.kind === 'move' && op.reason === 'discard' && op.cause === 'cost' ? [op.card] : []));
  const couldAliasSource = (id: InstanceId) => id !== source.instanceId
    && couldSelectSameCard(state, source.instanceId, id, actor);
  if (state.usages.some(({ subject, consumed, reservations }) => subject.scope === 'instance'
    && subject.player === actor && (consumed > 0 || reservations.length > 0)
    && effect.usage.some(policy => policy.scope === 'instance' && policy.key === subject.policyKey)
    && couldAliasSource(subject.instanceId))) return false;
  if (getActiveRestrictions(state).some(rule => rule.player === actor
    && rule.definition.action === 'activate' && restrictsHandInstance(rule.definition)
    && couldAliasSource(rule.source.instanceId))) return false;
  return [source, ...payments].every(({ instanceId, location }) => {
    if (!state.identitySources?.some(original => original.instanceId === instanceId)) return false;
    const card = state.cards.find(row => row.instanceId === instanceId);
    if (!card || card.location.zone !== 'hand' || location.zone !== 'hand'
      || card.location.player !== location.player) return false;
    const seen = getCandidates(card, actor);
    return seen.length === 1 && seen[0] === instanceId;
  });
}

/** 支払い前の知識を保ち、選んだ手札の名前ごとに成り立つ盤面を試算する。 */
export function* listPaymentIdentityBoards(state: GameState, player: Player, payment: InstanceId) {
  const layouts = getLayouts(state, player);
  const known = projectCandidates(layouts);
  const sources = new Map(state.identitySources?.map(card => [card.instanceId, card.identity]));
  const direct = state.cards.findIndex(card => card.instanceId === payment);
  for (const layout of layouts) {
    const bound = layout.bindings.findIndex(ids => ids.includes(payment));
    const slot = bound >= 0 ? bound : direct;
    const groups = new Map<number | InstanceId, InstanceId[]>();
    for (const id of layout.domains[slot] ?? []) {
      const identity = sources.get(id);
      const key = identity?.kind === 'known' ? identity.konamiId : id;
      const group = groups.get(key);
      if (group) group.push(id);
      else groups.set(key, [id]);
    }
    for (const group of groups.size > 1 ? groups.values() : [undefined]) {
      const domains = group ? pruneCandidates(layout.domains.map((ids, i) =>
        i === slot ? group : ids)) : layout.domains;
      if (!domains) continue;
      const board = { ...state, players: { ...state.players },
        layouts: { actual: [{ ...layout, domains }], self: layouts, opponent: layouts } };
      projectCards(board, { actual: domains, self: known, opponent: known });
      projectOrders(board, 'self');
      projectOrders(board, 'opponent');
      yield board;
    }
  }
}
