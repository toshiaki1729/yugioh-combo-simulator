import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import { branchKey } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import { createLibraryDeck, createMemoryStore, encodeLibrary, readLibrary, recordKey, removeLibraryItem,
  type LibraryStore } from '../../src/library';
import { BASELINE_BRANCH_ID, deleteBookBranch, renameBookBranch, startBookFork } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from '../library/roundTrip';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { button, tabUntil } from '../routeScreen';

const { deck, opening, catalog, getCard } = scene();
const loadCards = async () => ({ ok: true as const, value: { version: 1, generatedAt: db.generatedAt,
  specialSummonList: db.specialSummonList, cards: catalog.cards.map(card => getCard(card.konamiId)!) } });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const clientId = 'tab';

function mount(store: LibraryStore) {
  return render(<App loadCards={loadCards} loadAuthored={loadAuthored} store={store} clientId={clientId} />);
}

function makeRoute() {
  const base = playBook(fromSession(scene()), { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[0].card.instanceId, slot: 0 });
  const fork = valueOf(startBookFork(base.book, BASELINE_BRANCH_ID, { kind: 'window',
    nodeId: base.session.nodes[0].executable.id, windowId: base.session.state.window!.id }, catalog, getCard));
  const child = playBook(fork, { kind: 'procedure', procedure: 'spellTrapSet' },
    { source: opening.hand[2].card.instanceId, slot: 0 });
  const book = valueOf(renameBookBranch(child.book, child.ref.id, '別の枝'));
  const { id, records } = roundTrip(book, catalog);
  const withoutBranch = roundTrip(valueOf(deleteBookBranch(book, child.ref.id)), catalog).records;
  const selection = { deckId: deck.deckId, routeId: id, branchId: child.ref.id };
  return { records, selection, withoutBranch, baseline: { ...selection, branchId: BASELINE_BRANCH_ID } };
}

it('opens the baseline when another tab deleted the branch before selection and keeps it editable after reload',
  async () => {
    const user = userEvent.setup();
    const { records, withoutBranch, baseline } = makeRoute();
    const store = createMemoryStore();
    const initial = await store.commit(null, clientId, await store.read(null, clientId), records, baseline, 'seed');
    const page = mount(store);
    await screen.findByRole('heading', { name: '無誘発ルート' });
    await tabUntil(user, '開く（別の枝）');
    const changed = await store.commit(null, 'other', initial, withoutBranch, baseline, 'delete');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('選んだ枝が見つかりません。')).toBeVisible();
    expect(screen.getByRole('heading', { name: '無誘発ルート' })).toBeVisible();
    expect(await store.read(null, clientId)).toMatchObject({
      selection: baseline, pending: changed.pending, records: withoutBranch,
    });
    page.unmount();
    mount(store);
    await screen.findByRole('heading', { name: '無誘発ルート' });
    await user.click(button('着地点を記録する'));
    expect(await screen.findByText('着地点を記録しました')).toBeVisible();
    expect((await store.read(null, clientId)).pending).toHaveLength(changed.pending.length + 1);
  });

it('restores an already stale branch selection without writing a replacement route', async () => {
  const { selection, withoutBranch } = makeRoute();
  const store = createMemoryStore();
  const initial = await store.commit(null, clientId, await store.read(null, clientId),
    withoutBranch, selection, 'legacy');
  mount(store);
  expect(await screen.findByRole('heading', { name: '無誘発ルート' })).toBeVisible();
  expect(screen.getByText('選んだ枝が見つかりません。')).toBeVisible();
  expect(button('着地点を記録する')).toBeEnabled();
  expect(await store.read(null, clientId)).toEqual(initial);
});

