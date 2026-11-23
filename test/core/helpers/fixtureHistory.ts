import {
  applyNode, CURRENT_EVALUATOR_VERSION, type Catalog, type ChainLink, type ClauseOutcome, type EffectReference,
  type ExecutableNode, type GameState, type HistoryNode, type LocatedCard, type NodeId,
  type ProcessingMode, type UsageSubject,
} from '../../../src/core';
import { locateCard, recordNode, recordUse } from '../../fixtures/routes/records';

type Step = Omit<Parameters<typeof recordNode>[0], 'parentId' | 'evidenceIds' | 'processing'>;
type ManualNotes = Omit<Extract<ProcessingMode, { mode: 'manual' }>, 'mode' | 'committedAt' | 'manualClauses'>;

export function createFixtureHistory(initial: GameState, catalog: Catalog, nodes: HistoryNode[],
  scenarioEvidenceId: string) {
  let state = initial;

  function commit(step: Step, notes?: ManualNotes) {
    const entry = recordNode({ ...step, parentId: state.history?.at(-1)?.nodeId ?? null,
      evidenceIds: [scenarioEvidenceId] });
    const versions = { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions: step.definitions ?? [] };
    const input = { ...entry.executable, versions };
    let result = applyNode(state, input, catalog, 'commit');
    if (!result.ok && result.diagnostic.code === 'manual-required' && notes) {
      result = applyNode(state, { ...input, processing: { mode: 'manual', committedAt: step.id, ...notes } },
        catalog, 'commit');
    }
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostic));
    state = result.value;
    const judgment = result.judgment ?? entry.historical.judgment;
    const processing = result.executable.processing;
    nodes.push({ executable: result.executable, historical: { ...entry.historical, versions,
      judgment: { ...judgment, origin: processing.mode === 'manual' ? 'manual' : 'recorded',
        evidenceIds: [...new Set([scenarioEvidenceId, ...judgment.evidenceIds])] } } });
  }

  function activate(name: string, source: LocatedCard, effect: EffectReference, summary: string,
    options: { grantSource?: LocatedCard; clauses?: ClauseOutcome[]; usage?: UsageSubject;
      premises?: ExecutableNode['premises']; actor?: ChainLink['actor']; manualNotes?: ManualNotes } = {}) {
    const id: NodeId = `node:${name}`;
    const actor = options.actor ?? 'self';
    const chainId = state.chain?.id ?? `chain:${name}`;
    const link: ChainLink = { id: `link:${name}`, chainId, number: (state.chain?.links.length ?? 0) + 1,
      source: locateCard(source.instanceId, source.location), effect, committedAt: id, actor,
      ...(options.grantSource && { grantSource: options.grantSource }) };
    const opens = { kind: 'link', chainId, linkId: link.id, id: `window:${name}` } as const;
    commit({ id, actor, summary, lifecycle: { kind: 'activate', link, opens,
      ...(state.window && { respondsTo: state.window }) }, clauses: options.clauses, definitions: [effect],
      usageTransitions: options.usage && recordUse(options.usage, effect, link.id), premises: options.premises },
    options.manualNotes);
    return { kind: 'window', nodeId: id, windowId: opens.id } as const;
  }

  function pass(name: string, memo?: Step['memo']) {
    const actor = state.chain?.links.at(-1)?.link.actor ?? 'opponent';
    commit({ id: `node:pass-${name}`, actor, memo, summary: '両者が応答を終えました。',
      lifecycle: { kind: 'pass', window: state.window! } });
  }

  function resolve(name: string, clauses: ClauseOutcome[], summary: string, memo?: Step['memo']) {
    const link = state.chain!.links.filter(entry => entry.status !== 'resolved').at(-1)!.link;
    commit({ id: `node:resolve-${name}`, actor: link.actor, summary, definitions: [link.effect], clauses, memo,
      lifecycle: { kind: 'resolve', chainId: link.chainId, linkId: link.id } });
  }

  function close(name: string) {
    const chainId = state.chain!.id;
    commit({ id: `node:close-${name}`, summary: 'チェーンの処理が終わりました。',
      lifecycle: { kind: 'closeChain', chainId, opens: { kind: 'afterChain', chainId, id: `window:after-${name}` } } });
  }

  return { get state() { return state; }, commit, activate, pass, resolve, close };
}
