import { expect } from 'vitest';
import { branchKey, type Catalog, type RouteArchive } from '../../src/core';
import { BASELINE_BRANCH_ID, commitBookAction, commitBookDraft, createRouteBook, getBookArchive, getBoardCardName,
  listBookResponsePoints, openBookBranch, readMoveDraft, recordBookLanding, startWindowForkDraft,
  type BookEditor, type DraftAnswer, type DraftQuestion, type DraftRequest, type MoveDraft,
  type RouteSession } from '../../src/moves';
import { projectLanding, readArchive, replayBranch } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { inspectAction } from './chainScene';
import { play, type Answers } from './routeChoices';
import { select } from './draftScene';

export function openFixtureBook(archive: RouteArchive, catalog: Catalog,
  getCard: RouteSession['getCard'] = () => undefined) {
  const read = valueOf(readArchive(archive));
  const baseline = valueOf(replayBranch(read, archive.index.baseline, catalog));
  const book = valueOf(createRouteBook(archive.decks[0], archive.openings[0], catalog));
  const key = branchKey({ id: BASELINE_BRANCH_ID, revision: '1' });
  const ids = new Set(baseline.path.map(node => node.id));
  const records = archive.nodes.filter(node => ids.has(node.executable.id));
  const groups = [];
  for (let i = 0; i < baseline.path.length;) {
    const start = i++;
    if (baseline.path[start].lifecycle.kind === 'pass') i++;
    if (baseline.path[i]?.lifecycle.kind === 'closeChain') i++;
    groups.push(baseline.path.slice(start, i).map(node => node.id));
  }
  const last = records.find(row => row.executable.id === baseline.branch.tip)!;
  return valueOf(openBookBranch({ ...book, evidence: archive.evidence,
    revisions: { [key]: { ...book.revisions[key], branch: { ...baseline.branch, id: BASELINE_BRANCH_ID },
      actions: groups, landing: last.historical.landing } },
    nodes: Object.fromEntries(records.map(row => [row.executable.id, row])) }, BASELINE_BRANCH_ID, catalog, getCard));
}

export function commitDraft(editor: BookEditor, draft: MoveDraft) {
  const committed = commitBookDraft(editor, draft);
  if (committed.kind !== 'complete') throw Error(JSON.stringify(
    committed.kind === 'refusal' ? committed.diagnostic : committed.question));
  return committed.editor;
}

export function activateResponse(editor: BookEditor, nodeId: string, cid: number,
  answer?: (q: DraftQuestion) => DraftAnswer | undefined,
  premise?: Extract<DraftAnswer, { kind: 'name' }>['premise'],
  getBaseDefinition?: RouteSession['getBaseDefinition']) {
  const point = valueOf(listBookResponsePoints(editor)).find(point => point.nodeId === nodeId)!;
  const fork = valueOf(startWindowForkDraft(editor, point, [], getBaseDefinition));
  const action = inspectAction(fork.editor.session, fork.draft.request, q => {
    if (q.kind === 'declareName' && q.cardGroups) return { kind: 'name', konamiId: cid, premise };
    if (q.kind === 'slot') return select(q.candidates[0].id);
    if (q.kind === 'effect' && !answer) return select(q.candidates[0].id);
    return answer?.(q);
  });
  expect(action.questions.slice(0, 2).map(q => q.kind)).toEqual(['declareName', 'effect']);
  expect(action.questions.some(q => q.kind === 'windowTiming')).toBe(false);
  const activated = commitDraft(fork.editor, action.draft);
  const added = activated.session.nodes.slice(fork.editor.session.nodes.length);
  expect(added).toHaveLength(1);
  expect(added[0].executable.lifecycle).toMatchObject({ kind: 'activate', respondsTo: { id: point.windowId } });
  expect(activated.session.actions.at(-1)!.before).toBe(fork.editor.session.state);
  return activated;
}

export function playBook(editor: BookEditor, request: DraftRequest, answers: Answers = {}) {
  return valueOf(commitBookAction(editor, session => ({ ok: true, value: play(session, request, answers) })));
}

export function checkLanding(editor: BookEditor) {
  const landed = valueOf(recordBookLanding(editor));
  const book = JSON.parse(JSON.stringify(landed.book));
  const archive = valueOf(getBookArchive(book));
  const read = valueOf(readArchive(JSON.parse(JSON.stringify(archive))));
  expect(read.diagnostics).toEqual([]);
  const replay = valueOf(replayBranch(read, landed.ref, editor.session.catalog));
  expect(replay.state).toEqual(landed.session.state);
  const landing = landed.session.nodes.at(-1)!.historical.landing!;
  expect(projectLanding(replay, archive.index.baseline, editor.session.catalog, undefined,
    konamiId => getBoardCardName(editor.session, { kind: 'known', konamiId }))).toEqual(landing);
  expect(valueOf(openBookBranch(book, landed.ref.id, editor.session.catalog, editor.session.getCard)).session.state)
    .toEqual(landed.session.state);
  return landed;
}

export function question(editor: BookEditor, draft: MoveDraft,
  search?: Parameters<typeof readMoveDraft>[2]) {
  const read = readMoveDraft(editor.session, draft, search);
  if (read.kind !== 'question') throw Error(JSON.stringify(read.kind === 'refusal' ? read.diagnostic : read.kind));
  return read.question;
}
