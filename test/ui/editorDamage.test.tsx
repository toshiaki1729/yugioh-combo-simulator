import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import { createDeckDraft } from '../../src/deck';
import { encodeLibrary, exportLibrary, openSavedBranch, readLibrary, recordKey } from '../../src/library';
import { createMemoryStore, type LibraryStore } from '../../src/library/store';
import { BASELINE_BRANCH_ID, getBookRevision, renameBookBranch, startBookFork } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { button, getRoute, tabUntil } from '../routeScreen';

const { deck, opening, catalog, getCard } = scene();
const loadCards = async () => ({ ok: true as const, value: { version: 1, generatedAt: db.generatedAt,
  specialSummonList: db.specialSummonList, cards: catalog.cards.map(card => getCard(card.konamiId)!) } });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const refusal = 'このルートには読み取れない記録があるため、この操作はできません。';
const clientId = 'tab';
const keyboardTimeout = 30_000;

function makeSummon(id: string) {
  const initial = fromSession({ ...scene(), opening: { ...opening, id } });
  return playBook(initial, { kind: 'procedure', procedure: 'normal' },
    { source: opening.hand[0].card.instanceId, slot: 0 });
}

const baseline = makeSummon('first');
const sharedId = baseline.session.nodes[0].executable.id;
const fork = valueOf(startBookFork(baseline.book, BASELINE_BRANCH_ID, { kind: 'window',
  nodeId: sharedId, windowId: baseline.session.state.window!.id }, catalog, getCard));
const child = playBook(fork, { kind: 'procedure', procedure: 'spellTrapSet' },
  { source: opening.hand[2].card.instanceId, slot: 0 });
const first = valueOf(renameBookBranch(child.book, child.ref.id, '魔法をセットする枝'));
const selection = { deckId: deck.deckId, routeId: 'first', branchId: child.ref.id };
const library = {
  decks: [{ name: '試験', draft: createDeckDraft(deck.deckId), revision: '1',
    warnings: { environmentId: 'ranked', additions: [], removals: [] } }],
  environments: [{ id: 'ranked', name: '試験環境', revision: 1, cardIds: [90003] }],
  routes: [
    { id: 'first', title: '初手その一', book: first, catalog },
    { id: 'second', title: '初手その二', book: makeSummon('second').book, catalog },
  ],
};
const records = valueOf(encodeLibrary(library));

// 共有する手の実行部を読めなくする。どの枝からも編集用の盤面を作れないが、手順の表示文は残る。
const key = recordKey('node', selection.routeId, sharedId);
const damaged = JSON.parse(records[key]);
damaged.value.executable = null;
const damagedRecords = { ...records, [key]: ' \n' + JSON.stringify(damaged) + '\t ' };
const deckKey = recordKey('deck', deck.deckId);

function mount(store: LibraryStore) {
  return render(<App loadCards={loadCards} loadAuthored={loadAuthored}
    store={store} clientId={clientId} />);
}

async function seed(hasDamage: boolean) {
  const store = createMemoryStore();
  const empty = await store.read(null, clientId);
  const initial = await store.commit(null, clientId, empty, hasDamage ? damagedRecords : records,
    selection, 'seed');
  return { store, initial, read: () => store.read(null, clientId) };
}

function getRoutePicker() {
  return screen.getByRole('combobox', { name: 'ルート' });
}

it('locks 使わない even before the first move when a pinned card is unreadable', async () => {
  const store = createMemoryStore();
  const empty = await store.read(null, clientId);
  const untouched = fromSession(scene());
  const encoded = valueOf(encodeLibrary({
    ...library,
    routes: [{ id: 'first', title: '初手だけ', book: untouched.book, catalog }],
  }));
  const missing = recordKey('card', 'first', '90001');
  const initial = await store.commit(null, clientId, empty, { ...encoded, [missing]: ' { ' },
    { ...selection, branchId: BASELINE_BRANCH_ID }, 'seed');
  mount(store);
  const toggle = await screen.findByRole('checkbox', { name: '1 枚目の下級を使わない' });
  expect(toggle).toBeDisabled();
  expect(toggle).toHaveAccessibleDescription(refusal);
  expect(await store.read(null, clientId)).toEqual(initial);
});

