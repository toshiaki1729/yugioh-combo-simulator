import {
  applyNode, CURRENT_EVALUATOR_VERSION, decodeExecutableNode, type BranchPremise, type Catalog, type ChainId, type ClauseOutcome,
  type EffectReference, type ExecutableNode, type GameState, type LifecyclePoint, type LocatedCard,
  type NodeId, type Player, type RecordedOperation,
} from '../../../src/core';
import { fullDeck, start } from './openingDecks';
import { context, monster, specify, summon } from './reducerBoards';

export const effect: EffectReference = {
  konamiId: 90001, revision: '1', printedLabel: null, domain: 'monster', effectKey: 'test',
};
export function createTriggerCatalog(...triggers: EffectReference[]): Catalog {
  return { ...context.catalog, cards: context.catalog.cards.map(card => ({ ...card,
    effects: triggers.filter(row => row.konamiId === card.konamiId).map(row => ({
      ...row, timing: { phases: ['main1'], opportunity: 'trigger' }, conditions: [],
      activationContract: { obligation: 'optional', requirement: { kind: 'none' }, evidenceIds: [] },
      clauses: [], usage: [], evidenceIds: [],
    })),
  })) };
}

export const chainId: ChainId = 'chain:first';

export function openHistory() {
  const deck = { ...fullDeck, mainTotal: 9, entries: { main: [{ konamiId: 90001, copies: 9 }],
    extra: [], side: [] } };
  return start(deck, specify(Array.from({ length: 5 }, () => ({ kind: 'card', konamiId: 90001 })))).state;
}

export function clause(clauseKey: string, phase: ClauseOutcome['phase'],
  ...operations: ClauseOutcome['operations']): ClauseOutcome {
  return { clauseKey, phase, status: 'applied', choices: [], operations };
}

export function step(state: GameState, id: NodeId, lifecycle: LifecyclePoint,
  data: Partial<Pick<ExecutableNode, 'actor' | 'clauses' | 'usageTransitions' | 'premises'>> = {}): ExecutableNode {
  return { id, lifecycle, parentId: state.history?.at(-1)?.nodeId ?? null,
    processing: { mode: 'automatic' }, actor: 'self', phase: state.phase,
    versions: { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions: [effect] },
    premises: [], usageTransitions: [], clauses: [], memo: [], ...data };
}

export function activation(state: GameState, name: string, source: LocatedCard,
  actor: Player = 'self', chain: ChainId = chainId) {
  const id: NodeId = `node:${name}`;
  const link = { id: `link:${name}`, committedAt: id, chainId: chain, actor, effect,
    source: { instanceId: source.instanceId, location: source.location }, number: (state.chain?.links.length ?? 0) + 1 } as const;
  const opens = { kind: 'link', chainId: chain, id: `window:${name}`, linkId: link.id } as const;
  const lifecycle = { kind: 'activate', link, opens, ...(state.window && { respondsTo: state.window }) } as const;
  return { ...step(state, id, lifecycle, { actor }), lifecycle };
}

export function commit(state: GameState, node: ExecutableNode, catalog: Catalog = context.catalog) {
  const decoded = decodeExecutableNode(JSON.parse(JSON.stringify(node)));
  if (!decoded.ok) throw new Error(JSON.stringify(decoded.diagnostic));
  const result = applyNode(state, decoded.value, catalog, 'replay');
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
  return result;
}

export function pass(state: GameState) {
  const actor = state.chain?.links.at(-1)?.link.actor ?? (state.turnPlayer === 'self' ? 'opponent' : 'self');
  return commit(state, step(state, `node:pass-${state.window!.id}`, { kind: 'pass', window: state.window! }, { actor })).value;
}

export function resolve(state: GameState, clauses: readonly ClauseOutcome[] = [], catalog = context.catalog) {
  const link = state.chain!.links.filter(entry => entry.status !== 'resolved').at(-1)!.link;
  return commit(state, step(state, `node:resolve-${link.id}`, { kind: 'resolve', chainId: link.chainId,
    linkId: link.id }, { actor: link.actor, clauses }), catalog);
}

export function close(state: GameState) {
  const id = state.chain!.id;
  return commit(state, step(state, `node:close-${id}`, { kind: 'closeChain', chainId: id,
    opens: { kind: 'afterChain', chainId: id, id: `window:after-${id}` } })).value;
}

export function summonStarter() {
  const opening = openHistory();
  const card = opening.cards[0];
  const field = monster(card);
  const source = { instanceId: card.instanceId, location: field };
  const procedure = step(opening, 'node:summon', { kind: 'procedure',
    opens: { kind: 'afterProcedure', id: 'window:summon' } }, {
    clauses: [clause('summon', 'procedure', summon(card, field, 'normal'))],
  });
  return { opening, source, procedure, state: commit(opening, procedure).value };
}

export function response(state: GameState, name: string) {
  const card = { instanceId: `instance:${name}`, identity: { kind: 'known', konamiId: 90001 },
    location: { zone: 'hand', player: 'opponent' }, owner: 'opponent' } as const;
  const premise: BranchPremise = { kind: 'introduce', cards: [card],
    requiredConditions: [{ kind: 'absent',
      selector: { side: 'actor', zones: ['monster', 'extraMonster', 'spellTrap', 'fieldSpell'] } }],
    assumptions: ['相手フィールドにカードはありません。'], evidenceIds: [] };
  const cost: RecordedOperation = { kind: 'move', card: { instanceId: card.instanceId, location: card.location },
    cause: 'cost', reason: 'discard', to: { zone: 'graveyard', player: 'opponent' } };
  return { ...activation(state, name, card, 'opponent'), premises: [premise], clauses: [clause('cost', 'activation', cost)] };
}

export function skipped(code: string): ClauseOutcome {
  return { clauseKey: 'recruit', phase: 'resolution', status: 'skipped',
    code, reason: '無効になりました。', operations: [], choices: [] };
}
