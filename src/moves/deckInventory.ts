import { getCandidates, type CardIdentity, type GameState, type InstanceId, type Player }
  from '../core';

type Domains = readonly (readonly InstanceId[])[];
type Category = 'named' | 'kindOnly' | 'other';

function getCategory(identity: CardIdentity): Category | undefined {
  if (identity.kind === 'known') return 'named';
  if (identity.kind === 'anonymous') {
    return identity.attributes.kinds?.length ? 'kindOnly' : 'other';
  }
}

// 既に割り当てた個体を別の枠へ移すことも含め、デッキ内の対象枚数の増分を最小にする。
function findAssignment(start: number, domains: Domains, occupied: ReadonlyMap<InstanceId, number>,
  cost: (slot: number, id: InstanceId) => number) {
  const distance = Array<number>(domains.length).fill(Infinity);
  const previous: (number | undefined)[] = [];
  const queue = new Set([start]);
  distance[start] = 0;
  let best = Infinity;
  let free!: InstanceId;
  let last = start;
  while (queue.size) {
    const [slot] = queue;
    queue.delete(slot);
    for (const id of domains[slot]) {
      const next = occupied.get(id);
      const added = distance[slot] + cost(slot, id);
      if (next === undefined && added < best) {
        best = added;
        free = id;
        last = slot;
      }
      if (next === undefined) continue;
      const difference = added - cost(next, id);
      if (difference >= distance[next]) continue;
      distance[next] = difference;
      previous[next] = slot;
      queue.add(next);
    }
  }
  return { free, last, previous };
}

function minimumInDeck(domains: Domains, inDeck: readonly boolean[], category: Set<InstanceId>) {
  if (!category.size) return 0;
  const cost = (slot: number, id: InstanceId) => Number(inDeck[slot] && category.has(id));
  const occupied = new Map<InstanceId, number>();
  const assignment: InstanceId[] = [];
  for (let start = 0; start < domains.length; start++) {
    const { free, last, previous } = findAssignment(start, domains, occupied, cost);
    let id = free;
    let slot: number | undefined = last;
    while (slot !== undefined) {
      const displaced = assignment[slot];
      assignment[slot] = id;
      occupied.set(id, slot);
      id = displaced;
      slot = previous[slot];
    }
  }
  return assignment.reduce((count, id, slot) => count + cost(slot, id), 0);
}

/** どの個体割り当てでもデッキに残る種類別の枚数を数え、内訳が変わり得る分を不明とする。 */
export function countDeckInventory(state: GameState, player: Player) {
  const total = state.players[player].remainingDeckCount;
  const count = { total, named: 0, kindOnly: 0, other: 0, unknown: 0 };
  const inDeck = state.cards.map(({ location }) =>
    location.zone === 'deck' && location.player === player);
  const size = inDeck.filter(Boolean).length;
  if (!size) return count;
  const originals = state.identitySources ?? state.cards;
  const categories = { named: new Set<InstanceId>(), kindOnly: new Set<InstanceId>(),
    other: new Set<InstanceId>() };
  for (const card of originals) {
    const category = getCategory(card.identity);
    if (category) categories[category].add(card.instanceId);
  }
  const rows = state.cards.map(card => getCandidates(card, 'actual'));
  const layouts = state.limitedViews?.includes('actual') || !state.layouts
    ? [rows] : state.layouts.actual.map(layout => layout.domains);
  for (const key of ['named', 'kindOnly', 'other'] as const) {
    const category = categories[key];
    const minima = layouts.map(domains => {
      // 枠の順序が不明でも、すべての候補が同じ区分なら割り当てを探索せずに済む。
      const definite = domains.filter((ids, slot) => inDeck[slot]
        && ids.every(id => category.has(id))).length;
      const possible = domains.filter((ids, slot) => inDeck[slot]
        && ids.some(id => category.has(id))).length;
      return definite === possible ? definite : minimumInDeck(domains, inDeck, category);
    });
    count[key] = Math.min(...minima);
  }
  count.unknown = size - count.named - count.kindOnly - count.other;
  return count;
}
