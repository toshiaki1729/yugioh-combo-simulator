import { expect, vi } from 'vitest';
import {
  applyNode, createRouteArchive, decodeCatalog, readArchive, startOpening,
  type Branch, type DecodeResult, type DeckVersion, type ExecutableNode, type HistoryNode,
  type ReplayedBranch, type RouteArchive,
} from '../../../src/core';
import { activation, chainId, clause, effect, step } from './historyNodes';
import { context } from './reducerBoards';

export function valueOf<T>(result: DecodeResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
  return result.value;
}

export const deck: DeckVersion = {
  deckId: 'small', revision: '2', context: { format: 'MD' }, registration: 'full', mainTotal: 8,
  entries: { main: [{ konamiId: 90001, copies: 3 }, { konamiId: 90002, copies: 3 },
    { konamiId: 90003, copies: 2 }], extra: [{ konamiId: 90101, copies: 1 }], side: [] },
};

const drawEffect = { ...effect, timing: { phases: ['main1'], opportunity: 'open' }, usage: [],
  evidenceIds: [], activationContract: { obligation: 'optional', requirement: { kind: 'none' },
    evidenceIds: ['example'] }, conditions: [], clauses: [{ key: 'draw', phase: 'resolution', isMandatory: true,
    choices: [], evidenceId: 'example', capability: 'supported', action: { kind: 'draw', count: 1 } },
    { key: 'search', phase: 'resolution', isMandatory: false, evidenceId: 'example', capability: 'supported',
      choices: [{ key: 'mode', kind: 'option', optionKeys: ['add', 'other'] }, { key: 'target', kind: 'cards',
        minimum: 1, maximum: 1, selector: { side: 'actor', zones: ['deck'] } }],
      action: { kind: 'move', reason: 'addToHand', cause: 'effect', to: 'hand',
        selector: { side: 'actor', zones: ['deck'] } } }] };
export const answerEffect = { ...effect, effectKey: 'answer' };
const answerDefinition = { ...drawEffect, ...answerEffect,
  timing: { phases: ['main1'], opportunity: 'response' }, conditions: [{ kind: 'respondsTo', operations: ['draw'] }],
  clauses: [{ key: 'cost', phase: 'activation', isMandatory: true, choices: [], evidenceId: 'example',
    capability: 'supported', action: { kind: 'move', selector: { side: 'actor', zones: ['hand'], relation: 'effectSource' },
      to: 'graveyard', reason: 'discard', cause: 'cost' } },
  { key: 'negate', phase: 'resolution', isMandatory: true, choices: [], evidenceId: 'example',
    capability: 'unsupported', sourceText: 'Negate the effect of the preceding link.' }] };
export const catalog = valueOf(decodeCatalog({ cards: context.catalog.cards.map(card =>
  card.konamiId === effect.konamiId ? { ...card, effects: [drawEffect, answerDefinition] } : card),
  evidence: [{ id: 'example', kind: 'application', context: deck.context, derivedFrom: [],
    isUnconfirmed: true, premises: [], sourceRevision: '1', url: 'urn:test:draw' }],
}));

export const alternative = { id: 'branch:response', revision: '1' } as const;

export function saveNode(executable: ExecutableNode): HistoryNode {
  const { id, versions } = executable;
  return { executable, historical: { nodeId: id, versions, summary: id, labels: [],
    judgment: { status: '自動判定未対応', origin: 'recorded', scope: 'move', evidenceIds: [],
      finding: { code: 'test-record', reason: id, path: [], nodeId: id } } } };
}

export function readSaved(archive: RouteArchive) {
  const result = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  expect(result.diagnostics).toEqual([]);
  return result;
}

export function writeArchive(...args: Parameters<typeof createRouteArchive>) {
  return valueOf(createRouteArchive(...args));
}

export function enterRoute() {
  const random = vi.fn(() => 0);
  const { opening, state } = valueOf(startOpening(deck, {
    method: 'sampled', id: 'opening', random, reservedHandIndexes: [2, 3, 4],
  }));
  const first = activation(state, 'draw', state.cards[0]);
  const committed = valueOf(applyNode(state, first, catalog));
  const branch: Branch = { id: 'branch:baseline', revision: '3', openingId: opening.id,
    context: deck.context, tip: first.id, fork: null, criticalWindows: [first.lifecycle.opens.id],
    goal: { description: 'Draw', deadline: 'main1', result: 'unassessed' }, memo: [] };
  const entries = { decks: [deck], openings: [opening], nodes: [saveNode(first)], evidence: catalog.evidence };
  const route: ReplayedBranch = { state: committed, path: [first], branch };
  const window = { kind: 'window', nodeId: first.id, windowId: first.lifecycle.opens.id } as const;
  return { route, entries, random, window, archive: writeArchive(branch, entries) };
}

export function advance(route: ReplayedBranch, node: ExecutableNode): ReplayedBranch {
  const state = valueOf(applyNode(route.state, node, catalog));
  return { state, path: [...route.path, node], branch: { ...route.branch, tip: node.id } };
}

export function passWindow(route: ReplayedBranch) {
  const { state, branch } = route;
  const window = state.window!;
  const actor = state.chain?.links.at(-1)?.link.actor ?? 'opponent';
  return advance(route, step(state, `node:pass-${branch.id}-${window.id}`, { kind: 'pass', window }, { actor }));
}

export function finishChain(route: ReplayedBranch) {
  return advance(route, step(route.state, `node:close-${route.branch.id}`, { kind: 'closeChain', chainId,
    opens: { kind: 'afterChain', chainId, id: `window:close-${route.branch.id}` } }));
}

export function resolveDraw(route: ReplayedBranch, premises: ExecutableNode['premises'] = []) {
  const passed = passWindow(route);
  const candidates = passed.state.cards.filter(card => card.location.zone === 'deck').map(card => card.instanceId);
  const draw = clause('draw', 'resolution', { kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: 'instance:drawn', candidates }] });
  const resolve = step(passed.state, 'node:resolve-draw', { kind: 'resolve', linkId: 'link:draw', chainId },
    { clauses: [draw], premises });
  return finishChain(advance(passed, resolve));
}
