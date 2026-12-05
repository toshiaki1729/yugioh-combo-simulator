import type { Condition } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import type { GameState, IdentityLayout } from '../state/gameState';
import { getLayouts, getRuleLayouts } from '../state/identityLayouts';
import { getCandidates, pruneCandidates } from '../state/instanceAssignments';

type Verdict = { kind: 'satisfied' | 'disproved' | 'undecidable' };

function getPresenceSlots(state: GameState, actor: Player, condition: Condition): number[] {
  if (condition.kind === 'all' || condition.kind === 'any') {
    return condition.conditions.flatMap(child => getPresenceSlots(state, actor, child));
  }
  if (condition.kind !== 'present' && condition.kind !== 'absent') return [];
  const { selector } = condition;
  if (!selector.konamiIds && !selector.excludedKonamiIds && !selector.attributes
    && !selector.forEffectNegation) return [];
  return state.cards.flatMap(({ location }, slot) => {
    const owner = 'player' in location ? location.player : undefined;
    const player = 'controller' in location ? location.controller : owner;
    const matchesSide = !player || selector.side === 'either'
      || (player === actor) === (selector.side === 'actor');
    return matchesSide && selector.zones.includes(location.zone) ? [slot] : [];
  });
}

/** 同時に成り立つ配置で選択肢を評価し、各枠の候補だけを組み合わせない。 */
export function* evaluatePresenceLayouts<T extends Verdict>(state: GameState, actor: Player,
  condition: Condition, evaluate: (board: GameState) => T): Generator<T> {
  const slots = [...new Set(getPresenceSlots(state, actor, condition))];
  if (!slots.length) return;
  const exact = getRuleLayouts(state, actor);
  const witness = getLayouts(state, 'actual')[0];
  const upperBound = !exact.length && witness && pruneCandidates(
    state.cards.map(card => getCandidates(card, actor)));
  const layouts = upperBound ? [{ ...witness, domains: upperBound }] : exact;
  const sources = new Map((state.identitySources ?? state.cards)
    .map(card => [card.instanceId, card.identity]));
  const keyed = new Map([...sources].map(([id, identity]) => [id, JSON.stringify(identity)]));
  for (const layout of layouts) yield* evaluateLayout(layout, 0);

  function* evaluateLayout(layout: IdentityLayout, start: number): Generator<T> {
    const { domains } = layout;
    const cards = state.cards.map((card, slot) => {
      const identities = domains[slot];
      const first = identities[0];
      const same = identities.every(id => keyed.get(id) === keyed.get(first));
      const identity = same ? sources.get(first)
        : { kind: 'unresolved' as const, candidates: identities };
      return identity ? { ...card, identity } : card;
    });
    const board = { ...state, cards, layouts: { ...state.layouts, actual: [layout],
      self: [layout], opponent: [layout] }, limitedViews: undefined, ruleLayouts: undefined };
    const verdict = evaluate(board);
    if (verdict.kind !== 'undecidable') {
      yield verdict;
      return;
    }
    for (let i = start; i < slots.length; i++) {
      const slot = slots[i];
      const groups = new Map<string | undefined, InstanceId[]>();
      for (const id of domains[slot]) {
        const key = keyed.get(id);
        const group = groups.get(key) ?? [];
        group.push(id);
        groups.set(key, group);
      }
      if (groups.size <= 1) continue;
      for (const ids of groups.values()) {
        const narrowed = pruneCandidates(domains.map((row, index) => index === slot ? ids : row));
        if (narrowed) yield* evaluateLayout({ ...layout, domains: narrowed }, i + 1);
      }
      return;
    }
    yield verdict;
  }
}
