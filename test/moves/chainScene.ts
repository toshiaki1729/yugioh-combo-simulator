import { expect } from 'vitest';
import { answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft,
  type DraftAnswer, type DraftQuestion, type DraftRequest, type MoveDraft,
  type RouteSession } from '../../src/moves';
import { select } from './draftScene';

export function inspectAction(route: RouteSession, request: DraftRequest,
  answer: (q: DraftQuestion) => DraftAnswer | undefined = () => undefined) {
  let draft = startMoveDraft(request);
  const questions: DraftQuestion[] = [];
  while (true) {
    const read = readMoveDraft(route, draft);
    if (read.kind !== 'question') return { read, draft, questions };
    const question = read.question;
    questions.push(question);
    const choice = answer(question)
      ?? (question.kind === 'clauseStatus' ? select('apply') : undefined)
      ?? (question.kind === 'effect' ? select(question.candidates[0].id) : undefined);
    if (!choice) throw Error('Missing answer for ' + JSON.stringify(question));
    draft = answerMoveDraft(draft, choice);
  }
}

export function confirm(route: RouteSession, draft: MoveDraft) {
  const result = commitMoveDraft(route, draft);
  if (result.kind !== 'complete') {
    throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.question));
  }
  return result.session;
}

export function orderTriggers(route: RouteSession,
  action: { read: ReturnType<typeof readMoveDraft>; draft: MoveDraft }, ...sources: string[]) {
  const { read, draft } = action;
  const question = read.kind === 'question' ? read.question : read.kind === 'complete' && read.optionalQuestion;
  if (!question) throw Error('Expected trigger review');
  expect(question.kind).toBe('triggerOrder');
  const ids = sources.map(source => question.candidates.find(candidate =>
    candidate.card?.instanceId === source)!.id);
  return confirm(route, answerMoveDraft(draft, select(...ids)));
}

export function requestOtherTriggers(route: RouteSession, action: ReturnType<typeof inspectAction>) {
  const draft = answerMoveDraft(action.draft, select('other-triggers'));
  const read = readMoveDraft(route, draft);
  if (read.kind !== 'question') throw Error('Expected expanded trigger order');
  return { ...action, draft, read };
}
