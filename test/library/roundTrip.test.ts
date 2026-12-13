import { expect, it } from 'vitest';
import { readLibrary, recordKey, viewSavedRevision } from '../../src/library';
import { branchKey, matchesRecord, replayBranch } from '../../src/core';
import {
  BASELINE_BRANCH_ID, commitDecisionForkDraft, compareBookBranch, createRouteBook, getBookArchive,
  getBookRevision, listBookDecisions, openBookBranch, prepareActionEdit, publishActionEdit,
  startActionEdit, startBookFork, startDecisionFork, viewBookRevision,
} from '../../src/moves';
import { readSaved, valueOf } from '../core/helpers/branchRoute';
import { runVidrium } from '../fixtures/trials/vidrium';
import { inspectAction } from '../moves/chainScene';
import { select } from '../moves/draftScene';
import { play } from '../moves/routeChoices';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { activateResponse, playBook } from '../moves/windowForkScene';
import { makeAnnotatedMedius } from './medius';
import { roundTrip } from './roundTrip';

it('round-trips the four Medius branches with goals, annotations, an assumption and an opponent draw', () => {
  const original = makeAnnotatedMedius();
  const { children } = original;
  const { book, catalog, text, records } = roundTrip(original.book, original.catalog);
  const previous = valueOf(getBookArchive(original.book));
  const archive = valueOf(getBookArchive(book));
  expect(matchesRecord(archive, previous)).toBe(true);
  expect(archive).toStrictEqual(previous);
  const read = readSaved(archive);
  for (const branch of archive.branches) {
    if (book.heads[branch.id] !== branch.revision) continue;
    const originalEditor = valueOf(openBookBranch(original.book, branch.id, original.catalog, () => undefined));
    expect(valueOf(replayBranch(read, branch, catalog)).state).toEqual(originalEditor.session.state);
  }
  const sizes = Object.entries(records).map(([id, raw]) =>
    ({ id, kind: JSON.parse(raw).kind, bytes: Buffer.byteLength(raw) }));
  const largest = sizes.sort((left, right) => right.bytes - left.bytes)[0];
  expect(sizes.filter(row => row.kind === 'node')).toHaveLength(Object.keys(book.nodes).length);
  console.info('Medius export UTF-8 bytes', Buffer.byteLength(text), 'largest record', largest);
  expect(Object.keys(book.heads)).toHaveLength(4);
  expect(book.goals.history).toHaveLength(2);
  const reply = valueOf(getBookRevision(book, children[2].id));
  expect(reply.branch.previousRevision).toBeDefined();
  expect(reply.landingFacts?.evaluation?.revision).toBe(book.goals.history[0].revision);
  expect(reply.branch.criticalWindows).toHaveLength(1);
  expect(reply.landing?.opponentDrawCount).toBe(1);
  expect(reply.landing?.interruptionDetails).toEqual(['  除去か無効のどちらか1回\r\n  二行目  \n']);
  expect(book.nodes[reply.branch.tip!].executable.premises).toMatchObject([{ kind: 'assumeDeckIdentity' }]);
}, 15000);

it('retains the recorded manual label only on the landed revision when the shared tip loses its executable', () => {
  const { book, children, catalog } = makeAnnotatedMedius();
  const source = children[2].id;
  const editor = valueOf(openBookBranch(book, source, catalog, () => undefined));
  const tip = valueOf(getBookRevision(book, source)).branch.tip!;
  const child = valueOf(startBookFork(book, source, {
    kind: 'window', nodeId: tip, windowId: editor.session.state.window!.id,
  }, catalog, () => undefined));
  const saved = roundTrip(child.book, catalog);
  const key = recordKey('node', saved.id, tip);
  const node = JSON.parse(saved.records[key]);
  node.value.executable = null;
  const [route] = readLibrary({ ...saved.records, [key]: JSON.stringify(node) }).routes;
  for (const target of [source, child.ref.id]) {
    const recorded = valueOf(viewBookRevision(child.book, target));
    const view = valueOf(viewSavedRevision(route, target));
    expect(view.landing).toEqual(recorded.landing);
    expect(valueOf(view.actions.at(-1)!.at(-1)!)).toEqual(recorded.actions.at(-1)!.at(-1));
  }
  expect(valueOf(viewBookRevision(route.book, source)).actions.at(-1)!.at(-1)!.labels)
    .toContain('手動処理を含む');
  expect(valueOf(viewBookRevision(route.book, child.ref)).landing).toBeUndefined();
});

