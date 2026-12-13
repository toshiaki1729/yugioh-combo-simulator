import { expect } from 'vitest';
import { applyNode, type ExecutableNode } from '../../src/core';
import {
  answerMoveDraft, commitMoveDraft, readMoveDraft, startMoveDraft,
  type DraftAnswer, type DraftRequest, type MoveDraft, type NameSearch, type RouteSession,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { select } from '../moves/draftScene';

export const auditNotes = {
  playerChoice: 'カードの指示に従って処理します。',
  evidenceNote: 'カード本文を確認しました。',
};

export const finishManual = [select('finish'), { kind: 'notes', notes: auditNotes }] as const;

export function draftWith(request: DraftRequest, ...answers: DraftAnswer[]) {
  return answers.reduce(answerMoveDraft, startMoveDraft(request));
}

export function auditCommit(route: RouteSession, draft: MoveDraft, search?: NameSearch) {
  const after = commitMoveDraft(route, draft, search);
  if (after.kind !== 'complete') {
    throw Error(JSON.stringify(after.kind === 'refusal' ? after.diagnostic : after.question.kind));
  }
  const records = after.session.nodes.slice(route.nodes.length);
  expect(records.length).toBeGreaterThan(0);
  const executed = records.reduce((state, { executable }) =>
    valueOf(applyNode(state, executable, after.session.catalog, 'commit')), route.state);
  expect(executed).toEqual(after.session.state);
  return after.session;
}

export function auditRead(route: RouteSession, draft: MoveDraft, search?: NameSearch) {
  const result = readMoveDraft(route, draft, search);
  if (result.kind !== 'question') {
    throw Error(JSON.stringify(result.kind === 'refusal' ? result.diagnostic : result.kind));
  }
  return result.question;
}

export function auditRefusal(route: RouteSession, draft: MoveDraft, composerCode: string,
  node: ExecutableNode, coreCode: string) {
  const before = structuredClone({ state: route.state, nodes: route.nodes });
  expect(commitMoveDraft(route, draft)).toMatchObject({
    kind: 'refusal', diagnostic: { code: composerCode },
  });
  expect(applyNode(route.state, node, route.catalog, 'commit')).toMatchObject({
    ok: false, diagnostic: { code: coreCode },
  });
  expect({ state: route.state, nodes: route.nodes }).toEqual(before);
}
