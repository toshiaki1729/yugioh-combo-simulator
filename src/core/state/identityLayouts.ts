import type { InstanceId, Player } from '../identifiers';
import type { DeckKnowledge } from '../operations/operations';
import type { GameState, IdentityLayout } from './gameState';
import { collectLayouts, projectCandidates, retainRuleLayouts, widenCandidates,
  type LayoutObservation }
  from './layoutBounds';
import { getCandidates, pruneCandidates } from './instanceAssignments';
import { retainDeckEnds } from './retainDeckOrder';
import { retainResultOwners } from './resultOwners';

/** 記録者が残した結果と、両プレイヤーが観測した結果。 */
export type View = 'actual' | Player;
type Order = IdentityLayout['orders'][Player];
const views = ['actual', 'self', 'opponent'] as const;

function initialLayout(state: GameState, view: View): IdentityLayout | undefined {
  const indices = new Map(state.cards.map((card, index) => [card.instanceId, index]));
  // 旧形式の盤面でも、手札とデッキの非公開の内訳を相手に見せない。
  const privateMain = state.cards.filter(card => card.owner === 'self'
    && !card.knownTo.includes('opponent') && (card.location.zone === 'deck'
      || card.location.zone === 'hand' || (card.location.zone === 'banished'
        && card.location.face === 'down')));
  const hidden = privateMain.map(card => card.instanceId);
  const domains = state.cards.map(card => view === 'opponent' && !card.possibleInstances
    && !state.identitySources && privateMain.includes(card) ? hidden : getCandidates(card, view));
  function readOrder(player: Player): Order | undefined {
    const owner = state.players[player];
    const known = owner.deckKnowledgeByViewer;
    const sources = view === 'actual' ? [owner.recordedDeckOrder, known.self, known.opponent]
      : [known[view]];
    const deck = state.cards.flatMap((card, i) => card.location.zone === 'deck'
      && card.location.player === player ? [i] : []);
    const positions = new Map<number, number>();
    const orders = sources.filter((order): order is DeckKnowledge => !!order);
    for (const order of orders) {
      const firstBottom = deck.length - order.knownBottom.length;
      const ends = [...order.knownTop.entries(),
        ...order.knownBottom.map((id, i) => [firstBottom + i, id] as const)];
      for (const [position, id] of ends) {
        const slot = indices.get(id);
        if (position < 0 || position >= deck.length || slot === undefined || !deck.includes(slot)
          || (positions.has(position) && positions.get(position) !== slot)) return;
        positions.set(position, slot);
        if (domains[slot].includes(id)) domains[slot] = [id];
      }
    }
    const pinned = new Set(positions.values());
    if (pinned.size !== positions.size) return;
    const top = Math.max(...orders.map(order => order.knownTop.length));
    const sorted = [...positions.entries()].sort(([left], [right]) => left - right);
    return { knownTop: sorted.slice(0, top).map(([, slot]) => slot),
      knownBottom: sorted.slice(top).map(([, slot]) => slot),
      unordered: deck.filter(slot => !pinned.has(slot)) };
  }
  const self = readOrder('self'), opponent = readOrder('opponent');
  if (!self || !opponent) return;
  const orders = { self, opponent };
  const originals = state.identitySources?.map(card => card.instanceId);
  const bindings = state.cards.map(card => originals && !originals.includes(card.instanceId)
    ? [card.instanceId] : []);
  return { domains, bindings, orders };
}

/** 既存の盤面では保存済みの各枠の候補から始める。 */
export function getLayouts(state: GameState, view: View): readonly IdentityLayout[] {
  if (state.layouts) return state.layouts[view];
  const layout = initialLayout(state, view);
  if (!layout) return [];
  const domains = pruneCandidates(layout.domains);
  return domains ? [{ ...layout, domains }] : [];
}

/** 縮約前の関係を追える場合は、判定に使う割り当てを返す。 */
export function getRuleLayouts(state: GameState, player: Player) {
  if (state.ruleLayouts?.[player]) return state.ruleLayouts[player];
  return state.limitedViews?.includes(player) ? [] : getLayouts(state, player);
}

/** 順序の違う割り当てを混ぜずに観測を適用する。集約した候補は表示だけに使う。 */
export function changeLayouts(
  state: GameState, change: (layout: IdentityLayout, view: View) => Iterable<IdentityLayout>,
  observation?: (view: View) => LayoutObservation | undefined,
) {
  const next: Record<View, IdentityLayout[]> = { actual: [], self: [], opponent: [] };
  const limited = new Set(state.limitedViews);
  const candidates: Record<View, IdentityLayout['domains']> = {
    actual: [], self: [], opponent: [],
  };
  const observations: Partial<Record<View, LayoutObservation | undefined>> = {};
  const exact = { ...state.ruleLayouts };
  for (const view of views) {
    const parents = getLayouts(state, view);
    const result = collectLayouts(state, view, parents, limited.has(view),
      layout => change(layout, view));
    if (view !== 'actual' && result.limited) {
      const known = getRuleLayouts(state, view);
      const retained = retainRuleLayouts(known, layout => change(layout, view));
      if (retained?.length) exact[view] = retained;
      else delete exact[view];
    }
    if (view === 'actual' || !result.limited) {
      if (!result.layouts.length) return false;
      next[view] = result.layouts;
    }
    if (result.limited) {
      if (view === 'actual' && !limited.has(view)) retainResultOwners(state, parents);
      const previous = limited.has(view) ? state.cards.map(card => getCandidates(card, view))
        : projectCandidates(parents);
      observations[view] = observation?.(view);
      const rows = widenCandidates(previous, observations[view]);
      if (!rows) return false;
      candidates[view] = rows;
      limited.add(view);
    } else {
      candidates[view] = projectCandidates(next[view]);
    }
  }
  if (limited.size) state.limitedViews = [...limited];
  if (exact.self || exact.opponent) state.ruleLayouts = exact;
  else delete state.ruleLayouts;
  projectCards(state, candidates);
  state.layouts = next;
  for (const player of ['self', 'opponent'] as const) {
    projectOrders(state, player, state.cards, observations);
  }
  return true;
}

