import { expect, it } from 'vitest';
import { branchKey, createFieldOccurrenceId, readArchive, replayBranch, startOpening, type DeckVersion } from '../../src/core';
import { BASELINE_BRANCH_ID, createRouteBook, deleteBookBranch, getBookArchive, getBookBranchName, getBookRevision,
  openBookBranch, prepareActionEdit, previewActionEdit, publishActionEdit, recordBookLanding,
  renameBookBranch, startActionEdit, startBookFork, startMoveDraft, undoBookAction, viewBookRevision,
  type BookEditor, type RouteBook } from '../../src/moves';
import { broadbull, catalog as fixtureCatalog, deck, effects, ogre, ram, rat, suen, wildbow } from '../fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { valueOf } from '../core/helpers/branchRoute';
import { drive, select } from './draftScene';
import { inspectAction } from './chainScene';
import { reproduceZoodiac } from './reproduceZoodiac';
import { instance, play } from './routeChoices';
import { scene } from './scene';
import { activateResponse, playBook } from './windowForkScene';
import { updateBookSession } from '../../src/moves/bookEditor';

const synthetic = 91001, spell = 90002, trap = 90003;
const catalog = { ...fixtureCatalog, cards: [...fixtureCatalog.cards,
  { ...fixtureCatalog.cards.find(row => row.konamiId === ram)!, konamiId: synthetic, name: '検証用の十二獣' },
  ...scene().catalog.cards.filter(row => [spell, trap].includes(row.konamiId))] };
if (deck.registration !== 'partial') throw Error('Expected the partial Zoodiac fixture deck');
const addedDeck: DeckVersion = { ...deck, entries: { ...deck.entries,
  main: [...deck.entries.main, ...[synthetic, spell, trap].map(konamiId => ({ konamiId, copies: 1, certainty: 'exact' as const }))] } };
const { opening } = valueOf(startOpening(addedDeck, { id: 's20', method: 'specified', hand: [
  ...[rat, spell, trap].map(konamiId => ({ card: { kind: 'card' as const, konamiId }, use: 'available' as const })),
  ...Array.from({ length: 2 }, () => ({ card: { kind: 'unregistered' as const }, use: 'reserved' as const }))] }));
const open = (book: RouteBook, id = BASELINE_BRANCH_ID) => valueOf(openBookBranch(book, id, catalog, () => undefined));
const revision = (editor: BookEditor) => valueOf(getBookRevision(editor.book, editor.ref));
const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
const resolution = { kind: 'resolution' } as const;

function makeBaseline() {
  const empty = open(valueOf(createRouteBook(addedDeck, opening, catalog)));
  const route = reproduceZoodiac({ ...buildZoodiacSuenRoute(), decks: [addedDeck], openings: [opening] }, 2, catalog);
  return valueOf(recordBookLanding(updateBookSession(empty, route)));
}

function editReply(editor: BookEditor, card: number) {
  const edit = valueOf(startActionEdit(editor, 8, 'replace'));
  const request = { kind: 'windowResponse', branch: edit.ref, windowId: edit.session.state.window!.id,
    warned: [] } as const;
  const response = inspectAction(edit.session, request, q => {
    if (q.kind === 'declareName') return { kind: 'name', konamiId: card };
    if (q.kind === 'targets') return select(instance(edit.session, broadbull));
    if (q.kind === 'slot') return select(q.candidates[0].id);
  });
  const preview = previewActionEdit(edit, response.draft);
  if (preview.kind !== 'preview') throw Error(JSON.stringify(preview));
  return preview.preview;
}