it.each([
  { order: 'before', hasCopy: false }, { order: 'during', hasCopy: false },
  { order: 'before', hasCopy: true }, { order: 'during', hasCopy: true },
])('reports a branch deleted $order an independent deck edit and commits the fallback (copy $hasCopy)',
  async ({ order, hasCopy }) => {
    const user = userEvent.setup();
    const { records, selection, baseline, withoutBranch } = makeRoute();
    const store = createMemoryStore();
    const initial = await store.commit(null, clientId, await store.read(null, clientId),
      records, selection, 'seed');
    if (hasCopy) {
      const withEnvironment = (name: string) => valueOf(encodeLibrary({
        ...readLibrary(records), originals: records,
        environments: [{ id: 'test', name, revision: 1, cardIds: [] }],
      }));
      await store.commit(null, 'other', initial, withEnvironment('先'), selection, 'winner');
      const copy = await store.commit(null, clientId, initial, withEnvironment('後'), selection, 'loss');
      expect(copy.isLocalConflict).toBe(true);
    }
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const page = mount({ ...store, commit: async (...args) => {
      await gate;
      return store.commit(...args);
    } });
    await screen.findByRole('heading', { name: '別の枝' });
    const remove = () => store.commit(null, 'other', initial, withoutBranch, baseline, 'delete');
    if (order === 'before') await remove();
    const partial = { name: '一部のカードだけ登録する' };
    await user.click(screen.getByRole('radio', partial));
    expect(screen.getByText('保存しています')).toBeVisible();
    if (order === 'during') await remove();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByText('保存しています')).toBeNull());
    expect(screen.getByRole('heading', { name: '無誘発ルート' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('選んだ枝が見つかりません。');
    expect(screen.getByRole('radio', partial)).toBeChecked();
    const saved = await store.readShared(null);
    expect(saved.selection).toEqual(baseline);
    expect(saved.pending).toHaveLength(hasCopy ? 4 : 3);
    const visible = await store.read(null, clientId);
    expect(visible.selection).toEqual(baseline);
    expect(visible.selectionProblem?.code).toBe('selection-branch-missing');
    if (hasCopy) expect(readLibrary(visible.records).environments[0].name).toBe('後');
    expect(saved.conflict).toBe(false);
    expect(readLibrary(saved.records).decks[0].draft.registration).toBe('partial');
    page.unmount();
    mount(store);
    expect(await screen.findByRole('heading', { name: '無誘発ルート' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '開く（別の枝）' })).toBeNull();
    expect(button('着地点を記録する')).toBeEnabled();
  });

it.each(['deck', 'route'] as const)('drops a deleted %s selection without changing records', async kind => {
  const { selection, records } = makeRoute();
  const library = readLibrary(records);
  const id = kind === 'deck' ? selection.deckId : selection.routeId;
  const removed = valueOf(encodeLibrary(valueOf(removeLibraryItem(library, { kind, id }, true))));
  const store = createMemoryStore();
  const initial = await store.commit(null, clientId, await store.read(null, clientId), records, selection, 'seed');
  const expected = { deckId: kind === 'deck' ? null : selection.deckId, routeId: null, branchId: null };
  const changed = await store.commit(null, 'other', initial, removed, expected, 'delete');
  const result = await store.select(null, clientId, selection);
  expect(result.selection).toEqual(expected);
  expect(result.selectionProblem?.code).toEqual(`selection-${kind}-missing`);
  expect(await store.read(null, clientId)).toMatchObject({
    records: removed, pending: changed.pending, selection: expected,
  });
  mount(store);
  expect(await screen.findByText(result.selectionProblem!.reason)).toBeVisible();
  expect(screen.queryByRole('region', { name: '展開の入力' })).toBeNull();
  expect(screen.getByRole('region', { name: 'デッキの登録' })).toBeVisible();
});

it('keeps a damaged head distinct from a deleted branch', async () => {
  const { selection, records, baseline } = makeRoute();
  const { book } = readLibrary(records).routes[0];
  const key = branchKey({ id: selection.branchId, revision: book.heads[selection.branchId] });
  const damaged = { ...records };
  delete damaged[recordKey('branch', selection.routeId, key)];
  const store = createMemoryStore();
  await store.commit(null, clientId, await store.read(null, clientId), damaged, baseline, 'seed');
  const current = await store.select(null, clientId, selection);
  expect(current.selection).toEqual(selection);
  expect(current.selectionProblem).toBeUndefined();
  mount(store);
  await screen.findAllByText('このルートには読み取れない記録があるため、この操作はできません。');
  expect(screen.queryByText('選んだ枝が見つかりません。')).toBeNull();
});

it('offers the surviving deck from the placeholder when the stored deck was deleted', async () => {
  const user = userEvent.setup();
  const { selection } = makeRoute();
  const library = valueOf(createLibraryDeck(readLibrary({}), createDeckDraft('other'), '別のデッキ'));
  const records = valueOf(encodeLibrary(library));
  const store = createMemoryStore();
  const initial = await store.commit(null, clientId, await store.read(null, clientId), records, selection, 'legacy');
  mount(store);
  const picker = await screen.findByRole('combobox', { name: 'デッキ' });
  expect(picker).toHaveValue('');
  expect(screen.getByText('選んだデッキが見つかりません。')).toBeVisible();
  await user.selectOptions(picker, 'other');
  expect(await screen.findByRole('region', { name: 'デッキの登録' })).toBeVisible();
  expect(screen.queryByText('選んだデッキが見つかりません。')).toBeNull();
  expect(await store.read(null, clientId)).toMatchObject({
    records, pending: initial.pending, selection: { deckId: 'other', routeId: null },
  });
});
