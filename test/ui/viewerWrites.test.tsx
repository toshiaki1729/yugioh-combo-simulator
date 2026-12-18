import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { createDeckDraft, setPartialMainSize, setRegistration } from '../../src/deck';
import {
  createLibraryDeck, createMemoryStore, encodeLibrary, parseLibraryExport, readLibrary,
  updateLibraryDeck, type Library, type LibraryRecords, type LibraryStore,
} from '../../src/library';
import { editorMessages } from '../../src/ui/editorMessages';
import { accountMessages } from '../../src/ui/save/accountMessages';
import { viewerMessages as words } from '../../src/ui/viewer/viewerMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { ash } from '../fixtures/trials/trialBook';
import { createGate } from '../library/adoptionScene';
import { makeAnnotatedMedius } from '../library/medius';
import { FakeRemote } from '../library/syncScene';
import { tabToField } from '../routeScreen';
import {
  createAuth, encodeRoute, expectHeading, mountApp, press, readMoveTexts, selection, watchStore,
} from './viewerScene';

const sizeLabel = 'メインデッキの枚数';
const deckSelection = { deckId: 'deck', routeId: null, branchId: null };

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

async function seedDraft(store: LibraryStore) {
  const original = draftRecords();
  await store.commit(null, 'tab', await store.readShared(null), original, deckSelection, 'D');
  return original;
}

// 編集画面の「ファイルに書き出す」で落とせるファイルを、ボタンごとに読む。
async function downloadAll(user: UserEvent) {
  const names = screen.getAllByRole('button', { name: /ファイルに書き出す$/u })
    .map(control => control.textContent!);
  const files: LibraryRecords[] = [];
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    for (const name of names) {
      await press(user, name);
      const text = await (url.mock.calls[files.length][0] as Blob).text();
      files.push(valueOf(parseLibraryExport(text)).records);
    }
    return files;
  } finally {
    url.mockRestore();
    anchor.mockRestore();
  }
}

async function typeSize(user: UserEvent) {
  const size = await screen.findByRole('spinbutton', { name: sizeLabel });
  await tabToField(user, sizeLabel);
  await user.keyboard('{Control>}a{/Control}55');
  expect(size).toHaveValue(55);
}

it('sends no application-data writes through sign-in, navigation, rejudgment and reload',
  async () => {
    const { book, catalog } = makeAnnotatedMedius();
    const server = encodeRoute(book, catalog, [ash]);
    const remote = new FakeRemote();
    for (const [key, value] of Object.entries(server)) {
      remote.records.set(JSON.stringify(['A', key]), value);
    }
    const publish = vi.spyOn(remote, 'publish');
    const { store, calls } = watchStore(createMemoryStore());
    // このブラウザには、A のまだ送っていない変更がある。
    const consented = await store.consent('A', 'tab', true);
    const local = encodeRoute(book, catalog, [], '端末だけの名前');
    await store.commit('A', 'tab', consented, local, selection, 'local-1');
    expect((await store.readShared('A')).pending.map(change => change.id)).toEqual(['local-1']);
    calls.mockClear();
    const { auth } = createAuth('A', remote);
    const user = userEvent.setup();
    const page = mountApp({ store, catalog, auth });
    expect(await screen.findByText(words.noDecks)).toBeVisible();
    await press(user, accountMessages.signIn);
    expect(await screen.findByText(words.server)).toBeVisible();
    expect(screen.getByText(words.localPending)).toBeVisible();
    expect(screen.queryByText('端末だけの名前')).toBeNull();
    await press(user, words.openDeckLabel('試験用'));
    await press(user, 'ルートを開く（展開）');
    await press(user, '開く（枝（1 本目））');
    await expectHeading('枝（1 本目）');
    const moves = readMoveTexts();
    await press(user, words.rejudge);
    expect(readMoveTexts()).toEqual(moves);
    await press(user, '無誘発ルートと比べる（枝（1 本目））');

    page.unmount();
    mountApp({ store, catalog, auth });
    expect(await screen.findByText(words.server)).toBeVisible();
    await press(user, words.openDeckLabel('試験用'));
    await expectHeading('試験用');
    expect(publish).not.toHaveBeenCalled();
    expect(remote.requests).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
    expect((await store.readShared('A')).pending.map(change => change.id)).toEqual(['local-1']);
  }, 30_000);

