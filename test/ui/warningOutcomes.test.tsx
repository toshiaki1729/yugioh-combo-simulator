import { act, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { branchKey } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import {
  createMemoryStore, encodeLibrary, libraryMessages, parseLibraryExport, readLibrary, recordKey,
  type LibraryRecords, type LibraryStore,
} from '../../src/library';
import { annotateBookBranch, BASELINE_BRANCH_ID } from '../../src/moves';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { catalog } from '../fixtures/routes/zoodiacScenario';
import { ash, impermanence, openZoodiacBook } from '../routeBranchScene';
import { button } from '../routeScreen';
import { warningCardDb } from '../routeWarningsScene';

const { book } = openZoodiacBook();
const { deckId } = book.deck;
const selection = { deckId, routeId: 'route', branchId: BASELINE_BRANCH_ID };
const loadCards = async () => ({ ok: true as const, value: { version: 1, generatedAt: 'test',
  cards: [ash, impermanence].map(id => warningCardDb.getCard(id)!) } });
const loadAuthored = () => ({ ok: true as const, value: catalog });
const remove = 'このデッキでは外す（無限泡影）';
const success = '無限泡影をこのデッキでは外しました';
const both = '灰流うらら・無限泡影';
const conflict = `未保存（${words.conflict}）`;

function makeRecords(removals: number[] = [], withoutAsh = false, title = '初手', routeBook = book) {
  return valueOf(encodeLibrary({
    decks: [{ name: '試験', draft: createDeckDraft(deckId), revision: removals.length ? '2' : '1',
      warnings: { environmentId: 'ranked', additions: [], removals } }],
    environments: [{ id: 'ranked', name: '試験環境', revision: withoutAsh ? 2 : 1,
      cardIds: withoutAsh ? [impermanence] : [ash, impermanence] }],
    routes: [{ id: 'route', title, book: routeBook, catalog }],
  }));
}

function mount(store: LibraryStore, clientId = 'tab') {
  return render(<App loadCards={loadCards} loadAuthored={loadAuthored} store={store} clientId={clientId} />);
}

function expectMark(names: string) {
  const point = document.querySelector('.MoveList .ResponsePoint');
  expect(point).toHaveTextContent('十二獣モルモラットの①の効果の発動に');
  const label = point!.querySelector('.ResponsePoint-able');
  if (names) expect(label?.textContent).toBe(`この時点で撃てる誘発: ${names}`);
  else expect(label).toBeNull();
}

async function verifyExport(user: UserEvent, name: string, expected: LibraryRecords) {
  let file: Blob | undefined;
  const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
    file = value as Blob;
    return 'blob:test';
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await user.click(await screen.findByRole('button', { name }));
    expect(click).toHaveBeenCalledOnce();
    const { records } = valueOf(parseLibraryExport(await file!.text()));
    expect(records).toEqual(expected);
  } finally {
    click.mockRestore();
    url.mockRestore();
  }
}

const initial = makeRecords();
const localRemoval = makeRecords([impermanence]);
const otherRemoval = makeRecords([ash]);

it.each([true, false])(
  'keeps the conflicted tab’s warnings and primary export after a stale route edit is refused (winner on route %s)',
  async isOnRoute => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const base = await store.commit(null, 'tab', await store.read(null, 'tab'), initial, selection, 'seed');
    const winner = await store.commit(null, 'other', base, otherRemoval, selection, 'winner');
    await store.commit(null, 'tab', base, localRemoval, selection, 'loss');
    const page = mount(store);
    const undo = await screen.findByRole('button', { name: '最後の操作を取り消す' });
    expectMark('灰流うらら');

    // 前の版だけを欠損させ、今の版の撃ち所は確認できるまま編集を拒否させる。
    const revised = valueOf(annotateBookBranch(book, BASELINE_BRANCH_ID,
      { kind: 'breakdown', text: '変更後' }));
    const missing = recordKey('branch', selection.routeId,
      branchKey({ id: BASELINE_BRANCH_ID, revision: book.heads[BASELINE_BRANCH_ID] }));
    function damaged(removal: number) {
      const records = { ...makeRecords([removal], false, '初手', revised) };
      delete records[missing];
      return records;
    }
    const destination = isOnRoute ? selection : { deckId, routeId: null, branchId: null };
    const shared = await store.commit(null, 'other', winner, damaged(ash), destination, 'damage');
    const visible = await store.read(null, 'tab');
    const copies = await store.listConflicts(null);
    expect(shared.selection).toEqual(destination);
    expect(visible.selection).toEqual(selection);
    expect(visible.records).toEqual(damaged(impermanence));
    expect(copies).toEqual([{ id: 'loss', clientId: 'tab', records: localRemoval,
      items: [{ key: recordKey('deck', deckId), operation: 'update' }], outcome: 'unsubmitted', awaitingReceipt: false }]);
    await user.click(undo);
    const reason = 'このルートには読み取れない記録があるため、この操作はできません。';
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);

    async function verifyClient() {
      expect(screen.getByText(conflict)).toBeVisible();
      expect(button('外すのをやめる（無限泡影）')).toBeVisible();
      expect(button('このデッキでは外す（灰流うらら）')).toBeVisible();
      expectMark('灰流うらら');
      await verifyExport(user, words.export, damaged(impermanence));
      await verifyExport(user, words.exportCopy(1), localRemoval);
      expect(await store.read(null, 'tab')).toEqual(visible);
      expect(await store.readShared(null)).toEqual(shared);
      expect(await store.listConflicts(null)).toEqual(copies);
    }
    await verifyClient();
    page.unmount();
    const restored = mount(store);
    await screen.findByText(conflict);
    expect(screen.queryByRole('alert')).toBeNull();
    await verifyClient();
    restored.unmount();
    mount(store, 'fresh');
    await screen.findByRole('button', { name: remove });
    expect(button('外すのをやめる（灰流うらら）')).toBeVisible();
    if (isOnRoute) expectMark('無限泡影');
    else expect(screen.queryByRole('region', { name: '展開の入力' })).toBeNull();
    expect((await store.read(null, 'fresh')).records).toEqual(damaged(ash));
    await verifyExport(user, words.exportCopy(1), localRemoval);
  }, 30_000);