it('remounts without a replayable branch and persists branch and warning changes without touching damaged records', async () => {
  const user = userEvent.setup();
  const { store, initial, read } = await seed(true);
  const route = readLibrary(initial.records).routes.find(row => row.id === 'first')!;
  for (const id of [BASELINE_BRANCH_ID, child.ref.id]) {
    expect(openSavedBranch(route, id, getCard)).toMatchObject({ ok: false });
  }
  const page = mount(store);
  expect(await screen.findByRole('heading', { name: '魔法をセットする枝' })).toBeVisible();
  expect(getRoutePicker()).toHaveValue('first');
  expect(getRoute().getByText(refusal)).toBeVisible();
  expect(getRoute().getByText('魔法をセットしました。')).toBeVisible();
  expect(getRoute().queryByRole('button', { name: '着地点を記録する' })).toBeNull();
  expect(await read()).toEqual(initial);
  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('heading', { name: '無誘発ルート' })).toHaveFocus();
  expect(getRoute().queryByText('魔法をセットしました。')).toBeNull();
  expect(await read()).toMatchObject({ selection: { ...selection, branchId: BASELINE_BRANCH_ID },
    records: damagedRecords, pending: initial.pending });
  await user.click(button('このデッキでは外す（罠）'));
  expect(button('外すのをやめる（罠）')).toBeVisible();
  expect(getRoute().getByText(refusal)).toBeVisible();
  const changed = await read();
  expect(readLibrary(changed.records).decks[0].warnings.removals).toEqual([90003]);
  expect(changed.records).toEqual({ ...damagedRecords, [deckKey]: changed.records[deckKey] });
  page.unmount();
  mount(store);
  expect(await screen.findByRole('heading', { name: '無誘発ルート' })).toBeVisible();
  expect(button('外すのをやめる（罠）')).toBeVisible();
  expect(getRoute().getByText(refusal)).toBeVisible();
  expect(await read()).toEqual(changed);
});

it('edits another route of the same deck and deletes the locked one only after confirmation', async () => {
  const user = userEvent.setup();
  const { store, initial, read } = await seed(true);
  mount(store);
  await screen.findByRole('heading', { name: '魔法をセットする枝' });
  await user.selectOptions(getRoutePicker(), 'second');
  expect(getRoute().queryByText(refusal)).toBeNull();
  await user.click(button('着地点を記録する'));
  expect(await screen.findByText('着地点を記録しました')).toBeVisible();
  const changed = await read();
  expect(changed.selection.routeId).toBe('second');
  expect(changed.records[key]).toBe(initial.records[key]);
  const second = readLibrary(changed.records).routes.find(row => row.id === 'second')!;
  expect(valueOf(getBookRevision(second.book, BASELINE_BRANCH_ID)).landing).toBeDefined();
  await user.selectOptions(getRoutePicker(), 'first');
  expect(getRoute().getByText(refusal)).toBeVisible();
  await tabUntil(user, 'このルートを削除する', true);
  await user.keyboard('{Enter}');
  expect(button('やめる')).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(button('このルートを削除する')).toHaveFocus();
  expect((await read()).records).toEqual(changed.records);
  await user.keyboard('{Enter}{Tab}');
  expect(button('削除する')).toHaveFocus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryAllByText(refusal)).toHaveLength(0));
  expect(screen.queryByRole('option', { name: '初手その一' })).toBeNull();
  const after = await read();
  expect(after.records[key]).toBeUndefined();
  const remaining = readLibrary(after.records);
  expect(remaining.problems).toEqual([]);
  expect(remaining.routes).toEqual([second]);
}, keyboardTimeout);

it('refuses an unchanged stale editor when another client damaged a shared step before publication', async () => {
  const user = userEvent.setup();
  const { store, initial, read } = await seed(false);
  let complete!: () => void;
  const delayed = new Promise<void>(resolve => { complete = resolve; });
  mount({ ...store, async commit(...args) {
    await delayed;
    return store.commit(...args);
  } });
  expect(await screen.findByRole('heading', { name: '魔法をセットする枝' })).toBeVisible();
  const record = button('着地点を記録する');
  expect(record).toBeEnabled();
  const other = await store.read(null, 'other');
  await store.commit(null, 'other', other, damagedRecords, selection, 'damage');
  const before = await read();
  expect(before.records[key]).not.toBe(initial.records[key]);
  await user.click(record);
  expect(screen.queryByText('着地点を記録しました')).toBeNull();
  await act(async () => complete());
  expect(await getRoute().findByText(refusal)).toBeVisible();
  expect(screen.queryByText('着地点を記録しました')).toBeNull();
  expect(getRoute().queryByRole('button', { name: '着地点を記録する' })).toBeNull();
  expect(await read()).toEqual(before);
});

