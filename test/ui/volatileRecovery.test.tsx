import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';
import App from '../../src/App';
import type { CardDbLoadResult } from '../../src/carddb/loadCardDb';
import { createDeckDraft } from '../../src/deck';
import {
  createMemoryStore, encodeLibrary, readLibrary, type LibraryRecords, type LibraryStore,
} from '../../src/library';
import { BASELINE_BRANCH_ID, recordBookLanding } from '../../src/moves';
import type { AccountState, FirebaseAccess } from '../../src/storage/firebaseAccess';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { createGate } from '../library/adoptionScene';
import { FakeRemote, setupClient } from '../library/syncScene';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { button, tabUntil } from '../routeScreen';

const session = scene();
const { deck, opening, catalog, getCard } = session;
const played = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
  { source: opening.hand[0].card.instanceId, slot: 0 });
const landed = valueOf(recordBookLanding(played)).book;
const selection = { deckId: deck.deckId, routeId: 'route', branchId: BASELINE_BRANCH_ID };
const warnings = { environmentId: null, additions: [], removals: [] };
const original = valueOf(encodeLibrary({
  decks: [{ name: '自分用', draft: createDeckDraft(deck.deckId), revision: '1', warnings }],
  routes: [{ id: 'route', title: '自分のルート', book: played.book, catalog }],
  environments: [],
}));
const other = valueOf(encodeLibrary({
  decks: [{ name: '別の利用者', draft: createDeckDraft('other'), revision: '1', warnings }],
  routes: [], environments: [],
}));
const unavailable = 'カードデータを読み込めません。ページを開き直してください。';
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
function crash(): never {
  throw new Error('render failed');
}

async function start() {
  const user = userEvent.setup();
  const store = createMemoryStore();
  const remote = new FakeRemote();
  const { client } = setupClient(store, remote);
  for (const owner of ['A', 'B']) {
    await client.open(owner);
    const base = await client.consent(true);
    if (owner === 'A') await client.save(base, original, selection);
    else await client.save(base, other, { ...base.selection, deckId: 'other' });
    await client.whenIdle();
  }
  client.close();
  remote.requests.length = 0;
  const gate = createGate();
  const commit = vi.fn<LibraryStore['commit']>(async () => {
    await gate.paused;
    throw new Error('quota');
  });
  const delayed = { ...store, commit };
  let state: AccountState = { kind: 'account', owner: 'A', remote };
  const listeners = new Set<() => void>();
  function switchTo(owner: string | null) {
    state = owner ? { kind: 'account', owner, remote } : { kind: 'guest', owner: null };
    listeners.forEach(listener => listener());
  }
  const signOut = vi.fn<FirebaseAccess['signOut']>(async () => {
    switchTo(null);
    return 'ok';
  });
  const auth: FirebaseAccess = {
    signIn: async () => 'ok', signOut, getSnapshot: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  let cards: 'ready' | 'failed' | 'loading' = 'ready';
  async function loadCards(): Promise<CardDbLoadResult> {
    if (cards === 'loading') return new Promise(() => {});
    if (cards === 'failed') return { ok: false, code: 'card-db-network-error', reason: unavailable };
    return { ok: true, value: { version: 1, generatedAt: db.generatedAt,
      specialSummonList: db.specialSummonList, cards: catalog.cards.map(card => getCard(card.konamiId)!) } };
  }
  const props = { store: delayed, clientId: 'tab', auth, loadCards, loadAuthored };
  const view = render(<App {...props} />);
  await screen.findByRole('button', { name: '着地点を記録する' });
  await tabUntil(user, '着地点を記録する', true);
  await user.keyboard('{Enter}');
  expect(commit).toHaveBeenCalledOnce();
  const attempted = commit.mock.calls[0][3];
  expect(readLibrary(attempted).routes[0].book).toEqual(landed);

  async function checkDownload(expected: LibraryRecords) {
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    try {
      await tabUntil(user, words.export);
      expect(button(words.export)).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(anchor).toHaveBeenCalledOnce();
      const blob = url.mock.calls[0][0] as Blob;
      const parsed = JSON.parse(await blob.text());
      expect(parsed.records).toEqual(expected);
      if (expected === attempted) expect(readLibrary(parsed.records).routes[0].book).toEqual(landed);
    } finally {
      anchor.mockRestore();
      url.mockRestore();
    }
  }
  return {
    store, user, signOut, attempted, remote, checkDownload,
    release: () => act(async () => gate.release()),
    changeOwner: (owner: string) => act(async () => switchTo(owner)),
    setCards: (next: typeof cards) => { cards = next; },
    failRender: () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      view.rerender(<App {...props} loadAuthored={crash} />);
    },
  };
}

