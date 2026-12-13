import type { ClauseAction, EffectClause, EffectDefinition, EffectReference, ExecutableNode,
  LocatedCard, Selector } from '../../src/core';
import { applyNode, CURRENT_EVALUATOR_VERSION } from '../../src/core';
import { answerMoveDraft, readMoveDraft, startMoveDraft, type DraftAnswer, type DraftCompletion,
  type DraftQuestion, type MoveDraft, type NameSearch, type RouteSession } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from './scene';

export const deck: Selector = { side: 'actor', zones: ['deck'] };
export const hand: Selector = { side: 'actor', zones: ['hand'] };
export const selectorChoice = (key: string, selector: Selector, maximum = 1) =>
  ({ kind: 'cards' as const, key, selector, minimum: 1, maximum });
export function clause(key: string, action: ClauseAction, rest: Partial<Omit<EffectClause, 'capability'>> = {}): EffectClause {
  return { key, action, capability: 'supported', phase: 'activation', isMandatory: true, choices: [],
    evidenceId: 'evidence', ...rest };
}
export function definition(clauses: EffectClause[], extra: Partial<EffectDefinition> = {}): EffectDefinition {
  return { konamiId: 90001, effectKey: 'ability', revision: '1', printedLabel: '①', domain: 'monster',
    timing: { opportunity: 'open', phases: ['main1'] }, clauses, conditions: [], usage: [],
    evidenceIds: [], ...extra,
    activationContract: extra.activationContract ?? (['continuous', 'procedure'].includes(
      extra.timing?.opportunity as string) ? undefined : {
      obligation: 'optional', requirement: { kind: 'none' }, evidenceIds: ['evidence'],
    }),
  };
}
export function withEffects(session: RouteSession, ...effects: EffectDefinition[]): RouteSession {
  const evidence = session.catalog.evidence.some(row => row.id === 'evidence')
    ? session.catalog.evidence : [...session.catalog.evidence, {
      id: 'evidence', kind: 'application' as const, url: 'urn:test:draft-activation',
      context: session.deck.context, premises: [], isUnconfirmed: false, derivedFrom: [], sourceRevision: '1',
    }];
  return { ...session, catalog: { evidence, cards: session.catalog.cards.map(card =>
    ({ ...card, effects: effects.filter(effect => effect.konamiId === card.konamiId) })) } };
}
export const select = (...ids: string[]): DraftAnswer => ({ kind: 'select', ids });
export const activating = (session: RouteSession) => startMoveDraft({ kind: 'activation',
  source: session.state.cards[0].instanceId });
export const resolving = () => startMoveDraft({ kind: 'resolution' });

export function question(session: RouteSession, draft: MoveDraft, search?: NameSearch) {
  const step = readMoveDraft(session, draft, search);
  if (step.kind !== 'question') throw Error(JSON.stringify(step.kind === 'refusal' ? step.diagnostic : step.kind));
  return step.question;
}
export function drive(session: RouteSession, draft: MoveDraft,
  respond: (question: DraftQuestion) => DraftAnswer | undefined = () => undefined, search?: NameSearch) {
  const questions: DraftQuestion[] = [];
  while (true) {
    const step = readMoveDraft(session, draft, search);
    if (step.kind === 'refusal') throw Error(JSON.stringify(step.diagnostic));
    if (step.kind === 'complete') return { ...step, questions };
    const prompt = step.question;
    questions.push(prompt);
    const answer = respond(prompt) ?? (prompt.kind === 'effect' ? select(prompt.candidates[0].id) : undefined)
      ?? (prompt.kind === 'clauseStatus' ? select('apply') : undefined);
    if (!answer) throw Error('Missing answer for ' + JSON.stringify(prompt));
    draft = answerMoveDraft(draft, answer);
  }
}
export function effectResult(value: DraftCompletion) {
  if (value.kind !== 'clauses') throw Error('Expected effect preview');
  return value;
}

export function commitPhase(session: RouteSession, preview: ReturnType<typeof effectResult>) {
  const { link, nodeId: id, actor, phase, clauses, effect } = preview;
  const parentId = session.state.history?.at(-1)?.nodeId ?? null;
  const versions = { evaluator: CURRENT_EVALUATOR_VERSION, rules: '1', definitions: [effect] };
  const node: ExecutableNode = { id, actor, parentId, phase: 'main1', versions, clauses,
    usageTransitions: [], premises: [], memo: [], processing: { mode: 'automatic' },
    lifecycle: phase === 'activation' ? { kind: 'activate', link,
      ...(session.state.window && { respondsTo: session.state.window }),
      opens: { kind: 'link', id: 'window:draft', linkId: link.id, chainId: link.chainId } }
      : { kind: 'resolve', chainId: link.chainId, linkId: link.id } };
  const applied = applyNode(session.state, node, session.catalog, 'commit');
  if (!applied.ok) throw Error(JSON.stringify(applied.diagnostic));
  if (phase === 'resolution') return { ...session, state: applied.value, counter: preview.counter };
  const passed = applyNode(applied.value, { ...node, id: 'node:test-pass', parentId: id, clauses: [],
    versions: { ...versions, definitions: [] }, lifecycle: { kind: 'pass', window: applied.value.window! } },
    session.catalog, 'commit');
  return { ...session, state: valueOf(passed), counter: preview.counter };
}

export function pending(clauses: EffectClause[], session = scene()) {
  const def = definition(clauses.map(c => ({ ...c, phase: 'resolution' })), {
    timing: { phases: ['main1'], opportunity: session.state.window ? 'response' : 'open' } });
  const start = withEffects(session, def);
  return commitPhase(start, effectResult(drive(start, activating(start)).result));
}
export function reference(effect: EffectDefinition): EffectReference {
  const { konamiId, effectKey, domain, revision, printedLabel } = effect;
  return { konamiId, effectKey, domain, revision, printedLabel };
}
export function at({ instanceId, location }: LocatedCard) { return { instanceId, location }; }
