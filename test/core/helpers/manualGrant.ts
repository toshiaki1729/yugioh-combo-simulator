import {
  applyNode, decodeCatalog, decodeDeckVersion, startOpening, type Branch, type ExecutableNode, type GameState,
  type HistoryNode, type NodeId, type ProcessingMode, type UsageTransition,
} from '../../../src/core';
import definition from './materialGrant.json';
import { catalog as exampleCatalog, deck, saveNode, valueOf } from './branchRoute';
import { activation, clause, effect, step } from './historyNodes';
import { context, graveyard, monster, specify, summon } from './reducerBoards';
import { unconfirmed, zoodiacEvidence } from '../../fixtures/routes/evidence';

export const grant = { ...effect, domain: 'granted' as const, effectKey: 'material-grant' };
const restriction = { key: 'lock-extra', action: 'summon', forbidden: { zones: ['extra'], side: 'actor' },
  starts: 'activation', duration: 'endOfTurn' } as const;

export function ruleStep(...args: Parameters<typeof step>) {
  const node = step(...args);
  return { ...node, versions: { ...node.versions, definitions: [] } };
}

export function grantCatalog(support: 'original' | 'supported' | 'missing' | 'ambiguous' = 'original') {
  const [unsupported, ...remaining] = definition.clauses;
  const { sourceText, ...common } = unsupported;
  const newer = { ...definition, revision: '2', clauses: [{ ...common, capability: 'supported',
    action: { kind: 'detach', selector: definition.grantSource } }, ...remaining] };
  const effects = { original: [definition], missing: [], supported: [newer], ambiguous: [definition, newer] }[support];
  return valueOf(decodeCatalog({ evidence: [...exampleCatalog.evidence, ...zoodiacEvidence.filter(entry => entry.id === 'qa-20082')],
    cards: context.catalog.cards.map(card => card.konamiId === grant.konamiId ? { ...card, effects } : card) }));
}

export function prepareGrant() {
  const catalog = grantCatalog();
  const request = specify([90001, 90001, 90002, 90002, 90003].map(konamiId => ({ kind: 'card', konamiId })));
  const version = valueOf(decodeDeckVersion({ ...deck, entries: { ...deck.entries, extra: [{ konamiId: 90101, copies: 2 }] } }));
  const { state, opening } = valueOf(startOpening(version, request));
  const grantor = state.cards[0];
  const xyz = state.cards.find(card => card.location.zone === 'extra')!;
  const field = monster(xyz);
  const host = { instanceId: xyz.instanceId, occurrenceId: field.occurrenceId };
  const material = { instanceId: grantor.instanceId, location: { zone: 'material', host } } as const;
  const opens = { kind: 'afterProcedure', id: 'window:setup' } as const;
  const normalWindow = { kind: 'afterProcedure', id: 'window:normal' } as const;
  const normal = ruleStep(state, 'node:normal', { kind: 'procedure', opens: normalWindow }, { clauses: [
    clause('normal', 'procedure', summon(grantor, monster(grantor), 'normal')),
  ] });
  const summoned = valueOf(applyNode(state, normal, catalog));
  const pass = ruleStep(summoned, 'node:pass-normal', { kind: 'pass', window: normalWindow }, { actor: 'opponent' });
  const ready = valueOf(applyNode(summoned, pass, catalog));
  const setup = ruleStep(ready, 'node:setup', { kind: 'procedure', opens }, { clauses: [
    clause('overlay', 'procedure', summon(xyz, field, 'xyz', [{
      card: { instanceId: grantor.instanceId, location: monster(grantor) }, to: material.location }])),
  ] });
  const board = valueOf(applyNode(ready, setup, catalog));
  const source = { instanceId: xyz.instanceId, location: field };
  const first = activation(board, 'manual', source);
  const link = { ...first.lifecycle.link, grantSource: material, effect: grant };
  const processing: ProcessingMode = { mode: 'manual', committedAt: first.id, playerChoice: '効果を与えた素材を取り除きます。',
    evidenceNote: '素材を取り除いた後も、発動した効果を処理します。', evidenceIds: ['qa-20082'], remainingUnknowns: [unconfirmed] };
  const usageTransitions: UsageTransition[] = (['reserve', 'consume'] as const).map(transition => ({
    kind: 'usage', commitment: { linkId: link.id }, effect: grant, transition,
    subject: { player: 'self', scope: 'occurrence', occurrence: host, policyKey: 'once' },
  }));
  const detach = { kind: 'detach', host, material: grantor.instanceId, to: graveyard } as const;
  const node = { ...first, processing, lifecycle: { ...first.lifecycle, link },
    versions: { ...first.versions, definitions: [grant] }, usageTransitions, clauses: [
      { ...clause('detach', 'activation', detach), choices: [{ kind: 'cards' as const, choiceKey: 'material', cards: [grantor.instanceId] }] },
      { ...clause('name', 'activation', { kind: 'declareName', player: 'self', historyKey: 'names', konamiId: grant.konamiId }),
        choices: [{ kind: 'declareName' as const, choiceKey: 'name', konamiId: grant.konamiId }] },
      clause('restrict', 'activation', { kind: 'applyRestriction', restriction: {
        id: 'lock', definition: restriction, startsAt: first.id, source, player: 'self' } }),
    ] };
  const branch: Branch = { id: 'branch:main', revision: '1', context: deck.context, openingId: opening.id,
    tip: setup.id, criticalWindows: [], memo: [], fork: null };
  const entries = { decks: [version], openings: [opening], evidence: catalog.evidence, nodes: [normal, pass, setup].map(saveNode) };
  return { setup, board, catalog, grantor, material, host, detach, node, branch, entries };
}

export function playGrantTip(board: GameState, node: ReturnType<typeof prepareGrant>['node'],
  catalog: ReturnType<typeof grantCatalog>, zone: 'deck' | 'hand') {
  const nodes: HistoryNode[] = [];
  function advance(record: ExecutableNode) {
    const result = applyNode(board, record, catalog, 'commit');
    board = valueOf(result);
    nodes.push(saveNode(record));
  }
  advance(ruleStep(board, `node:pass-${zone}`, { kind: 'pass', window: node.lifecycle.opens }));
  const copy = board.cards.find(card => card.location.zone === zone && card.identity.kind === 'known'
    && card.identity.konamiId === grant.konamiId)!;
  const link = node.lifecycle.link;
  const resolve = step(board, `node:resolve-${zone}`, { kind: 'resolve', chainId: link.chainId, linkId: link.id },
    { clauses: [clause('recruit', 'resolution', summon(copy, monster(copy, 1), 'special'))] });
  advance({ ...resolve, versions: node.versions });
  const tip: NodeId = `node:close-${zone}`;
  advance(ruleStep(board, tip, { kind: 'closeChain', chainId: link.chainId,
    opens: { kind: 'afterChain', id: `window:close-${zone}`, chainId: link.chainId } }));
  return { state: board, nodes, tip, copy };
}