/** 元個体が指定した枠に残ると分かったとき、そのプレイヤーが見た割り当てを絞る。 */
export function restrictOriginalToSlots(state: GameState, player: Player, id: InstanceId,
  slots: ReadonlySet<number>) {
  return changeLayouts(state, (layout, view) => view !== player && view !== 'actual' ? [layout]
    : [{ ...layout, domains: layout.domains.map((row, i) =>
      slots.has(i) ? row : row.filter(candidate => candidate !== id)) }],
  view => view === 'actual' || view === player ? { revealed: { id, slots: [...slots] } }
    : undefined);
}

/** 各枠の候補から、個体の持ち主とカード名を盤面に反映する。 */
export function projectCards(state: GameState,
  candidates: Record<View, IdentityLayout['domains']>) {
  const sources = state.identitySources ?? [];
  const saved = new Set(sources.map(card => card.instanceId));
  const originals = new Set(getLayouts(state, 'actual')[0].domains.flat());
  const additions = state.cards.flatMap(({ instanceId, owner, identity }) =>
    owner && !saved.has(instanceId) && originals.has(instanceId)
      ? [{ instanceId, owner, identity }] : []);
  state.identitySources = [...sources, ...additions];
  const byId = new Map(state.identitySources.map(card => [card.instanceId, card]));
  state.cards = state.cards.map((card, index) => {
    const actual = candidates.actual[index];
    const possibleInstances = { actual, self: candidates.self[index],
      opponent: candidates.opponent[index] };
    const owners = new Set(actual.map(id => byId.get(id)?.owner ?? card.owner));
    const owner = owners.size === 1 ? [...owners][0] : null;
    const first = byId.get(actual[0])?.identity;
    const sameName = first?.kind === 'known' && actual.every(id => {
      const identity = byId.get(id)?.identity;
      return identity?.kind === 'known' && identity.konamiId === first.konamiId;
    });
    const identity = first && (sameName || actual.length === 1) ? first
      : { kind: 'unresolved' as const, candidates: actual };
    const location = card.location.zone === 'banished' && card.location.player === null
      ? { ...card.location, player: owner } : card.location;
    return { ...card, possibleInstances, owner, identity, location };
  });
}

/** 盤面の枠を動かした後、その位置を各割り当てのデッキ順にも反映する。 */
export function updateLayoutDeck(state: GameState, player: Player, index: number, enters: boolean) {
  if (!state.layouts) return;
  const next = { ...state.layouts };
  const exact = { ...state.ruleLayouts };
  for (const view of views) {
    next[view] = next[view].map(update);
    if (view !== 'actual' && exact[view]) exact[view] = exact[view].map(update);
  }
  state.layouts = next;
  if (state.ruleLayouts) state.ruleLayouts = exact;

  function update(layout: IdentityLayout) {
    const order = layout.orders[player];
    const without = (ids: readonly number[]) => ids.filter(id => id !== index);
    const updated = enters ? { ...order, unordered: [...order.unordered, index] }
      : { knownTop: without(order.knownTop), knownBottom: without(order.knownBottom),
        unordered: without(order.unordered) };
    return { ...layout, orders: { ...layout.orders, [player]: updated } };
  }
}

/** すべての割り当てで一致する上端と下端だけを既知の順序として返す。 */
export function projectOrders(state: GameState, player: Player, previous = state.cards,
  changes: Partial<Record<View, LayoutObservation | undefined>> = {}) {
  if (!state.layouts) return;
  function orderFor(view: View): DeckKnowledge {
    const deck = state.cards.filter(card => card.location.zone === 'deck'
      && card.location.player === player).map(card => card.instanceId);
    const orders = getLayouts(state, view).map(layout => layout.orders[player]);
    function common(part: 'knownTop' | 'knownBottom') {
      const first = [...orders[0][part]];
      if (part === 'knownBottom') first.reverse();
      const length = first.findIndex((index, i) => orders.some(order =>
        order[part].at(part === 'knownTop' ? i : -1 - i) !== index));
      const prefix = length < 0 ? first : first.slice(0, length);
      if (part === 'knownBottom') prefix.reverse();
      return prefix.map(i => state.cards[i].instanceId);
    }
    const { knownTop, knownBottom } = state.limitedViews?.includes(view)
      ? retainDeckEnds(state, player, view, previous, changes[view])
      : { knownTop: common('knownTop'), knownBottom: common('knownBottom') };
    const pinned = new Set([...knownTop, ...knownBottom]);
    const unordered = deck.filter(id => !pinned.has(id));
    return { knownTop, knownBottom, unordered };
  }
  state.players[player] = { ...state.players[player], recordedDeckOrder: orderFor('actual'),
    deckKnowledgeByViewer: { self: orderFor('self'), opponent: orderFor('opponent') } };
}