const failures = ['loading', 'failed', 'render'] as const;
it.each(failures.flatMap(failure => [true, false].map(isDelayed => ({ failure, isDelayed }))))(
  'C55 serializes A → B → A and exports only A’s volatile landing ($failure, delayed until return $isDelayed)',
  async ({ failure, isDelayed }) => {
    const editor = await start();
    const { changeOwner, release, checkDownload, store, remote } = editor;
    await changeOwner('B');
    await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
    if (!isDelayed) await release();
    expect(screen.queryByText(words.memoryOnly)).toBeNull();
    expect(screen.queryByText('自分のルート')).toBeNull();
    expect(screen.queryByRole('region', { name: '展開の入力' })).toBeNull();
    await checkDownload(other);
    if (failure !== 'render') editor.setCards(failure);
    await changeOwner('A');
    if (isDelayed) {
      expect(screen.getByText(words.loading)).toBeVisible();
      expect(screen.queryByRole('button', { name: words.export })).toBeNull();
      await release();
    }
    await screen.findByText(words.memoryOnly);
    if (failure === 'render') {
      editor.failRender();
      expect(await screen.findByText('エラーが起きました。')).toBeVisible();
    }
    if (failure === 'failed') {
      const problem = await screen.findByText(unavailable);
      expect(button(words.export).compareDocumentPosition(problem) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBeTruthy();
    }
    await checkDownload(editor.attempted);
    expect((await store.readShared('A')).records).toEqual(original);
    expect((await store.readShared('B')).records).toEqual(other);
    expect(remote.requests).toEqual([]);
  }, 30_000);

it('exports a failed local commit after an editor crash and isolates the next owner', async () => {
  const editor = await start();
  await editor.release();
  await screen.findByText(words.memoryOnly);
  editor.failRender();
  await screen.findByText('エラーが起きました。');
  const unavailableDownload = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    throw new Error('download unavailable');
  });
  try {
    await tabUntil(editor.user, words.export);
    await editor.user.keyboard('{Enter}');
    expect(await screen.findByText(words.exportFailed)).toBeVisible();
    expect(screen.queryByText(words.checkDownload)).toBeNull();
  } finally {
    unavailableDownload.mockRestore();
  }
  await editor.checkDownload(editor.attempted);
  expect(screen.queryByText(words.exportFailed)).toBeNull();
  await tabUntil(editor.user, '再読み込みする');
  expect(button('再読み込みする')).toHaveFocus();
  await editor.changeOwner('B');
  await screen.findByRole('button', { name: words.export });
  await editor.checkDownload(other);
  expect(editor.remote.requests).toEqual([]);
}, 30_000);

it('waits for an accepted write to finish even when the editor crashes before the failure', async () => {
  const editor = await start();
  editor.failRender();
  await screen.findByText('エラーが起きました。');
  expect(button(words.export)).toBeDisabled();
  expect(button('再読み込みする')).toBeDisabled();
  await editor.release();
  await screen.findByText(words.memoryOnly);
  await editor.checkDownload(editor.attempted);
  expect(button('再読み込みする')).toBeEnabled();
  expect(editor.remote.requests).toEqual([]);
}, 30_000);

it('confirms sign-out for a volatile edit with no durable pending change and restores it on return',
  async () => {
    const { user, release, store, signOut, checkDownload, attempted, changeOwner } = await start();
    await release();
    await screen.findByText(words.memoryOnly);
    expect((await store.readShared('A')).pending).toEqual([]);
    const logout = button('ログアウトする');
    await tabUntil(user, 'ログアウトする');
    await user.keyboard('{Enter}');
    const warning = { name: '保存していない変更があります。' };
    const first = within(await screen.findByRole('group', warning));
    expect(first.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(logout).toHaveFocus();
    expect(signOut).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    const second = within(await screen.findByRole('group', warning));
    await user.tab();
    expect(second.getByRole('button', { name: 'ログアウトする' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Google でログインする' });
    expect(signOut).toHaveBeenCalledOnce();
    expect(signOut.mock.calls[0][2]).toBe(true);
    expect(screen.queryByText(words.memoryOnly)).toBeNull();
    expect((await store.readShared(null)).records).toEqual({});
    await changeOwner('A');
    await screen.findByText(words.memoryOnly);
    await checkDownload(attempted);
  }, 30_000);