it.each([12950, 13631])('re-enters the identical defined reply %i and reopens its equivalent landing', cid => {
  const baseline = makeBaseline();
  const first = activateResponse(baseline, baseline.session.actions[7].nodeIds.at(-1)!, cid,
    q => q.kind === 'targets' ? select(instance(baseline.session, broadbull)) : undefined);
  const resolved = playBook(first, resolution);
  const closed = playBook(resolved, resolution, { cards: { add: instance(resolved.session, suen) } });
  const oldCard = closed.session.state.cards.find(card => card.owner === 'opponent')!;
  const followUp = playBook(closed, { kind: 'manualProcedure', actor: 'opponent', source: oldCard.instanceId });
  const old = valueOf(recordBookLanding(followUp));
  const preview = editReply(old, cid);
  const book = valueOf(publishActionEdit(old.book, preview));
  const next = valueOf(getBookRevision(book, old.ref.id));
  expect(next.edit!.steps.filter(row => row.status !== 'replayed')).toEqual([]);
  const reopened = open(JSON.parse(JSON.stringify(book)), old.ref.id);
  const newCard = reopened.session.state.cards.find(card => card.owner === 'opponent')!;
  expect(newCard.instanceId).not.toBe(oldCard.instanceId);
  expect(newCard.location).toEqual(oldCard.location);
  expect(reopened.session.nodes.at(-1)!.executable.lifecycle)
    .toMatchObject({ kind: 'procedure', description: { source: { instanceId: newCard.instanceId } } });
  const remapped = new Map<string, string>([[newCard.instanceId, oldCard.instanceId]]);
  for (const step of next.edit!.steps) {
    const before = old.book.nodes[step.previousNodeId!].executable;
    const after = book.nodes[step.nodeId].executable;
    remapped.set(after.id, before.id);
    if (after.lifecycle.kind === 'activate' && before.lifecycle.kind === 'activate') {
      remapped.set(after.lifecycle.link.id, before.lifecycle.link.id);
      remapped.set(createFieldOccurrenceId(after.id, 0, newCard.instanceId),
        createFieldOccurrenceId(before.id, 0, oldCard.instanceId));
    }
  }
  expect(JSON.parse(JSON.stringify(next.landing, (_, value) => remapped.get(value) ?? value)))
    .toEqual(revision(old).landing);
});

it('names a changed defined reply in the preview and current head, retains its former child, and preserves a custom name', () => {
  const baseline = makeBaseline();
  const first = activateResponse(baseline, baseline.session.actions[7].nodeIds.at(-1)!, 12950);
  const firstNode = first.session.nodes.at(-1)!.executable;
  if (firstNode.lifecycle.kind !== 'activate') throw Error('Expected activation');
  const child = activateResponse(first, firstNode.id, 13631,
    q => q.kind === 'targets' ? select(instance(first.session, broadbull)) : undefined);
  for (const custom of ['', '応手 A']) {
    const old = open(valueOf(renameBookBranch(child.book, first.ref.id, custom)), first.ref.id);
    const preview = editReply(old, ogre);
    const book = valueOf(publishActionEdit(old.book, preview));
    const changed = open(book, old.ref.id);
    const name = revision(old).derivedName!.replace('灰流うらら', '幽鬼うさぎ');
    expect(revision(changed).derivedName).toBe(name);
    expect(preview.revised.map(row => row.name)).toEqual([custom || name]);
    expect(getBookBranchName(revision(changed))).toBe(custom || name);
    expect(changed.session.state.chain?.links.at(-1)?.link.effect)
      .toMatchObject({ konamiId: ogre, effectKey: effects.ogre.effectKey, domain: 'monster' });
    expect(preview.retained.map(row => row.id)).toEqual([child.ref.id]);
    expect(book.forkReviews?.[branchKey(child.ref)]).toEqual(old.ref);
    expect(open(book, child.ref.id).session.state).toEqual(child.session.state);
  }
});

it('drops the derived name when the revised fork has no opponent reply', () => {
  const baseline = makeBaseline();
  const old = activateResponse(baseline, baseline.session.actions[7].nodeIds.at(-1)!, 12950);
  const edit = valueOf(startActionEdit(old, 8, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, resolution,
    { cards: { add: instance(edit.session, suen) } })));
  const changed = open(valueOf(publishActionEdit(old.book, preview)), old.ref.id);
  expect(revision(changed).derivedName).toBeUndefined();
  expect(preview.revised.map(row => row.name)).toEqual(['枝']);
});

