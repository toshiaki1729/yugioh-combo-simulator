import { checkReservedInstance, findEffectDefinition, type ChainLink, type GameState,
  type LocatedCard, type Player } from '../core';
import { walkClauses } from './clauseDraft';
import { cardCandidate, draftProblem, locate, pick, stopDraft } from './draftQuestions';
import type { DraftAnswer, DraftCompletion, DraftFrame, DraftRequest, MoveDraft, NameSearch,
  Walk } from './draftTypes';
import { listDraftEffects, pinEffect, type EffectFrame } from './effectCandidates';
import { walkProcedure } from './procedureDraft';
import { createStepSequence, type RouteSession, type StepContext } from './routeSession';

function hasController(card: GameState['cards'][number], actor: Player) {
  if ('controller' in card.location) return card.location.controller === actor;
  if ('player' in card.location) return card.location.player === actor;
  return card.owner === actor;
}

type Activation = Extract<DraftRequest, { kind: 'activation' }>;
type Resolution = Extract<DraftRequest, { kind: 'resolution' }>;

function* selectActivation(frame: DraftFrame, request: Activation, step: StepContext) {
  const actor = request.actor ?? 'self';
  const cards = frame.state.cards.filter(card => hasController(card, actor));
  let source: LocatedCard;
  if (request.source) {
    const card = cards.find(item => item.instanceId === request.source);
    if (!card) return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
    source = locate(card);
  } else {
    const [chosen] = yield* pick(frame, 'source', cards.map(card => cardCandidate(frame, card)));
    source = chosen.card;
  }
  frame.legend = { source };
  if (source.location.zone === 'hand') {
    const issue = checkReservedInstance(frame.state, source.instanceId, [], 'reserved-hand-choice');
    if (issue) return yield* stopDraft(issue.diagnostic);
  }
  const effects = listDraftEffects(frame.session, source, actor);
  const [chosen] = yield* pick(frame, 'effect', effects);
  const chain = frame.state.chain;
  const link: ChainLink = { actor, source, committedAt: step.id, id: step.nextId('link'),
    chainId: chain?.id ?? step.nextId('chain'), number: (chain?.links.length ?? 0) + 1,
    effect: chosen.effect, ...(chosen.grantSource && { grantSource: chosen.grantSource }) };
  return { effect: chosen.definition, link, pending: undefined };
}

function* readResolution(frame: DraftFrame, request: Resolution) {
  const pending = frame.state.chain?.links.filter(row => row.status !== 'resolved').at(-1);
  if (!pending || (request.linkId && pending.link.id !== request.linkId)) {
    return yield* stopDraft(draftProblem(frame, 'draft-link-missing'));
  }
  const { link } = pending;
  const effect = findEffectDefinition(frame.session.catalog, link.effect);
  if (!effect) return yield* stopDraft(draftProblem(frame, 'draft-definition-missing'));
  return { effect, link, pending };
}

function* walkMove(frame: DraftFrame, request: DraftRequest): Walk<DraftCompletion> {
  if (request.kind === 'procedure') return yield* walkProcedure(frame, request.procedure);
  const phase = request.kind;
  const sequence = createStepSequence(frame.session.counter);
  const step = sequence.nextStep(frame.state);
  const { effect, link, pending } = phase === 'activation'
    ? yield* selectActivation(frame, request, step) : yield* readResolution(frame, request);
  const { actor, source, grantSource } = link;
  const activation = pending?.activationChoices?.filter(row => !row.effect
    || findEffectDefinition(frame.session.catalog, row.effect) === effect) ?? [];
  const effectFrame: EffectFrame = Object.assign(frame, { effect, link, phase, source, actor, step,
    activation, choices: activation.flatMap(row => row.choices), preceding: [] });
  const clauses = yield* walkClauses(effectFrame, pending);
  return { kind: 'clauses', source, effect: pinEffect(effect), grantSource,
    actor, phase, clauses, nodeId: step.id, counter: sequence.counter, link };
}

/** 盤面を変更せず、入力する手の種類を決める。 */
export function startMoveDraft(request: DraftRequest): MoveDraft {
  return { request, answers: [] };
}

/** 回答を末尾に一つ追加する。検証結果は readMoveDraft で返す。 */
export function answerMoveDraft(draft: MoveDraft, answer: DraftAnswer): MoveDraft {
  return { ...draft, answers: [...draft.answers, answer] };
}

/** 応答を一つ戻し、変更後は後続の質問を組み立て直す。 */
export function backMoveDraft(draft: MoveDraft): MoveDraft {
  return { ...draft, answers: draft.answers.slice(0, -1) };
}

/** 確定前の入力を閉じる。 */
export function cancelMoveDraft(_draft: MoveDraft): null {
  return null;
}

/** 同じ盤面と回答列から、次の質問・診断・完成したプレビューを再現する。 */
export function readMoveDraft(session: RouteSession, draft: MoveDraft, searchCards?: NameSearch) {
  const frame: DraftFrame = { session, state: session.state, operations: [], legend: {},
    searchCards };
  const walk = walkMove(frame, draft.request);
  let step = walk.next();
  let index = 0;
  while (!step.done && !('code' in step.value) && index < draft.answers.length) {
    step = walk.next(draft.answers[index++]);
  }
  const preview = { state: frame.state, operations: frame.operations };
  if (!step.done) {
    if ('code' in step.value) {
      return { kind: 'refusal', diagnostic: step.value, draft, preview } as const;
    }
    return { kind: 'question', question: step.value, draft, preview } as const;
  }
  if (index !== draft.answers.length) {
    const diagnostic = draftProblem(frame, 'draft-answer-invalid');
    return { kind: 'refusal', diagnostic, draft, preview } as const;
  }
  return { kind: 'complete', result: step.value, draft, preview } as const;
}
