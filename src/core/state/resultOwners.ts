import type { InstanceId, Player } from '../identifiers';
import type { GameState, IdentityLayout } from './gameState';

/** 結果 ID の持ち主がすべての割り当てで一致するか調べる。 */
export function getCertainResultOwners(state: GameState, layouts: readonly IdentityLayout[]) {
  const sources = state.identitySources ?? state.cards;
  const owners = new Map(sources.map(card => [card.instanceId, card.owner]));
  const known = new Map<InstanceId, Player>();
  const uncertain = new Set<InstanceId>();
  for (const layout of layouts) {
    layout.bindings.forEach((ids, i) => {
      if (!ids.length) return;
      const row = layout.domains[i];
      const owner = owners.get(row[0]);
      const sameOwner = owner && row.every(id => owners.get(id) === owner);
      for (const id of ids) {
        if (!sameOwner || (known.has(id) && known.get(id) !== owner)) uncertain.add(id);
        else known.set(id, owner);
      }
    });
  }
  for (const id of uncertain) known.delete(id);
  return known;
}

/** 検証用の一案を選ぶ前に、そこまでの全履歴から確定した持ち主を引き継ぐ。 */
export function retainResultOwners(state: GameState, layouts: readonly IdentityLayout[]) {
  const known = getCertainResultOwners(state, layouts);
  if (known.size) {
    state.resultOwners = Array.from(known, ([resultId, owner]) => ({ resultId, owner }));
  }
}

/** 縮約後に抽選や公開で確定した持ち主を、枠名が変わっても参照できるようにする。 */
export function recordResultOwner(state: GameState, resultId: InstanceId, owner?: Player | null) {
  if (!owner || !state.limitedViews?.includes('actual')) return;
  if (state.resultOwners?.some(entry => entry.resultId === resultId)) return;
  if (!state.layouts?.actual[0]?.bindings.some(ids => ids.includes(resultId))) return;
  state.resultOwners = [...state.resultOwners ?? [], { resultId, owner }];
}

/** 元の個体か、持ち主が確定した結果 ID から、選択できる個体を調べる。 */
export function getRecordedCandidates(state: GameState, ids: readonly InstanceId[],
  useResultOwners: boolean) {
  const sources = state.identitySources ?? state.cards;
  const originals = new Set(sources.map(card => card.instanceId));
  const aliases = ids.filter(id => !originals.has(id));
  if (!aliases.length) return ids;
  if (!useResultOwners) return;
  const owners = new Set<Player>();
  for (const alias of aliases) {
    const entry = state.resultOwners?.find(item => item.resultId === alias);
    if (!entry) return;
    owners.add(entry.owner);
  }
  const selected = sources.filter(({ instanceId, owner }) =>
    ids.includes(instanceId) || (owner && owners.has(owner)));
  return selected.map(card => card.instanceId);
}
