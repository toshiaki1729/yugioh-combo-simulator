import {
  CURRENT_EVALUATOR_VERSION, applyNode, describePlayerEffect, startOpening,
  type Catalog, type ClauseOutcome, type ExecutableNode, type GameState, type LifecyclePoint,
  type LocatedCard, type Player, type NodeId, type ProcessingMode,
} from '../../../src/core';
import { deck, valueOf } from './branchRoute';
import { activation, clause, step } from './historyNodes';
import { context, graveyard, move, specify } from './reducerBoards';

export function openingScene() {
  return valueOf(startOpening(deck, specify([90001, 90002, 90001, 90002, 90003].map(konamiId =>
    ({ kind: 'card' as const, konamiId })))));
}

export function manualNotes(committedAt: NodeId): ProcessingMode & { mode: 'manual' } {
  return { mode: 'manual', committedAt, playerChoice: '記録した操作を行います。',
    evidenceNote: 'カードの効果を確認しました。', evidenceIds: [], remainingUnknowns: [] };
}

export function plainStep(state: GameState, id: NodeId, lifecycle: LifecyclePoint,
  clauses: readonly ClauseOutcome[] = [], actor: Player = 'self'): ExecutableNode {
  return { ...step(state, id, lifecycle, { clauses, actor }),
    versions: { evaluator: CURRENT_EVALUATOR_VERSION, rules: '1', definitions: [] } };
}

export function describedActivation(state: GameState, card = state.cards[0], actor: Player = 'self',
  description: Parameters<typeof describePlayerEffect>[2] = { domain: 'monster' }, name = 'described') {
  const original = activation(state, name, card, actor);
  const point = original.lifecycle;
  const effect = describePlayerEffect(card, original.id, description, '②');
  const cost = move(card, { ...graveyard, player: actor }, 'discard', 'cost');
  const lifecycle = { ...point, link: { ...point.link, effect } };
  return { ...plainStep(state, original.id, lifecycle, [clause('cost', 'activation', cost)], actor),
    lifecycle, processing: manualNotes(original.id) };
}

export function describedProcedure(state: GameState, card: LocatedCard,
  operations: ClauseOutcome['operations'] = [], actor: Player = 'self') {
  const description = { kind: 'playerDescribed', domain: 'procedure',
    source: { instanceId: card.instanceId, location: card.location } } as const;
  const lifecycle = { kind: 'procedure', description,
    opens: { kind: 'afterProcedure', id: 'window:procedure' } } as const;
  const step = plainStep(state, 'node:procedure', lifecycle, [clause('manual', 'procedure', ...operations)], actor);
  return { ...step, lifecycle, processing: manualNotes(step.id) };
}

export function commitRecord(state: GameState, node: ExecutableNode, catalog: Catalog = context.catalog) {
  const result = applyNode(state, node, catalog, 'commit');
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
  return result;
}

export function passStep(state: GameState) {
  return plainStep(state, 'node:pass', { kind: 'pass', window: state.window! }, [],
    state.chain?.links.at(-1)?.link.actor ?? 'opponent');
}

export function resolutionStep(state: GameState, clauses: ClauseOutcome[] = []) {
  const link = state.chain!.links.filter(entry => entry.status !== 'resolved').at(-1)!.link;
  return { ...plainStep(state, 'node:resolve', { kind: 'resolve', chainId: link.chainId,
    linkId: link.id }, clauses, link.actor), processing: manualNotes(link.committedAt) };
}

export function closeStep(state: GameState, clauses: ClauseOutcome[] = []) {
  const chainId = state.chain!.id;
  return plainStep(state, 'node:close', { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', id: 'window:after', chainId } }, clauses);
}
