import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { EditorWorkspace } from '../../src/ui/EditorWorkspace';
import { editorMessages } from '../../src/ui/editorMessages';
import { createMemoryStore, parseLibraryExport, readLibrary, type LibraryStore } from '../../src/library';
import { valueOf } from '../core/helpers/branchRoute';
import { makeRecords } from '../library/syncScene';
import { tabToField, tabUntil } from '../routeScreen';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const partial = { name: '一部のカードだけ登録する' };

it('creates no replacement draft and makes zero writes on a startup read failure', async () => {
  const store = createMemoryStore();
  const commit = vi.spyOn(store, 'commit');
  const select = vi.spyOn(store, 'select');
  const consent = vi.spyOn(store, 'consent');
  const settle = vi.spyOn(store, 'settle');
  vi.spyOn(store, 'read').mockRejectedValue(new Error('unavailable'));
  const createDeckId = vi.fn(() => 'unexpected');
  render(<EditorWorkspace store={store} loadCards={loadCards} loadAuthored={loadAuthored}
    createDeckId={createDeckId} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(editorMessages.readFailed);
  expect(screen.getByRole('status')).toHaveTextContent(editorMessages.memoryOnly);
  expect(screen.getByRole('button', { name: '再読み込みする' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: editorMessages.export })).toBeNull();
  expect(screen.queryByRole('radio', partial)).toBeNull();
  for (const call of [commit, select, consent, settle, createDeckId]) {
    expect(call).not.toHaveBeenCalled();
  }
});

it('shows memory-only status and exports the latest unsaved draft by keyboard', async () => {
  const user = userEvent.setup();
  const store = createMemoryStore();
  vi.spyOn(store, 'commit').mockRejectedValue(new Error('quota'));
  let blob: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    blob = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<App store={store} loadCards={loadCards} loadAuthored={loadAuthored} />);
    await screen.findByRole('radio', partial);
    await tabToField(user, 'すべてのカードを登録する');
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByText(editorMessages.memoryOnly)).toBeVisible();
    expect(screen.queryByRole('radio', partial)).toBeNull();
    await tabUntil(user, 'ファイルに書き出す');
    const save = screen.getByRole('button', { name: 'ファイルに書き出す' });
    expect(save).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(click).toHaveBeenCalledOnce();
    const { records } = valueOf(parseLibraryExport(await blob!.text()));
    expect(readLibrary(records).decks[0].draft.registration).toBe('partial');
    expect((await store.read(null, 'tab')).records).toEqual({});
  } finally {
    click.mockRestore();
    url.mockRestore();
  }
});

it('keeps rapid draft input when another tab changes an independent record during the write', async () => {
  const user = userEvent.setup();
  const shared = createMemoryStore();
  const { records, edit } = makeRecords();
  const base = await shared.read(null, 'one');
  const selection = { ...base.selection, deckId: 'small' };
  const seed = await shared.commit(null, 'one', base, records, selection, 'seed');
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const store: LibraryStore = { ...shared, commit: async (...args) => {
    await wait;
    return shared.commit(...args);
  } };
  render(<App store={store} clientId="one" loadCards={loadCards} loadAuthored={loadAuthored} />);
  await user.click(await screen.findByRole('radio', partial));
  const size = screen.getByRole('spinbutton', { name: 'メインデッキの枚数' });
  await user.clear(size);
  await user.type(size, '55');
  expect(size).toHaveValue(55);
  await shared.commit(null, 'two', seed, edit('route', '変更後'), selection, 'rename');
  await act(async () => finish());
  await waitFor(() => expect(screen.queryByText(editorMessages.saving)).toBeNull());
  const final = await shared.read(null, 'one');
  expect(final.conflict).toBe(false);
  const result = readLibrary(final.records);
  expect(result.routes[0].title).toBe('変更後');
  expect(result.decks[0].draft.partialMainSize).toBe(55);
  expect(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' })).toHaveValue(55);
});
