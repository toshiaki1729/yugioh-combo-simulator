import type { InstanceId, Player } from '../identifiers';
import type { GameState } from './gameState';

type StateCard = GameState['cards'][number];

/** 各枠の候補から異なる個体を一つずつ割り当てる。 */
export function matchInstances(rows: readonly (readonly InstanceId[])[]) {
  const assigned = new Map<InstanceId, number>();
  function assign(slot: number, seen: Set<InstanceId>): boolean {
    const free = rows[slot].find(id => !assigned.has(id));
    if (free !== undefined) {
      assigned.set(free, slot);
      return true;
    }
    for (const id of rows[slot]) {
      if (seen.has(id)) continue;
      seen.add(id);
      const previous = assigned.get(id);
      if (previous !== undefined && !assign(previous, seen)) continue;
      assigned.set(id, slot);
      return true;
    }
    return false;
  }
  return rows.every((_, slot) => assign(slot, new Set())) ? assigned : undefined;
}

function findComponents(edges: readonly number[][]) {
  const reversed: number[][] = edges.map(() => []);
  edges.forEach((row, i) => row.forEach(other => reversed[other].push(i)));
  const visited = new Set<number>();
  const finished: number[] = [];
  function visit(slot: number) {
    if (visited.has(slot)) return;
    visited.add(slot);
    for (const next of edges[slot]) visit(next);
    finished.push(slot);
  }
  edges.forEach((_, slot) => visit(slot));
  const components: number[] = [];
  function mark(slot: number, root: number) {
    if (components[slot] !== undefined) return;
    components[slot] = root;
    for (const next of reversed[slot]) mark(next, root);
  }
  for (const slot of finished.reverse()) mark(slot, slot);
  return components;
}

/** 完全マッチングの交互閉路にある辺だけが、別の割り当てでも使える。 */
export function pruneCandidates(rows: readonly (readonly InstanceId[])[]) {
  const matching = matchInstances(rows);
  if (!matching) return;
  if (rows.some(row => row.some(id => !matching.has(id)))) return;
  const edges = rows.map(row => row.map(id => matching.get(id)!));
  const components = findComponents(edges);
  return rows.map((row, index) =>
    row.filter(id => components[matching.get(id)!] === components[index]));
}

/** 結果の枠と元の個体が同じなら、候補の記録を省略できる。 */
export function getCandidates(card: StateCard, view: Player | 'actual'): readonly InstanceId[] {
  if (card.possibleInstances) return card.possibleInstances[view];
  return card.identity.kind === 'unresolved' ? card.identity.candidates : [card.instanceId];
}
