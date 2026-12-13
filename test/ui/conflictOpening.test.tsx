import { fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { getDeckRulesContext } from '../../src/deck';
import { parseLibraryExport, readLibrary, recordKey, type LibraryRecords } from '../../src/library';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const size = { name: 'メインデッキの枚数' };
const random = { name: 'ランダムに 5 枚引く' };

function mount(factory: IDBFactory, clientId: string) {
  const store = createIndexedDbStore('openings', factory);
  const user = userEvent.setup();
  const sample = vi.fn(() => 0);
  const page = render(<App store={store} clientId={clientId} loadCards={loadCards}
    loadAuthored={loadAuthored} random={sample} />);
  const view = within(page.container);
  const saved = () => waitFor(() => expect(view.queryByText(words.saving)).toBeNull());
  return {
    store, user, view, sample, saved,
    async resize(...totals: number[]) {
      for (const total of totals) {
        // 数値欄の矢印と同じく、入力途中の空欄を挟まずに 1 回ずつ保存する。
        fireEvent.change(view.getByRole('spinbutton', size), { target: { value: String(total) } });
        await saved();
        expect(view.getByRole('spinbutton', size)).toHaveValue(total);
      }
    },
    async draw(total: number) {
      await user.click(view.getByRole('button', random));
      await saved();
      expect(view.queryByRole('alert')?.textContent).toBeUndefined();
      expect(view.queryByText('この初手は変更前のデッキから作られています')).toBeNull();
      expect(view.getByText(new RegExp(`^残りのメインデッキ ${total - 5} 枚`, 'u'))).toBeVisible();
      const snapshot = await store.read(null, clientId);
      expect(view.getByRole('combobox', { name: words.route })).toHaveValue(snapshot.selection.routeId);
      return checkPin(snapshot.records, snapshot.selection.routeId!, total);
    },
    async close() {
      page.unmount();
      await store.close();
    },
  };
}

function checkPin(records: LibraryRecords, routeId: string, mainTotal: number) {
  const library = readLibrary(records);
  expect(library.problems).toEqual([]);
  const { book } = library.routes.find(row => row.id === routeId)!;
  const { deckId } = library.decks[0].draft;
  expect(book.opening.deck).toEqual({ deckId, revision: book.deck.revision });
  expect(book.deck).toEqual({
    deckId, revision: book.opening.deck.revision, registration: 'partial', mainTotal,
    context: getDeckRulesContext('MD'), entries: { main: [], extra: [], side: [] },
  });
  expect(book.opening.remaining.main).toHaveLength(mainTotal - 5);
  const { deckVersionId } = JSON.parse(records[recordKey('route', routeId)]).value;
  expect(deckVersionId).toEqual(expect.any(String));
  const raw = JSON.parse(records[recordKey('deckVersion', deckId, deckVersionId)]);
  expect(raw.id).toBe(deckVersionId);
  expect(raw.value).toEqual(book.deck);
  return { routeId, deckVersionId, deck: book.deck };
}

async function download(tab: ReturnType<typeof mount>, name: string) {
  let file: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    file = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await tab.user.click(await tab.view.findByRole('button', { name }));
    expect(click).toHaveBeenCalledOnce();
    return valueOf(parseLibraryExport(await file!.text())).records;
  } finally {
    click.mockRestore();
    url.mockRestore();
  }
}

it.each(['before', 'after'])(
  'creates a new opening in a stale tab after several saves on both sides, removing a copy %s the draw',
  async timing => {
    const factory = new IDBFactory();
    const winner = mount(factory, 'winner');
    await winner.user.click(await winner.view.findByRole('radio', { name: '一部のカードだけ登録する' }));
    await winner.saved();
    let loser = mount(factory, 'loser');
    expect(await loser.view.findByRole('spinbutton', size)).toHaveValue(40);
    await winner.resize(41);
    const first = await winner.draw(41);
    await winner.resize(42, 43, 44);
    const second = await winner.draw(44);
    const shared = await winner.store.readShared(null);
    await loser.resize(42, 43, 44, 45);
    const copies = await loser.store.listConflicts(null);
    expect(copies).toHaveLength(4);
    const previous = timing === 'after' ? await loser.draw(45) : undefined;
    expect(await download(loser, words.exportCopy(1))).toEqual(copies[0].records);
    await loser.user.click(loser.view.getByRole('button', { name: words.removeCopy(1) }));
    await loser.user.click(loser.view.getByRole('button', { name: '削除する' }));
    await loser.view.findByText(words.copyRemoved);
    await loser.close();

    loser = mount(factory, 'loser');
    expect(await loser.view.findByRole('spinbutton', size)).toHaveValue(45);
    expect(loser.sample).not.toHaveBeenCalled();
    const local = await loser.draw(45);
    expect(local.routeId).not.toEqual(previous?.routeId);
    expect(local.deck.revision).toBe(second.deck.revision);
    expect(local.deckVersionId).not.toBe(second.deckVersionId);
    expect(await winner.store.readShared(null)).toEqual(shared);
    await winner.resize(45, 46);
    const third = await winner.draw(46);
    const latest = await winner.store.readShared(null);
    await loser.resize(46, 47);
    const next = await loser.draw(47);
    expect(next.deck.revision).toBe(third.deck.revision);
    expect(next.deckVersionId).not.toBe(third.deckVersionId);
    expect(loser.sample).toHaveBeenCalledTimes(10);
    await loser.close();
    await winner.close();

    const restored = mount(factory, 'loser');
    expect(await restored.view.findByRole('spinbutton', size)).toHaveValue(47);
    const primary = await download(restored, words.export);
    if (previous) expect(checkPin(primary, previous.routeId, 45)).toEqual(previous);
    expect(checkPin(primary, local.routeId, 45)).toEqual(local);
    expect(checkPin(primary, next.routeId, 47)).toEqual(next);
    const surviving = await restored.store.listConflicts(null);
    expect(surviving.slice(0, 3)).toEqual(copies.slice(1));
    await restored.close();
    const fresh = mount(factory, 'fresh');
    expect(await fresh.view.findByRole('spinbutton', size)).toHaveValue(46);
    const current = await fresh.store.read(null, 'fresh');
    expect(current).toEqual(latest);
    expect(checkPin(current.records, first.routeId, 41)).toEqual(first);
    expect(checkPin(current.records, second.routeId, 44)).toEqual(second);
    expect(checkPin(current.records, third.routeId, 46)).toEqual(third);
    const copy = await download(fresh, words.exportCopy(surviving.length));
    expect(copy).toEqual(surviving.at(-1)!.records);
    expect(checkPin(copy, local.routeId, 45)).toEqual(local);
    expect(checkPin(copy, next.routeId, 47)).toEqual(next);
    await fresh.close();
  }, 30_000);
