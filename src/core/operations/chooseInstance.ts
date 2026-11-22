import type { InstanceId, Player } from '../identifiers';
import type { GameState, IdentityLayout } from '../state/gameState';
import { readKnownOrder, getTopCandidates } from '../state/retainDeckOrder';
import { getRecordedCandidates, recordResultOwner } from '../state/resultOwners';
import { changeLayouts, getLayouts, type View } from '../state/identityLayouts';

interface Choice {
  ids: readonly InstanceId[];
  slots: readonly number[];
  player?: Player;
  top?: boolean;
  viewers: readonly Player[];
  resultId?: InstanceId;
  owner?: Player;
  visibleToOwner?: boolean;
}

function eligible(layout: IdentityLayout, choice: Choice) {
  if (!choice.top || !choice.player) return choice.slots;
  return getTopCandidates(layout.orders[choice.player]);
}

function selectCandidates(state: GameState, layout: IdentityLayout, choice: Choice, view: View) {
  const concealed = view !== 'actual' && !choice.viewers.includes(view);
  const ids = new Set(choice.ids);
  const originals = state.identitySources ?? state.cards;
  const sources = new Map(originals.map(card => [card.instanceId, card]));
  const aliases = new Set(layout.bindings.flat());
  return (index: number) => {
    const candidates = layout.domains[index];
    if (concealed) return candidates;
    const handle = state.cards[index].instanceId;
    const internal = ids.has(handle) && !sources.has(handle) && !aliases.has(handle);
    const bound = internal || layout.bindings[index].some(alias => ids.has(alias));
    return candidates.filter(id => (bound || ids.has(id))
      && (!choice.owner || sources.get(id)?.owner === choice.owner));
  };
}

function exchange(
  layout: IdentityLayout, chosen: number, target: number, player: Player | undefined,
  domains: (readonly InstanceId[])[], resultId?: InstanceId,
): IdentityLayout {
  const bindings = [...layout.bindings];
  [domains[chosen], domains[target]] = [domains[target], domains[chosen]];
  [bindings[chosen], bindings[target]] = [bindings[target], bindings[chosen]];
  if (resultId) bindings[target] = [...bindings[target], resultId];
  const orders = { ...layout.orders };
  if (player && chosen !== target) {
    const order = orders[player];
    function swap(index: number) {
      if (index === chosen) return target;
      return index === target ? chosen : index;
    }
    const bothUnordered = order.unordered.includes(chosen) && order.unordered.includes(target);
    orders[player] = { knownTop: order.knownTop.map(swap),
      unordered: bothUnordered ? order.unordered : order.unordered.map(swap).sort((a, b) => a - b),
      knownBottom: order.knownBottom.map(swap) };
  }
  return { domains, bindings, orders };
}

function getGroupKey(state: GameState, layout: IdentityLayout, choice: Choice,
  view: View, i: number) {
  if (layout.bindings[i].length) return String(i);
  const row = layout.domains[i];
  if (choice.player && layout.orders[choice.player].unordered.includes(i)) {
    return row.length === 1 ? 'singletons' : JSON.stringify(row);
  }
  if (choice.player) return String(i);
  const card = state.cards[i];
  const knowledge = view === 'actual' ? card.knownTo.join(',') : card.knownTo.includes(view);
  if (row.length === 1) {
    const originals = state.identitySources ?? state.cards;
    const source = originals.find(entry => entry.instanceId === row[0]);
    if (source?.identity.kind === 'known') {
      return JSON.stringify([knowledge, source.owner, source.identity.konamiId]);
    }
  }
  return JSON.stringify([knowledge, row]);
}

/** 順序・以前の結果との結び付きが異なる枠は別案として残す。 */
export function* chooseInLayout(
  state: GameState, layout: IdentityLayout, view: View, choice: Choice, target: number,
): Generator<IdentityLayout> {
  const select = selectCandidates(state, layout, choice, view);
  const groups = new Map<string, number[]>();
  for (const i of eligible(layout, choice)) {
    if (!select(i).length) continue;
    const key = getGroupKey(state, layout, choice, view, i);
    const group = groups.get(key) ?? [];
    group.push(i);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const chosen = group.includes(target) ? target : group[0];
    const domains = [...layout.domains];
    const pool = [...new Set(group.flatMap(i => domains[i]))];
    for (const i of group) domains[i] = pool;
    domains[chosen] = [...new Set(group.flatMap(i => select(i)))];
    yield exchange(layout, chosen, target, choice.player, domains, choice.resultId);
  }
}

function describeSelection(state: GameState, view: View, choice: Choice, target: number) {
  const sources = state.identitySources ?? state.cards;
  const visible = view === 'actual' || choice.viewers.includes(view);
  let observed: readonly InstanceId[] | undefined;
  if (visible) {
    observed = getRecordedCandidates(state, choice.ids, view === 'actual');
    if (choice.owner) {
      observed = sources.filter(card => card.owner === choice.owner
        && (!observed || observed.includes(card.instanceId))).map(card => card.instanceId);
    }
  }
  let slots = choice.slots;
  if (choice.top && choice.player) {
    const order = readKnownOrder(state, choice.player, view);
    const top = getTopCandidates(order);
    slots = slots.filter(i => top.includes(state.cards[i].instanceId));
  }
  return { slots, target, observed };
}

/** 全視点の盤面で同じ枠を移動し、どの個体を選べたかは視点ごとに保存する。 */
export function chooseInstance(state: GameState, choice: Choice, preferred?: number) {
  const owners = new Set<Player | null | undefined>();
  const sources = state.identitySources ?? state.cards;
  const feasible = getLayouts(state, 'actual').flatMap(layout => {
    const select = selectCandidates(state, layout, choice, 'actual');
    return eligible(layout, choice).filter(i => {
      const possible = select(i);
      if (choice.visibleToOwner) {
        for (const id of possible) owners.add(sources.find(card => card.instanceId === id)?.owner);
      }
      return possible.length > 0;
    });
  });
  if (!feasible.length) return;
  const target = preferred !== undefined && choice.slots.includes(preferred)
    ? preferred : feasible[0];
  if (choice.visibleToOwner && state.limitedViews?.includes('actual')) {
    const { observed, slots } = describeSelection(state, 'actual', choice, target);
    const possibleOwners = observed
      ? sources.filter(card => observed.includes(card.instanceId)).map(card => card.owner)
      : slots.map(i => state.cards[i].owner);
    for (const owner of possibleOwners) owners.add(owner);
  }
  const owner = owners.size === 1 ? [...owners][0] : undefined;
  const observed = owner ? { ...choice, viewers: [owner] } : choice;
  const ok = changeLayouts(state, (layout, view) =>
    chooseInLayout(state, layout, view, observed, target),
  view => describeSelection(state, view, observed, target));
  if (!ok) return;
  const selectedOwner = state.cards[target].owner;
  if (choice.resultId) recordResultOwner(state, choice.resultId, selectedOwner);
  if (choice.ids.length === 1) recordResultOwner(state, choice.ids[0], selectedOwner);
  return target;
}
