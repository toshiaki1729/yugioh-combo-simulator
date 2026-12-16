import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createDeckDraft, setPartialMainSize, setRegistration } from '../../src/deck';
import {
  createLibraryDeck, createMemoryStore, encodeLibrary, parseLibraryExport, readLibrary,
  updateLibraryDeck, type Library, type LibraryRecords, type LibraryStore,
} from '../../src/library';
import type { AccountState, FirebaseAccess } from '../../src/storage/firebaseAccess';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { importMessages } from '../../src/ui/library/importMessages';
import { accountMessages as account } from '../../src/ui/save/accountMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from '../library/adoptionScene';
import { FakeRemote } from '../library/syncScene';
import { button, tabToField, tabUntil } from '../routeScreen';
import { selectFile } from './saveWalkthroughFiles';

const cards = {
  loadCards: async () => ({
    ok: true as const, value: { version: 1, generatedAt: 'test', cards: [] },
  }),
  loadAuthored: () => ({ ok: true as const, value: { cards: [], evidence: [] } }),
};
const selection = { deckId: 'deck', routeId: null, branchId: null };
const sizeLabel = 'メインデッキの枚数';

function draftRecords(...sizes: number[]) {
  let draft = setRegistration(createDeckDraft('deck'), 'partial');
  const created = valueOf(createLibraryDeck(readLibrary({}), draft, '試験'));
  let library: Library = readLibrary(valueOf(encodeLibrary(created)));
  for (const size of sizes) {
    draft = setPartialMainSize(draft, size);
    library = valueOf(updateLibraryDeck(library, draft));
  }
  return valueOf(encodeLibrary(library));
}

async function press(user: UserEvent, name: string) {
  await screen.findByRole('button', { name });
  await tabUntil(user, name);
  expect(button(name)).toHaveFocus();
  await user.keyboard('{Enter}');
}

async function downloadAll(user: UserEvent) {
  const controls = screen.getAllByRole('button', { name: /ファイルに書き出す$/u });
  const names = controls.map(control => control.textContent!);
  expect(new Set(names).size).toBe(controls.length);
  const files: { text: string; records: LibraryRecords }[] = [];
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const namesUsed = new Set<string>();
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) { namesUsed.add(this.download); });
  try {
    for (const name of names) {
      await press(user, name);
      expect(anchor).toHaveBeenCalledTimes(files.length + 1);
      expect(namesUsed.size).toBe(files.length + 1);
      const filename = [...namesUsed][files.length];
      expect(screen.getByText(`「${filename}」が保存されたか確認してください`)).toBeVisible();
      const text = await (url.mock.calls[files.length][0] as Blob).text();
      files.push({ text, records: valueOf(parseLibraryExport(text)).records });
    }
    return files;
  } finally {
    url.mockRestore();
    anchor.mockRestore();
  }
}

async function reimportEach(files: Awaited<ReturnType<typeof downloadAll>>) {
  for (const { text, records } of files) {
    const fresh = createMemoryStore();
    const user = userEvent.setup();
    const page = <App {...cards} clientId="new" store={fresh} />;
    const view = render(page);
    await selectFile(user, new File([text], 'library.json', { type: 'application/json' }));
    await press(user, importMessages.confirm);
    const message = Object.keys(records).length ? importMessages.imported : importMessages.unchanged;
    await screen.findByText(message);
    view.unmount();
    const reopened = render(page);
    await screen.findByText(words.localOnly);
    expect((await fresh.readShared(null)).records).toEqual(records);
    reopened.unmount();
  }
}