it('removes the deck and both routes only after confirming deletion from the locked route', async () => {
  const user = userEvent.setup();
  const { store, initial, read } = await seed(true);
  mount(store);
  await screen.findByRole('heading', { name: '魔法をセットする枝' });
  await tabUntil(user, 'このデッキとデッキ内のすべてのルートを削除する', true);
  await user.keyboard('{Enter}');
  expect(button('やめる')).toHaveFocus();
  expect(await read()).toEqual(initial);
  await user.keyboard('{Tab}{Enter}');
  expect(await screen.findByText('削除しました')).toBeVisible();
  expect(screen.queryByRole('region', { name: '展開の入力' })).toBeNull();
  expect(screen.getByRole('region', { name: 'デッキの登録' })).toBeVisible();
  expect(screen.getByRole('searchbox', { name: 'カード名で検索' })).toBeEnabled();
  const after = await read();
  expect(after.records).toEqual({ [recordKey('environment', 'ranked')]:
    records[recordKey('environment', 'ranked')] });
  expect(after.selection.routeId).toBeNull();
}, keyboardTimeout);

it('opens an editable backup as a copy while preserving the damaged original and its sibling', async () => {
  const user = userEvent.setup();
  const { store, initial, read } = await seed(true);
  mount(store);
  const chooseFile = await screen.findByLabelText('コピーとして読み込む');
  await user.upload(chooseFile, new File(['{}'], 'invalid.json', { type: 'application/json' }));
  expect(await screen.findByText('ファイルの内容を読み取れません。書き出したファイルを選んでください。')).toBeVisible();
  expect(screen.queryByText('コピーを開きました')).toBeNull();
  expect(await read()).toEqual(initial);
  const backup = valueOf(exportLibrary(records, { appVersion: 'test', exportedAt: '2026-12-13T00:00:00Z' }));
  await user.upload(chooseFile, new File([backup], 'routes.json', { type: 'application/json' }));
  expect(await screen.findByText('コピーを開きました')).toBeVisible();
  expect(getRoute().queryByText(refusal)).toBeNull();
  const copied = await read();
  expect(copied.records).toMatchObject(initial.records);
  const restored = readLibrary(copied.records);
  expect(restored.routes).toHaveLength(3);
  const copy = restored.routes.find(row => row.id === copied.selection.routeId)!;
  expect(copy.book).toEqual(first);
  expect(copy.id).not.toBe('first');
  const picker = getRoutePicker() as HTMLSelectElement;
  const original = [...picker.options].find(option => option.value === 'first')!;
  expect(picker).toHaveValue(copy.id);
  expect(picker.selectedOptions[0].textContent).not.toBe(original.textContent);
  expect(restored.lockedRoutes?.has('first')).toBe(true);
  await user.click(button('着地点を記録する'));
  expect(await screen.findByText('着地点を記録しました')).toBeVisible();
  const edited = await read();
  expect(edited.records).toMatchObject(initial.records);
  const updated = readLibrary(edited.records).routes.find(row => row.id === copy.id)!;
  expect(updated.book.saveRevision).not.toBe(copy.book.saveRevision);
});

it('dismisses a branch deletion when switching to another healthy copy with the same branch IDs', async () => {
  const user = userEvent.setup();
  const store = createMemoryStore();
  const empty = await store.read(null, clientId);
  const paired = valueOf(encodeLibrary({ ...library,
    routes: [library.routes[0], { ...library.routes[0], id: 'copy' }] }));
  const initial = await store.commit(null, clientId, empty, paired, selection, 'seed');
  mount(store);
  const remove = 'この枝を削除する（魔法をセットする枝）';
  await user.click(await screen.findByRole('button', { name: remove }));
  expect(button('やめる')).toHaveFocus();
  await user.selectOptions(getRoutePicker(), 'copy');
  expect(getRoutePicker()).toHaveValue('copy');
  expect(screen.queryByRole('button', { name: '削除する' })).toBeNull();
  expect(button(remove)).toBeEnabled();
  await user.selectOptions(getRoutePicker(), 'first');
  expect(getRoutePicker()).toHaveValue('first');
  expect(screen.queryByRole('button', { name: '削除する' })).toBeNull();
  expect(button(remove)).toBeEnabled();
  const after = await store.read(null, clientId);
  expect(after.records).toEqual(paired);
  expect(after.pending).toEqual(initial.pending);
});