it('S20 corrects Ratpier’s grouped resolution across two Broadbull forks, then inserts a Set on one reply', () => {
  const baseline = makeBaseline();
  const earlyReply = activateResponse(baseline, baseline.session.actions[1].nodeIds.at(-1)!, 12950);
  const early = playBook(playBook(earlyReply, resolution), resolution);
  const reply = (book: RouteBook) => {
    let editor = activateResponse(open(book), baseline.session.actions[7].nodeIds.at(-1)!, 12950);
    editor = playBook(playBook(editor, resolution), resolution);
    return playBook(editor, set, { source: instance(editor.session, trap), slot: 1 });
  };
  const first = reply(early.book);
  const second = reply(first.book);
  const book = valueOf(renameBookBranch(second.book, first.ref.id, '応手 A'));
  const parent = open(book);
  const edit = valueOf(startActionEdit(parent, 2, 'replace'));
  expect(edit.session.state).toEqual(parent.session.actions[2].before);
  expect(edit.target.map(id => book.nodes[id].executable.lifecycle.kind)).toEqual(['pass', 'resolve', 'closeChain']);
  const changed = instance(edit.session, synthetic);
  const draft = drive(edit.session, startMoveDraft(resolution), q =>
    q.kind === 'cards' ? select(changed) : undefined);
  const result = previewActionEdit(edit, draft.draft);
  if (result.kind !== 'preview') throw Error(JSON.stringify(result));
  const { preview } = result;
  expect(preview.revised.map(row => row.id)).toEqual([baseline.ref.id, first.ref.id, second.ref.id]);
  expect(preview.revised.map(row => row.name)).toContain('応手 A');
  expect(preview.retained).toEqual([]);
  const corrected = valueOf(publishActionEdit(book, preview));
  expect(corrected.saveRevision).toBe(String(BigInt(book.saveRevision) + 1n));
  expect(getBookRevision(corrected, early.ref.id)).toEqual(getBookRevision(book, early.ref.id));
  expect(open(corrected, early.ref.id).session.state).toEqual(early.session.state);
  const archive = valueOf(readArchive(JSON.parse(JSON.stringify(valueOf(getBookArchive(corrected))))));
  expect(archive.diagnostics).toEqual([]);
  for (const row of preview.revised) {
    const editor = open(corrected, row.id);
    expect(valueOf(replayBranch(archive, editor.ref, catalog)).state).toEqual(editor.session.state);
    expect(editor.session.state.cards.find(card => card.instanceId === changed)?.location.zone).toBe('graveyard');
    expect(editor.session.state.cards.find(card => card.instanceId === instance(editor.session, ram))?.location.zone).toBe('deck');
    expect(revision(editor).edit!.steps.every(step => step.status === 'replayed')).toBe(true);
    expect(revision(editor).branch.previousRevision).toBe(book.heads[row.id]);
    expect(getBookBranchName(revision(editor))).toBe(row.name);
    expect(valueOf(viewBookRevision(corrected, { id: row.id, revision: book.heads[row.id] })))
      .toEqual(valueOf(viewBookRevision(book, { id: row.id, revision: book.heads[row.id] })));
  }
  const editor = open(corrected, first.ref.id);
  const insert = valueOf(startActionEdit(editor, editor.session.actions.length - 1, 'insertBefore'));
  const inserted = valueOf(prepareActionEdit(insert, play(insert.session, set, {
    source: instance(insert.session, spell), slot: 0 })));
  expect(inserted.revised.map(row => row.id)).toEqual([first.ref.id]);
  const published = valueOf(publishActionEdit(corrected, inserted));
  const final = open(published, first.ref.id);
  expect(final.session.state.cards.filter(row => row.location.zone === 'spellTrap')).toHaveLength(2);
  expect(final.session.actions.length).toBe(editor.session.actions.length + 1);
  const undone = valueOf(undoBookAction(final));
  expect(undone.session.state.cards.filter(card => card.location.zone === 'spellTrap')).toHaveLength(1);
  expect(published.revisions[branchKey(open(corrected).ref)]).toBe(corrected.revisions[branchKey(open(corrected).ref)]);
  const undoBaseline = valueOf(undoBookAction(open(published)));
  expect(undoBookAction(undoBaseline)).toMatchObject({ ok: false, diagnostic: { code: 'undo-shared-action' } });
  const deleted = valueOf(deleteBookBranch(undone.book, first.ref.id));
  expect(Object.keys(deleted.heads)).toEqual([baseline.ref.id, early.ref.id, second.ref.id]);
  expect(valueOf(readArchive(valueOf(getBookArchive(deleted)))).diagnostics).toEqual([]);
});

it('inserts a Spell/Trap Set before a branch-local activation of Wildbow’s granted effect', () => {
  const baseline = makeBaseline();
  const id = baseline.session.actions[3].nodeIds.at(-1)!;
  const point = baseline.book.nodes[id].executable.lifecycle;
  if (point.kind !== 'procedure') throw Error('Expected the Xyz summon');
  const fork = valueOf(startBookFork(baseline.book, baseline.ref.id, { kind: 'window',
    nodeId: id, windowId: point.opens.id }, catalog, () => undefined));
  const editor = playBook(fork, { kind: 'activation', source: instance(fork.session, wildbow) }, {
    effect: effects.grant.effectKey, cards: { 'detach-cost': instance(fork.session, rat) } });
  const edit = valueOf(startActionEdit(editor, 4, 'insertBefore'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set, {
    source: instance(edit.session, spell), slot: 0 })));
  expect(preview.revised.map(row => row.id)).toEqual([editor.ref.id]);
  const result = valueOf(publishActionEdit(editor.book, preview));
  const changed = open(result, editor.ref.id);
  expect(changed.session.state.chain?.links[0].link.effect).toEqual(effects.grant);
  expect(changed.session.state.cards.find(row => row.instanceId === instance(changed.session, spell))?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'down' });
  expect(result.revisions[branchKey(baseline.ref)]).toBe(editor.book.revisions[branchKey(baseline.ref)]);
});