function startSession(store: LibraryStore, owner: string | null) {
  const user = userEvent.setup();
  const remote = new FakeRemote();
  const listeners = new Set<() => void>();
  function stateOf(id: string | null): AccountState {
    return id ? { kind: 'account', owner: id, remote } : { kind: 'guest', owner: null };
  }
  let state = stateOf(owner);
  function change(id: string | null) {
    state = stateOf(id);
    listeners.forEach(listener => listener());
  }
  const signOut = vi.fn<FirebaseAccess['signOut']>(async () => {
    change(null);
    return 'ok';
  });
  const auth: FirebaseAccess = {
    getSnapshot: () => state, signIn: vi.fn(), signOut,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  const view = render(<App {...cards} store={store} clientId="tab" auth={auth} />);
  const switchTo = (id: string | null) => act(async () => change(id));
  return { user, remote, signOut, view, switchTo };
}

it('offers no invented empty file for an unreadable startup, then reloads durable content', async () => {
  const store = createMemoryStore();
  await store.commit(null, 'tab', await store.readShared(null), draftRecords(), selection, 'D');
  const read = vi.fn<LibraryStore['read']>().mockRejectedValue(new Error('unreadable'));
  const view = render(<App {...cards} store={{ ...store, read }} clientId="tab" />);
  await screen.findByText(words.readFailed);
  expect(screen.queryByRole('button', { name: /ファイルに書き出す$/u })).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  const reload = button('再読み込みする');
  await tabUntil(userEvent.setup(), '再読み込みする');
  expect(reload).toHaveFocus();
  view.unmount();
  render(<App {...cards} store={store} clientId="tab" />);
  expect(await screen.findByRole('spinbutton', { name: sizeLabel })).toHaveValue(40);
  expect(screen.queryByText(words.memoryOnly)).toBeNull();
});

it('exports queued typing when the first commit fails after an account switch', async () => {
  const store = createMemoryStore();
  const original = draftRecords();
  await store.commit(null, 'tab', await store.readShared(null), original, selection, 'D');
  const hold = createGate();
  const commit = vi.fn<LibraryStore['commit']>(async () => {
    await hold.paused;
    throw new Error('storage');
  });
  const { user, remote, switchTo, view } = startSession({ ...store, commit }, null);
  const size = await screen.findByRole('spinbutton', { name: sizeLabel });
  await tabToField(user, sizeLabel);
  await user.keyboard('{Control>}a{/Control}55');
  expect(size).toHaveValue(55);
  expect(commit).toHaveBeenCalledOnce();
  await switchTo('A');
  await screen.findByText(account.disclosure);
  await act(async () => hold.release());
  await press(user, account.start);
  await screen.findByText(account.moveFailed);
  expect(screen.queryByText(words.memoryOnly)).toBeNull();
  expect(screen.queryByText(account.moveQuestion)).toBeNull();
  expect(remote.requests).toHaveLength(0);
  expect((await store.readShared('A')).records).toEqual({});
  await switchTo(null);
  await screen.findByText(words.memoryOnly);
  expect(screen.getByRole('status')).toHaveTextContent(words.memoryOnly);
  expect(screen.queryByRole('spinbutton')).toBeNull();
  const files = await downloadAll(user);
  expect(files.map(file => file.records)).toEqual([draftRecords(5, 55), original]);
  expect(commit).toHaveBeenCalledOnce();
  expect((await store.readShared(null)).records).toEqual(original);
  view.unmount();
  await reimportEach(files);
}, 30_000);

it('keeps the latest queued draft as the primary export if a preceding commit starts late',
  async () => {
    const store = createMemoryStore();
    const original = draftRecords();
    await store.commit(null, 'tab', await store.readShared(null), original, selection, 'D');
    const first = createGate();
    const second = createGate();
    const commit = vi.fn<LibraryStore['commit']>()
      .mockImplementationOnce(async (...args) => {
        await first.paused;
        return store.commit(...args);
      })
      .mockImplementationOnce(async () => {
        await second.paused;
        throw new Error('storage');
      });
    const { user } = startSession({ ...store, commit }, null);
    const size = await screen.findByRole('spinbutton', { name: sizeLabel });
    await tabToField(user, sizeLabel);
    await user.keyboard('{Control>}a{/Control}456');
    expect(size).toHaveValue(456);
    expect(commit).toHaveBeenCalledOnce();
    await act(async () => first.release());
    expect(commit).toHaveBeenCalledTimes(2);
    await act(async () => second.release());
    await screen.findByText(words.memoryOnly);
    expect(button(words.export)).toHaveAccessibleDescription(words.latestInput);
    const files = await downloadAll(user);
    expect(files[0].records).toEqual(draftRecords(4, 45, 456));
    expect((await store.readShared(null)).records).toEqual(draftRecords(4));
    expect(commit).toHaveBeenCalledTimes(2);
  });

it('an unreadable sign-out check asks first and keeps the established empty export on return', async () => {
  const store = createMemoryStore();
  const readShared = vi.fn<LibraryStore['readShared']>(store.readShared);
  const { user, switchTo, signOut, view } = startSession({ ...store, readShared }, 'A');
  await press(user, account.decline);
  readShared.mockRejectedValue(new Error('unreadable'));
  await press(user, account.signOut);
  const prompt = { name: account.pending };
  const first = within(await screen.findByRole('group', prompt));
  expect(first.getByRole('button', { name: 'やめる' })).toHaveFocus();
  expect(signOut).not.toHaveBeenCalled();
  await user.keyboard('{Enter}');
  expect(button(account.signOut)).toHaveFocus();
  expect(screen.getByText(words.memoryOnly)).toBeVisible();
  await user.keyboard('{Enter}');
  await screen.findByRole('group', prompt);
  await user.keyboard('{Tab}{Enter}');
  await screen.findByText(account.signIn);
  expect(signOut).toHaveBeenCalledOnce();
  expect(signOut.mock.calls[0][2]).toBe(true);
  expect(screen.queryByText(words.memoryOnly)).toBeNull();
  await switchTo('A');
  await screen.findByText(words.memoryOnly);
  const files = await downloadAll(user);
  expect(files.map(file => file.records)).toEqual([{}]);
  view.unmount();
  await reimportEach(files);
}, 30_000);

it.each(['inspection', 'recheck', 'cleanup'])('guest %s failure isolates the destination account', async phase => {
  const store = createMemoryStore();
  const source = draftRecords(49);
  await store.commit(null, 'tab', await store.readShared(null), source, selection, 'D');
  let fail = false;
  const { user, remote, switchTo } = startSession({ ...store, async read(...args) {
    if (fail && args[0] === null && phase !== 'cleanup') throw new Error('read');
    return store.read(...args);
  }, async commit(...args) {
    if (fail && args[0] === null && phase === 'cleanup') throw new Error('write');
    return store.commit(...args);
  } }, null);
  await screen.findByRole('spinbutton', { name: sizeLabel });
  fail = phase === 'inspection';
  await switchTo('A');
  await press(user, account.start);
  if (phase !== 'inspection') {
    await screen.findByText(account.moveQuestion);
    fail = true;
    await press(user, account.move);
  }
  if (phase !== 'cleanup') {
    await screen.findByText(account.moveFailed);
    expect(screen.queryByText(account.moveQuestion)).toBeNull();
    expect(screen.queryByRole('button', { name: account.retryRead })).toBeNull();
    expect(remote.requests).toHaveLength(0);
    expect((await store.readShared('A')).records).toEqual({});
  } else {
    await screen.findByText(account.retained);
    await waitFor(() => expect(remote.requests.length).toBeGreaterThan(0));
    expect((await store.readShared('A')).records).toEqual(source);
  }
  expect(screen.queryByText(words.memoryOnly)).toBeNull();
  expect(screen.queryByText(account.moved)).toBeNull();
  expect(button(account.signOut)).toBeEnabled();
  expect((await store.readShared(null)).records).toEqual(source);
  fail = false;
  await switchTo(null);
  await screen.findByText(words.memoryOnly);
  expect((await downloadAll(user)).map(file => file.records)).toEqual([source]);
}, 30_000);

it.each(['resume', 'receipt refresh'])(
  'freezes each offered conflict and pending version if %s cannot be read, for separate imports',
  async operation => {
    const store = createMemoryStore();
    const start = await store.consent('A', 'other', true);
    const pending = draftRecords(41);
    const working = draftRecords(41, 42);
    const conflict = draftRecords(41, 43);
    const first = await store.commit('A', 'other', start, pending, selection, 'X');
    await store.commit('A', 'other', first, working, selection, 'Y');
    await store.startPublication!('A', await store.readShared('A'), () => {}, 'X');
    const losing = await store.commit('A', 'loser', first, conflict, selection, 'Z');
    expect(losing.isLocalConflict).toBe(true);
    const read = vi.fn(store.read);
    const readCopies = vi.fn(store.readCopies!);
    const { user, view, remote } = startSession({ ...store, read, readCopies,
      async reconcile(...args) {
        const result = await store.reconcile!(...args);
        readCopies.mockRejectedValue(new Error('copies'));
        return result;
      },
    }, 'A');
    await screen.findByRole('button', { name: words.exportCopy(1) });
    await screen.findByRole('button', { name: words.exportHeld(1) });
    if (operation === 'resume') {
      read.mockRejectedValue(new Error('read'));
      await act(async () => { window.dispatchEvent(new Event('pageshow')); });
    } else {
      await press(user, words.refreshReceipts);
      expect(readCopies).toHaveBeenCalled();
    }
    await screen.findByText(words.memoryOnly);
    expect(screen.queryByRole('button', { name: words.retry })).toBeNull();
    read.mockClear();
    readCopies.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const files = await downloadAll(user);
    const expected = [working, pending, conflict];
    expect(files.map(file => file.records)).toEqual(expect.arrayContaining(expected));
    expect(read).not.toHaveBeenCalled();
    expect(readCopies).not.toHaveBeenCalled();
    expect(remote.requests).toEqual([]);
    view.unmount();
    await reimportEach(files);
  }, 30_000);
