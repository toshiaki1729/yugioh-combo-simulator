import type { InstanceId, Player } from '../identifiers';
import type { CardInstance, Location } from './cards';
import type { GameState, IdentityLayout } from './gameState';

/** 表示中の枠名のほか、抽選前の個体と以前の結果 ID も同じ経路に属する。 */
export function hasRecordedInstance(state: GameState, id: InstanceId) {
  return state.cards.some(card => card.instanceId === id)
    || state.identitySources?.some(card => card.instanceId === id)
    || state.layouts?.actual[0]?.bindings.some(row => row.includes(id));
}

/** 新たに記録した個体を各視点の割り当てにも加える。 */
export function introduceCard(state: GameState,
  card: CardInstance & { location: Location }, knownTo: readonly Player[]) {
  const { instanceId, owner, identity } = card;
  const possibleInstances = { actual: [instanceId], self: [instanceId], opponent: [instanceId] };
  state.cards = [...state.cards, { ...card, knownTo, possibleInstances }];
  if (state.identitySources) {
    state.identitySources = [...state.identitySources, { instanceId, owner, identity }];
  }
  if (state.layouts) {
    const layouts = { ...state.layouts };
    const exact = { ...state.ruleLayouts };
    for (const view of ['actual', 'self', 'opponent'] as const) {
      layouts[view] = layouts[view].map(append);
      if (view !== 'actual' && exact[view]) exact[view] = exact[view].map(append);
    }
    state.layouts = layouts;
    if (state.ruleLayouts) state.ruleLayouts = exact;
  }

  function append(layout: IdentityLayout) {
    return { ...layout, domains: [...layout.domains, [instanceId]],
      bindings: [...layout.bindings, []] };
  }
}