it('retains the opening before a core archive exists', () => {
  const { deck, opening, catalog, getCard, state } = scene();
  const { book, catalog: saved } = roundTrip(valueOf(createRouteBook(deck, opening, catalog)), catalog);
  expect(getBookArchive(book)).toMatchObject({ ok: false, diagnostic: { code: 'empty-route' } });
  expect(valueOf(openBookBranch(book, BASELINE_BRANCH_ID, saved, getCard)).session.state).toEqual(state);
});

it('resumes a draft-created decision fork and its original placement independently', () => {
  const start = fromSession(scene());
  const { opening, catalog, getCard } = start.session;
  const source = opening.hand[2].card.instanceId;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const parent = playBook(start, set, { source, slot: 0 });
  const fork = valueOf(startDecisionFork(parent, 0));
  const { draft } = inspectAction(fork.session, set, question => {
    if (question.kind === 'source') return select(source);
    if (question.kind === 'slot') return select('spellTrap/self/1');
  });
  const result = commitDecisionForkDraft(fork, draft);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const saved = roundTrip(result.editor.book, catalog);
  for (const editor of [parent, result.editor]) {
    const reopened = valueOf(openBookBranch(saved.book, editor.ref.id, saved.catalog, getCard));
    expect(reopened.session.state).toEqual(editor.session.state);
  }
});

it('retains forkReviews and the earlier branch when a correction removes its window', () => {
  const start = fromSession(scene());
  const { opening, catalog, getCard } = start.session;
  const source = opening.hand[2].card.instanceId;
  const active = playBook(start, { kind: 'manualActivation', source,
    description: { domain: 'spellTrap', activation: 'sendToGraveyard' } }, { slot: 0 });
  const child = activateResponse(active, active.session.nodes[0].executable.id, 90001, question => {
    if (question.kind === 'effect') return select('manual');
    if (question.kind === 'manualClause') return select('finish');
    if (question.kind === 'manualNotes') return { kind: 'notes', notes: {
      playerChoice: '手札から発動しました。', evidenceNote: '処理を確認しました。' } };
  });
  const parent = valueOf(openBookBranch(child.book, BASELINE_BRANCH_ID, catalog, getCard));
  const edit = valueOf(startActionEdit(parent, 0, 'replace'));
  const set = play(edit.session, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 0 });
  const plan = valueOf(prepareActionEdit(edit, set));
  const { book: saved } = roundTrip(valueOf(publishActionEdit(child.book, plan)), catalog);
  expect(saved.forkReviews?.[branchKey(child.ref)]).toEqual(parent.ref);
  expect(valueOf(openBookBranch(saved, child.ref.id, catalog, getCard)).session.state).toEqual(child.session.state);
});

it('retains action and trigger-order forks with their non-baseline comparison parent', () => {
  const { reverse, field } = runVidrium();
  const { book, catalog } = roundTrip(reverse.book, reverse.session.catalog);
  expect(valueOf(getBookRevision(book, field.ref)).branch.fork).toMatchObject({ kind: 'decision', decision: 'action' });
  expect(valueOf(getBookRevision(book, reverse.ref)).branch.fork).toMatchObject({ kind: 'decision', decision: 'triggerOrder' });
  const parent = valueOf(compareBookBranch(book, reverse.ref, 'parent'));
  expect(parent.baseline).toEqual({ ...field.ref, tip: field.session.nodes.at(-1)!.executable.id });
  const restored = valueOf(openBookBranch(book, reverse.ref.id, catalog, reverse.session.getCard));
  expect(listBookDecisions(restored)).toEqual(listBookDecisions(reverse));
  expect(restored.session.state).toEqual(reverse.session.state);
}, 15000);
