import type { InstanceId } from '../identifiers';
import type { BranchPremise } from '../route/route';
import type { GameState } from '../state/gameState';
import type { ExecutableNode } from './history';
import { failNode } from './historyMessages';

/** 表示中の枠名のほか、抽選前の個体と以前の結果 ID も同じ経路に属する。 */
export function hasRecordedInstance(state: GameState, id: InstanceId) {
  return state.cards.some(card => card.instanceId === id)
    || state.identitySources?.some(card => card.instanceId === id)
    || state.layouts?.actual[0]?.bindings.some(row => row.includes(id));
}

function introduceHandCard(state: GameState,
  card: Extract<BranchPremise, { kind: 'introduce' }>['cards'][number]) {
  const { instanceId, owner, identity } = card;
  const possibleInstances = { actual: [instanceId], self: [instanceId], opponent: [instanceId] };
  state.cards = [...state.cards, { ...card, knownTo: [owner], possibleInstances }];
  if (state.identitySources) {
    state.identitySources = [...state.identitySources, { instanceId, owner, identity }];
  }
  if (state.layouts) {
    const layouts = { ...state.layouts };
    for (const view of ['actual', 'self', 'opponent'] as const) {
      layouts[view] = layouts[view].map(layout => ({ ...layout,
        domains: [...layout.domains, [instanceId]], bindings: [...layout.bindings, []] }));
    }
    state.layouts = layouts;
  }
}

/** 応答を仮定した経路にだけ相手の手札を加える。既存の抽選結果の候補は変えない。 */
export function applyPremises(state: GameState, node: ExecutableNode) {
  for (const [index, premise] of node.premises.entries()) {
    const path = ['premises', index];
    if (premise.kind !== 'introduce') return failNode('premise-unsupported', node.id, path);
    for (const [position, card] of premise.cards.entries()) {
      const { instanceId, owner, location, identity } = card;
      if (owner === 'opponent' && location.zone !== 'hand') {
        return failNode('premise-unsupported', node.id, [...path, 'cards', position]);
      }
      if (hasRecordedInstance(state, instanceId) || owner !== 'opponent' || location.zone !== 'hand'
        || location.player !== owner || identity.kind === 'unresolved') {
        return failNode('premise-card-invalid', node.id, [...path, 'cards', position], instanceId);
      }
      introduceHandCard(state, card);
    }
    state.assumptions = [...state.assumptions, ...premise.assumptions];
  }
}
