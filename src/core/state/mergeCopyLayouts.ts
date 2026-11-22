import type { InstanceId } from '../identifiers';
import type { GameState, IdentityLayout } from './gameState';
import type { View } from './identityLayouts';
import { pruneCandidates } from './instanceAssignments';

/** 束縛済みの結果 ID と順序は、個体の候補とは別の観測として区別する。 */
export function getLayoutStructure(layout: IdentityLayout) {
  const { self, opponent } = layout.orders;
  return JSON.stringify([layout.bindings, self.knownTop, self.knownBottom,
    opponent.knownTop, opponent.knownBottom]);
}

/** 同名の個体をまとめても、後からどちらを公開できるかが変わらない組だけを統合する。 */
export function mergeCopyLayouts(
  left: IdentityLayout, right: IdentityLayout, state: GameState, view: View,
  copies: ReadonlyMap<InstanceId, string>,
): IdentityLayout | undefined {
  const changed: number[] = [];
  const union = left.domains.map((row, i) => {
    const other = right.domains[i];
    if (row.length === other.length && other.every(id => row.includes(id))) return row;
    changed.push(i);
    return [...new Set([...row, ...other])];
  });
  if (!changed.length) return left;
  const first = changed[0];
  const group = copies.get(union[first][0]);
  if (!group) return;
  function knowledge(i: number) {
    const viewers = state.cards[i].knownTo;
    return view === 'actual' ? viewers.join(',') : viewers.includes(view);
  }
  if (!changed.every(i => knowledge(i) === knowledge(first)
    && union[i].every(id => copies.get(id) === group))) return;

  // この枠の元の候補に戻すだけで各案の全制約が復元されるなら、和集合は正確。
  function recovers(layout: IdentityLayout, slot: number) {
    const rows = [...union];
    rows[slot] = layout.domains[slot];
    const feasible = pruneCandidates(rows);
    return feasible?.every((row, i) => row.every(id => layout.domains[i].includes(id)));
  }
  if (changed.some(i => recovers(left, i) && recovers(right, i))) {
    return { ...left, domains: union };
  }
}
