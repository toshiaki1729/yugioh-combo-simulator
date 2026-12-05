import type { InstanceId } from '../identifiers';
import type { GameState, IdentityLayout } from './gameState';
import type { View } from './identityLayouts';
import { getLayoutStructure, mergeCopyLayouts } from './mergeCopyLayouts';
import { pruneCandidates } from './instanceAssignments';

/** 各視点で区別する割り当ての上限。候補の個体数には適用しない。 */
export const MAX_IDENTITY_LAYOUTS = 12;

const MAX_RULE_LAYOUTS = 128;

type Rows = IdentityLayout['domains'];

/** 枠を入れ替える操作と、どの個体がどの枠に入ったかを確定する観測。 */
export interface LayoutObservation {
  slots?: readonly number[];
  target?: number;
  observed?: readonly InstanceId[];
  revealed?: { id: InstanceId; slots: readonly number[] };
}

/** 上限を超えた実際の履歴も、完全マッチングがある一案で以後の記録を検証する。 */
export function collectLayouts(
  state: GameState, view: View, parents: readonly IdentityLayout[], limited: boolean,
  change: (parent: IdentityLayout) => Iterable<IdentityLayout>,
) {
  const layouts: IdentityLayout[] = [];
  const structures: string[] = [];
  const copies = new Map<InstanceId, string>();
  for (const source of state.identitySources ?? state.cards) {
    if (source.identity.kind === 'known') {
      copies.set(source.instanceId, JSON.stringify([source.identity.konamiId, source.owner]));
    }
  }
  function store(layout: IdentityLayout) {
    const key = getLayoutStructure(layout);
    for (let i = layouts.length - 1; i >= 0; i--) {
      if (structures[i] !== key) continue;
      const merged = mergeCopyLayouts(layouts[i], layout, state, view, copies);
      if (!merged) continue;
      if (merged === layouts[i]) return;
      layout = merged;
      structures.splice(i, 1);
      layouts.splice(i, 1);
      i = layouts.length;
    }
    if (layouts.length === MAX_IDENTITY_LAYOUTS) return true;
    structures.push(key);
    layouts.push(layout);
  }
  for (const parent of parents) {
    for (const child of change(parent)) {
      const domains = child.domains === parent.domains ? child.domains
        : pruneCandidates(child.domains);
      if (!domains) continue;
      const layout = { ...child, domains };
      if (limited) return { limited, layouts: [layout] };
      if (store(layout)) return { limited: true, layouts: [layouts[0]] };
    }
  }
  return { limited, layouts };
}

/** 枠の候補だけでは復元できない、同時に成立する割り当てを残す。 */
export function retainRuleLayouts(parents: readonly IdentityLayout[],
  change: (parent: IdentityLayout) => Iterable<IdentityLayout>) {
  const unique = new Map<string, IdentityLayout>();
  for (const parent of parents) {
    for (const child of change(parent)) {
      const domains = child.domains === parent.domains ? child.domains
        : pruneCandidates(child.domains);
      if (!domains) continue;
      const key = JSON.stringify([getLayoutStructure(child), domains.map(row => [...row].sort())]);
      unique.set(key, { ...child, domains });
      if (unique.size > MAX_RULE_LAYOUTS) return;
    }
  }
  return [...unique.values()];
}

/** 捨てた履歴も含む候補の上界。検証用に残した一案から確実な情報を推定しない。 */
export function widenCandidates(previous: Rows, observation?: LayoutObservation) {
  const rows = [...previous];
  const slots = observation?.slots ?? [];
  const target = observation?.target;
  if (slots.length && target !== undefined) {
    const pool = [...new Set(slots.flatMap(i => rows[i]))];
    const remaining = slots.includes(target) ? pool : [...new Set([...pool, ...rows[target]])];
    for (const slot of slots) rows[slot] = remaining;
    rows[target] = pool;
  }
  const observed = observation?.observed;
  const revealed = observation?.revealed;
  if (revealed) {
    const possible = new Set(revealed.slots);
    rows.forEach((row, i) => {
      if (!possible.has(i)) rows[i] = row.filter(id => id !== revealed.id);
    });
  }
  if (target !== undefined && observed) {
    rows[target] = rows[target].filter(id => observed.includes(id));
  } else if (!revealed && (target === undefined || !slots.length || slots.includes(target))) {
    return rows;
  }
  return pruneCandidates(rows);
}

/** 各枠に入る可能性のある個体を、履歴をまたいで集める。 */
export function projectCandidates(layouts: readonly IdentityLayout[]): Rows {
  if (layouts.length === 1) return layouts[0].domains;
  return layouts[0].domains.map((_, i) =>
    [...new Set(layouts.flatMap(layout => layout.domains[i]))]);
}

/** 上界でも所在が合わない個体と、捨てた割り当てにしかないかもしれない個体を区別する。 */
export function mayOccupySlot(state: GameState, id: InstanceId, slots: readonly number[]) {
  if (!slots.length) return false;
  if (state.identitySources?.some(card => card.instanceId === id)) {
    return slots.some(i => state.cards[i].possibleInstances?.actual.includes(id));
  }
  const issued = state.layouts?.actual[0]?.bindings.some(bindings => bindings.includes(id));
  return issued || slots.some(i => state.cards[i].instanceId === id);
}