it('keeps an accepted edit awaiting its local commit across editor → viewer → editor',
  async () => {
    const memory = createMemoryStore();
    const original = await seedDraft(memory);
    const gate = createGate();
    const { store, calls } = watchStore({ ...memory, async commit(...args) {
      await gate.paused;
      return memory.commit(...args);
    } });
    const user = userEvent.setup();
    mountApp({ store, mode: 'editor' });
    await typeSize(user);
    const accepted = calls.mock.calls.length;
    expect(accepted).toBeGreaterThan(0);

    await press(user, words.openViewer);
    expect(await screen.findByRole('heading', { level: 2, name: words.deckListHeading }))
      .toBeVisible();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    // 閲覧画面は、書き込み中の入力を待たずに、保存先にある内容を読むだけ。
    expect((await memory.readShared(null)).records).toEqual(original);
    await press(user, words.openDeckLabel('試験'));
    await expectHeading('試験');
    expect(calls.mock.calls.length).toBe(accepted);

    await press(user, words.openEditor);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    await act(async () => gate.release());
    expect(await screen.findByRole('spinbutton', { name: sizeLabel })).toHaveValue(55);
    const expected = draftRecords(5, 55);
    await waitFor(async () => expect((await memory.readShared(null)).records).toEqual(expected));
    const files = await downloadAll(user);
    expect(files).toEqual([expected]);
  }, 30_000);

it('keeps the frozen recovery files and the lock of their owner across viewer and sign-in',
  async () => {
    const memory = createMemoryStore();
    const original = await seedDraft(memory);
    const gate = createGate();
    const { store, calls } = watchStore({ ...memory, async commit() {
      await gate.paused;
      throw new Error('storage');
    } });
    const remote = new FakeRemote();
    const { auth, switchTo } = createAuth('A', remote);
    const user = userEvent.setup();
    mountApp({ store, auth, mode: 'editor' });
    await typeSize(user);
    await act(async () => gate.release());
    expect(await screen.findByText(editorMessages.memoryOnly)).toBeVisible();
    const before = calls.mock.calls.length;

    await press(user, words.openViewer);
    await expectHeadingVisible(words.deckListHeading);
    expect(screen.queryByText(editorMessages.memoryOnly)).toBeNull();
    // 控えのある未ログインの利用者からログインしても、別のアカウントには控えを持ち込まない。
    await press(user, accountMessages.signIn);
    expect(await screen.findByText(words.server)).toBeVisible();
    expect(screen.getByText(words.noDecks)).toBeVisible();
    await press(user, words.openEditor);
    expect(await screen.findByText(accountMessages.disclosure)).toBeVisible();
    expect(screen.queryByText(editorMessages.memoryOnly)).toBeNull();
    expect(screen.queryByRole('button', { name: /ファイルに書き出す$/u })).toBeNull();

    await switchTo(null);
    expect(await screen.findByText(editorMessages.memoryOnly)).toBeVisible();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    const files = await downloadAll(user);
    expect(files).toEqual([draftRecords(5, 55), original]);
    expect(calls.mock.calls.slice(before).filter(([name]) => name === 'commit')).toEqual([]);
    expect(remote.requests).toEqual([]);
    expect((await memory.readShared(null)).records).toEqual(original);
    expect((await memory.readShared('A')).records).toEqual({});
  }, 30_000);

async function expectHeadingVisible(name: string) {
  expect(await screen.findByRole('heading', { level: 2, name })).toBeVisible();
}

it('signs out from the viewer through the pending-change confirmation and offers sign-in again',
  async () => {
    const { book, catalog } = makeAnnotatedMedius();
    const remote = new FakeRemote();
    for (const [key, value] of Object.entries(encodeRoute(book, catalog))) {
      remote.records.set(JSON.stringify(['A', key]), value);
    }
    const { store, calls } = watchStore(createMemoryStore());
    const consented = await store.consent('A', 'tab', true);
    await store.commit('A', 'tab', consented, encodeRoute(book, catalog), selection, 'local-1');
    calls.mockClear();
    const { auth } = createAuth('A', remote);
    const user = userEvent.setup();
    mountApp({ store, catalog, auth });
    await press(user, accountMessages.signIn);
    expect(await screen.findByText(words.server)).toBeVisible();
    await press(user, accountMessages.signOut);
    const prompt = await screen.findByRole('group', { name: accountMessages.pending });
    expect(within(prompt).getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.tab();
    expect(within(prompt).getByRole('button', { name: accountMessages.signOut })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText(editorMessages.localOnly)).toBeVisible();
    expect(screen.queryByRole('group', { name: accountMessages.pending })).toBeNull();
    expect(screen.queryByText(accountMessages.pending)).toBeNull();
    expect(screen.getByRole('button', { name: accountMessages.signIn })).toBeVisible();
    expect(screen.getByRole('button', { name: accountMessages.signIn })).toBeEnabled();
    expect(screen.queryByRole('button', { name: accountMessages.signOut })).toBeNull();
    expect(vi.mocked(auth.signOut).mock.calls[0][2]).toBe(true);
    expect(vi.mocked(auth.signIn)).toHaveBeenCalledOnce();
    expect(remote.requests).toEqual([]);
    expect(calls).not.toHaveBeenCalled();
  }, 30_000);
