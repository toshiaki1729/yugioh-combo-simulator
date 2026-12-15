import { isDeepStrictEqual } from 'node:util';
import { expect, it } from 'vitest';
import {
  advanceStoreSnapshot, createMemoryStore, encodeLibrary, openSavedBranch, readLibrary,
  updateLibraryBook, type LibraryRecords,
} from '../../src/library';
import { getBookRevision, restoreBookRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { makeDrawHold } from '../library/drawHold';
import { roundTrip } from '../library/roundTrip';
import { makeDevice } from './device';

it('publishes a correction and a restored revision only when each history is complete', async () => {
  const owner = crypto.randomUUID();
  const { sent, held, session } = makeDrawHold();
  const blank = await createMemoryStore().read(owner, 'editor');
  const reader = makeDevice(owner);

  async function publish(id: string, records: LibraryRecords) {
    const before = await reader.read();
    const saved = advanceStoreSnapshot({ ...blank, ...before }, records, blank.selection, id);
    const writer = makeDevice(owner, async () => {
      expect(isDeepStrictEqual(await reader.read(), before)).toBe(true);
    });
    expect(await writer.remote.publish(owner, saved.pending[0]))
      .toEqual({ kind: 'acknowledged', changeId: id });
    const after = await makeDevice(owner).read();
    expect(isDeepStrictEqual(after.records, records)).toBe(true);
    const library = readLibrary(after.records);
    expect(library.problems).toHaveLength(0);
    return library;
  }

  const original = await publish('original', roundTrip(sent.book, session.catalog).records);
  const replacement = valueOf(updateLibraryBook(original, original.routes[0], held.book, session.catalog));
  const corrected = await publish('correction', valueOf(encodeLibrary(replacement)));
  const route = corrected.routes[0];
  const reopened = valueOf(openSavedBranch(route, held.ref.id, session.getCard));
  expect(reopened.ref).toEqual(held.ref);
  expect(reopened.repair?.firstActionIndex).toBe(3);
  expect(isDeepStrictEqual(reopened.session.state, held.session.state)).toBe(true);

  const restored = valueOf(restoreBookRevision(route.book, sent.ref));
  const updated = valueOf(updateLibraryBook(corrected, route, restored, route.catalog));
  const library = await publish('restore', valueOf(encodeLibrary(updated)));
  const current = valueOf(openSavedBranch(library.routes[0], sent.ref.id, session.getCard));
  expect(current.ref.revision).not.toBe(sent.ref.revision);
  expect(current.repair).toBeUndefined();
  expect(isDeepStrictEqual(current.session.state, sent.session.state)).toBe(true);
  const revision = valueOf(getBookRevision(current.book, current.ref));
  expect(revision.branch.previousRevision).toBe(held.ref.revision);
  for (const source of [original, corrected]) {
    const history = valueOf(getBookRevision(source.routes[0].book, sent.ref.id));
    expect(isDeepStrictEqual(valueOf(getBookRevision(current.book, history.branch)), history))
      .toBe(true);
  }
});
