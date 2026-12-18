import { expect, it, vi } from 'vitest';
import { editLibraryRoute, encodeLibrary, readLibrary, recordKey } from '../../src/library';
import {
  answerMoveDraft, commitBookAction, commitBookDraft, commitDecisionFork, commitDecisionForkDraft,
  getBookRevision, listBookChoices, listBookResponsePoints, prepareActionEdit, previewActionEdit,
  publishActionEdit, recordBookLanding,
  startActionEdit, startChoiceForkDraft, startDecisionFork, startWindowForkDraft, type BookEditor,
  type RouteSession,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, rat } from '../fixtures/routes/zoodiacScenario';
import { confirm, inspectAction } from '../moves/chainScene';
import { drive, select } from '../moves/draftScene';
import { instance } from '../moves/routeChoices';
import { scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { openFixtureBook, playBook } from '../moves/windowForkScene';
import { roundTrip } from './roundTrip';

const refused = { ok: false, diagnostic: { code: 'route-edit-unavailable' } };
const draftRefused = { kind: 'refusal', diagnostic: refused.diagnostic };

function checkDamagedDraft(editor: BookEditor, check: (book: BookEditor['book']) => void) {
  const { records, id } = roundTrip(editor.book, editor.session.catalog);
  const key = recordKey('node', id, editor.session.nodes[0].executable.id);
  const damaged = JSON.parse(records[key]);
  delete damaged.value.historical;
  const original = JSON.stringify(damaged);
  const loaded = readLibrary({ ...records, [key]: original });
  const book = loaded.routes[0].book;
  const before = structuredClone(book);
  check(book);
  expect(book).toEqual(before);
  expect(valueOf(encodeLibrary(loaded))[key]).toBe(original);
}

it('refuses to preview or publish staged corrections and decisions after damage is detected', () => {
  const first = fromSession(scene());
  const source = first.session.opening.hand[2].card.instanceId;
  const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
  const editor = playBook(first, set, { source, slot: 0 });
  const edit = valueOf(startActionEdit(editor, 0, 'replace'));
  const fork = valueOf(startDecisionFork(editor, 0));
  const { draft } = inspectAction(edit.session, set, question => {
    if (question.kind === 'source') return select(source);
    if (question.kind === 'slot') return select('spellTrap/self/1');
  });
  const changed = confirm(edit.session, draft);
  const decision = confirm(fork.session, draft);
  const preview = valueOf(prepareActionEdit(edit, changed));
  expect(commitDecisionFork(fork, decision).ok).toBe(true);
  checkDamagedDraft(editor, book => {
    expect(previewActionEdit({ ...edit, book }, draft)).toMatchObject(draftRefused);
    expect(prepareActionEdit({ ...edit, book }, changed)).toMatchObject(refused);
    expect(publishActionEdit(book, preview)).toMatchObject(refused);
    expect(commitDecisionFork({ ...fork, book }, decision)).toMatchObject(refused);
    expect(commitDecisionForkDraft({ ...fork, book }, draft)).toMatchObject(draftRefused);
  });
});

it('refuses to commit a window or choice draft prepared before damage was detected', () => {
  const editor = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const [point] = valueOf(listBookResponsePoints(editor));
  const window = valueOf(startWindowForkDraft(editor, point, []));
  const response = inspectAction(window.editor.session, window.draft.request, question => {
    if (question.kind === 'declareName') return { kind: 'name', konamiId: 12950 };
  });
  const [search] = valueOf(listBookChoices(editor, 'node:resolve-search'));
  const choice = valueOf(startChoiceForkDraft(editor, search));
  const selected = instance(editor.session, rat, 3);
  const alternative = drive(choice.editor.session, answerMoveDraft(choice.draft, select(selected)));
  for (const [staged, draft] of [[window.editor, response.draft], [choice.editor, alternative.draft]] as const) {
    expect(commitBookDraft(staged, draft).kind).toBe('complete');
    checkDamagedDraft(staged, book => {
      expect(commitBookDraft({ ...staged, book }, draft)).toMatchObject(draftRefused);
      expect(commitBookDraft(staged, draft, undefined, book)).toMatchObject(draftRefused);
    });
  }
});

it('refuses an unchanged choice-prefix editor before composing or replacing the nine-action baseline', () => {
  const parent = openFixtureBook(buildZoodiacSuenRoute(), catalog);
  const [point] = valueOf(listBookChoices(parent, 'node:resolve-send'));
  const { editor, draft } = valueOf(startChoiceForkDraft(parent, point));
  const selected = instance(parent.session, rat, 2);
  const alternative = drive(editor.session, answerMoveDraft(draft, select(selected)));
  const compose = vi.fn((session: RouteSession) => ({
    ok: true as const, value: confirm(session, alternative.draft),
  }));
  expect(parent.session.actions).toHaveLength(9);
  expect(editor.session.actions).toHaveLength(3);
  const prepared = commitBookDraft(editor, alternative.draft);
  if (prepared.kind !== 'complete') throw Error(prepared.kind);
  const { id, records } = roundTrip(parent.book, catalog);
  const key = recordKey('node', id, 'node:close-search');
  const row = JSON.parse(records[key]);
  row.value.historical = null;
  const damaged = { ...records, [key]: JSON.stringify(row) };
  const library = readLibrary(damaged);
  const [route] = library.routes;
  const before = structuredClone(route.book);
  const stale = structuredClone(editor.book);
  expect(commitBookAction(editor, compose, route.book)).toMatchObject(refused);
  expect(commitBookDraft(editor, alternative.draft, undefined, route.book)).toMatchObject(draftRefused);
  expect(recordBookLanding(parent, route.book)).toMatchObject(refused);
  expect(editLibraryRoute(route, current => {
    const changed = commitBookAction(editor, compose);
    if (!changed.ok) return changed;
    return { ok: true, value: { ...current, book: changed.value.book } };
  })).toMatchObject(refused);
  expect(compose).not.toHaveBeenCalled();
  expect(encodeLibrary({ ...library, routes: [{ ...route, book: prepared.editor.book }] }))
    .toMatchObject(refused);
  expect(editor.book).toEqual(stale);
  expect(route.book.saveRevision).toBe(before.saveRevision);
  expect(route.book).toEqual(before);
  expect(valueOf(getBookRevision(route.book, parent.ref)).actions).toHaveLength(9);
  expect(valueOf(encodeLibrary(library))).toEqual(damaged);
});
