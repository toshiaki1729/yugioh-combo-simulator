import { expect } from 'vitest';
import { applyNode, CURRENT_EVALUATOR_VERSION, type EffectDefinition, type ExecutableNode,
  type GameState, type InstanceId, type LifecyclePoint, type LocatedCard, type Location,
  type MovementEvent, type Player,
  type ResponseWindow } from '../../src/core';
import { commitMoveDraft, type DraftAnswer, type DraftQuestion, type MoveDraft,
  type RouteSession } from '../../src/moves';
import { inspectAction } from '../moves/chainScene';
import { at, clause, definition, reference, select } from '../moves/draftScene';

export const activation = { kind: 'activation' } as const;
export const resolution = { kind: 'resolution' } as const;
export const normal = { kind: 'procedure', procedure: 'normal' } as const;

export function prepareCard(route: RouteSession, instanceId: InstanceId, location: Location,
  setTurn?: number): RouteSession {
  const holder = 'player' in location ? location.player : undefined;
  const isPrivate = location.zone === 'hand' || ('face' in location && location.face === 'down');
  const cards = route.state.cards.map(card => {
    if (card.instanceId !== instanceId) return card;
    const owner = holder ?? card.owner;
    const knownTo: readonly Player[] = isPrivate ? [owner].filter(player => player !== null)
      : ['self', 'opponent'];
    return { ...card, location, knownTo, owner, ...(setTurn !== undefined && { setTurn }) };
  });
  return { ...route, state: { ...route.state, cards } };
}

export function fieldMonster(slot: number, player: Player = 'self') {
  return { zone: 'monster', position: 'attack', face: 'up', player, controller: player,
    slot, occurrenceId: `occurrence:${player}-monster-${slot}` } as const;
}

export function prepareTriggerEvent(window: ResponseWindow, card: LocatedCard,
  method: 'normal' | 'special' | 'discard' | 'destroy'): MovementEvent {
  const event = { actor: 'self', nodeId: 'node:trigger-event', group: 'trigger-event',
    instanceId: card.instanceId, to: card.location, windowId: window.id,
    ...('chainId' in window && { chainId: window.chainId }) } as const;
  const hand = { zone: 'hand', player: 'self' } as const;
  if (method === 'discard' || method === 'destroy') {
    return { ...event, kind: 'move', method, from: method === 'discard' ? hand : fieldMonster(0) };
  }
  return { ...event, kind: 'summon', method, from: method === 'normal' ? hand
    : { zone: 'extra', player: 'self', face: 'down' } };
}

export function fieldSpellTrap(slot: number, face: 'up' | 'down', player: Player = 'self') {
  return { zone: 'spellTrap', position: 'spellTrap', face, player, controller: player,
    slot, occurrenceId: `occurrence:${player}-spell-trap-${slot}` } as const;
}

export function spellTrapActivation(konamiId: number, from: 'hand' | 'spellTrap',
  opportunity: EffectDefinition['timing']['opportunity']) {
  return definition([clause('place', { kind: 'move', reason: 'place', cause: 'rule',
    to: 'spellTrap', selector: { zones: [from], side: 'actor', relation: 'effectSource' } })],
  { konamiId, domain: 'spellTrap', timing: { phases: ['main1'], opportunity } });
}

export function activationDraft(route: RouteSession, source: InstanceId, actor: Player = 'self',
  answer?: (question: DraftQuestion) => DraftAnswer | undefined) {
  return inspectAction(route, { ...activation, source, actor }, question => answer?.(question)
    ?? (question.kind === 'slot' ? select(question.candidates[0].id) : undefined)).draft;
}

export function directNode(state: GameState, lifecycle: LifecyclePoint, actor: Player,
  versions: ExecutableNode['versions'] = { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION,
    definitions: [] }, id: ExecutableNode['id'] = 'node:audit-direct'): ExecutableNode {
  return { id, parentId: state.history?.at(-1)?.nodeId ?? null, lifecycle, phase: state.phase,
    actor, versions, processing: { mode: 'automatic' }, premises: [], clauses: [],
    usageTransitions: [], memo: [] };
}

export function directActivation(state: GameState, source: InstanceId, effect: EffectDefinition,
  actor: Player = 'self', clauses: ExecutableNode['clauses'] = [], token = 'activation') {
  const id = `node:audit-${token}` as const;
  const linkId = `link:audit-${token}` as const;
  const chainId = state.chain?.id ?? `chain:audit-${token}`;
  const ref = reference(effect);
  const opens: Extract<ResponseWindow, { kind: 'link' }> = {
    kind: 'link', id: `window:audit-${token}`, linkId, chainId,
  };
  return { ...directNode(state, { kind: 'activate', opens,
    ...(state.window && { respondsTo: state.window }), link: { id: linkId, chainId,
      committedAt: id, number: (state.chain?.links.length ?? 0) + 1,
      source: at(state.cards.find(card => card.instanceId === source)!), effect: ref, actor },
  }, actor, { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions: [ref] }, id), clauses };
}

export function expectDirectRefusal(route: RouteSession, node: ExecutableNode, code: string) {
  const snapshot = structuredClone(route.state);
  expect(applyNode(route.state, node, route.catalog)).toMatchObject({ ok: false,
    diagnostic: { code } });
  expect(route.state).toEqual(snapshot);
}

export function expectDraftRefusal(route: RouteSession, draft: MoveDraft, code: string) {
  const snapshot = structuredClone(route.state);
  expect(commitMoveDraft(route, draft)).toMatchObject({ kind: 'refusal', diagnostic: { code } });
  expect(route.state).toEqual(snapshot);
}