it.each([false, true])('reports a reset after the environment changed (removed elsewhere %s)',
  async withoutAsh => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const base = await store.commit(null, 'tab', await store.read(null, 'tab'),
      otherRemoval, selection, 'seed');
    const view = mount(store);
    const reset = await screen.findByRole('button', { name: '外すのをやめる（灰流うらら）' });
    await store.commit(null, 'other', base, makeRecords([ash], withoutAsh, '別の画面'), selection, 'other');
    await user.click(reset);
    expect(await screen.findByText('灰流うららを外すのをやめました')).toBeVisible();
    expectMark(withoutAsh ? '無限泡影' : both);
    const shared = readLibrary((await store.readShared(null)).records);
    expect(shared.decks[0].warnings.removals).toEqual([]);
    expect(shared.routes[0].title).toBe('別の画面');
    view.unmount();
    mount(store);
    await screen.findByRole('button', { name: remove });
    expectMark(withoutAsh ? '無限泡影' : both);
  });

const concurrentEdits = [
  { outcome: 'same deck warning', concurrent: otherRemoval, shared: otherRemoval,
    isConflict: true, mark: '灰流うらら' },
  { outcome: 'environment warning', concurrent: makeRecords([], true),
    shared: makeRecords([impermanence], true), isConflict: false, mark: '' },
  { outcome: 'unrelated route rename', concurrent: makeRecords([], false, '変更後'),
    shared: makeRecords([impermanence], false, '変更後'), isConflict: false, mark: '灰流うらら' },
];

it.each([
  ...concurrentEdits.map(edit => ({ ...edit, timing: 'before input' })),
  ...concurrentEdits.map(edit => ({ ...edit, timing: 'during commit' })),
  { outcome: 'refused write', concurrent: undefined, shared: initial,
    isConflict: false, mark: both, timing: 'during commit' },
])('reports the queued warning removal’s own outcome with $outcome $timing', async ({
  timing, concurrent, shared, isConflict, mark,
}) => {
  const user = userEvent.setup();
  const store = createMemoryStore();
  const base = await store.commit(null, 'tab', await store.read(null, 'tab'), initial, selection, 'seed');
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const delayed: LibraryStore = { ...store, commit: async (...args) => {
    await waiting;
    if (!concurrent) return { ...base, refusal: { code: 'export-too-large', path: [],
      reason: libraryMessages['export-too-large'] } };
    return store.commit(...args);
  } };
  const page = mount(delayed);
  const control = await screen.findByRole('button', { name: remove });
  if (concurrent && timing === 'before input') {
    await store.commit(null, 'other', base, concurrent, selection, 'other');
  }
  await user.click(control);
  expect(screen.getByText(words.saving)).toBeVisible();
  expect(screen.queryByText(success)).toBeNull();
  expectMark(both);
  if (concurrent && timing === 'during commit') {
    await store.commit(null, 'other', base, concurrent, selection, 'other');
  }
  await act(async () => release());
  expect(screen.queryByText(words.saving)).toBeNull();
  expect(screen.queryByText(words.stale)).toBeNull();
  if (isConflict || !concurrent) {
    expect(screen.queryByText(success)).toBeNull();
    expect(screen.getByText(isConflict ? conflict : libraryMessages['export-too-large'])).toBeVisible();
    expect(button(isConflict ? '外すのをやめる（無限泡影）' : remove)).toHaveFocus();
  } else {
    expect(screen.getByText(success)).toBeVisible();
  }
  expectMark(mark);
  expect((await store.readShared(null)).records).toEqual(shared);
  expect(await store.listConflicts(null)).toHaveLength(isConflict ? 1 : 0);
  if (isConflict) await verifyExport(user, words.export, localRemoval);
  page.unmount();
  const restored = mount(store);
  await screen.findByRole('button', { name: concurrent ? '外すのをやめる（無限泡影）' : remove });
  expectMark(mark);
  expect(screen.queryByText(success)).toBeNull();
  if (!isConflict) return;

  // デッキの競合が残っていても、環境への変更は受け付ける。
  expect(screen.getByText(conflict)).toBeVisible();
  await user.click(button('環境から外す（灰流うらら）'));
  expect(await screen.findByText('灰流うららを環境「試験環境」から外しました')).toBeVisible();
  expect(screen.getByText(conflict)).toBeVisible();
  expectMark('');
  const winner = (await store.readShared(null)).records;
  expect(winner).toEqual(makeRecords([ash], true));
  expect(readLibrary(winner).decks[0].warnings.removals).toEqual([ash]);
  await verifyExport(user, words.export, makeRecords([impermanence], true));
  restored.unmount();
  mount(store, 'fresh');
  await screen.findByRole('button', { name: remove });
  expectMark('無限泡影');
  await verifyExport(user, words.exportCopy(1), localRemoval);
}, 30_000);
