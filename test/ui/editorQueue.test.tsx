import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { createDeckDraft, setRegistration } from '../../src/deck';
import {
  createMemoryStore, encodeLibrary, exportLibrary, libraryMessages, readLibrary, recordKey,
  renameLibraryItem, type LibraryStore,
} from '../../src/library';
import { BASELINE_BRANCH_ID, getBookRevision } from '../../src/moves';
import { editorMessages } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { FakeRemote } from '../library/syncScene';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { button } from '../routeScreen';

const { deck, opening, catalog, getCard } = scene();
const loadCards = async () => ({ ok: true as const, value: { version: 1, generatedAt: db.generatedAt,
  specialSummonList: db.specialSummonList, cards: catalog.cards.map(card => getCard(card.konamiId)!) } });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const baseline = playBook(fromSession(scene()), { kind: 'procedure', procedure: 'normal' },
  { source: opening.hand[0].card.instanceId, slot: 0 });
const selection = { deckId: deck.deckId, routeId: 'route', branchId: BASELINE_BRANCH_ID };
const records = valueOf(encodeLibrary({
  decks: [{ name: '試験', draft: setRegistration(createDeckDraft(deck.deckId), 'partial'),
    revision: '1', warnings: { environmentId: 'ranked', additions: [], removals: [] } }],
  environments: [{ id: 'ranked', name: '試験環境', revision: 1, cardIds: [90003] }],
  routes: [{ id: 'route', title: '初手', book: baseline.book, catalog }],
}));

async function delayCommits(initial = records) {
  const store = createMemoryStore();
  const read = (owner = 'A') => store.read(owner, 'tab');
  const saved = await store.commit('A', 'tab', await read(), initial, selection, 'seed');
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const delayed: LibraryStore = {
    ...store,
    commit: vi.fn(async (...args: Parameters<LibraryStore['commit']>) => {
      await waiting;
      return store.commit(...args);
    }),
  };
  const remote = new FakeRemote();
  const page = (owner: string) => <App store={delayed} remote={remote} clientId="tab"
    owner={owner} loadCards={loadCards} loadAuthored={loadAuthored} />;
  return { store, delayed, read, saved, remote, page, finish: () => act(async () => finish()) };
}

async function changeSize(user: ReturnType<typeof userEvent.setup>) {
  const size = await screen.findByRole('spinbutton', { name: 'メインデッキの枚数' });
  await user.clear(size);
  await user.type(size, '55');
  expect(size).toHaveValue(55);
  expect(screen.getByText(editorMessages.saving)).toBeVisible();
}

it.each(['landing', 'card'].flatMap(operation =>
  ['same record', 'independent record', 'refusal'].map(outcome => ({ operation, outcome })),
))('announces the queued $operation only after acceptance with $outcome', async ({ operation, outcome }) => {
  const user = userEvent.setup();
  const { page, read, saved, finish, store } = await delayCommits();
  const view = render(page('A'));
  const isLanding = operation === 'landing';
  const message = isLanding ? '着地点を記録しました' : '下級をメインデッキに追加しました（現在 1 枚）';
  if (!isLanding) await user.type(await screen.findByRole('searchbox', { name: 'カード名で検索' }), '下級');
  const name = isLanding ? '着地点を記録する' : '下級をメインに追加';
  await user.click(await screen.findByRole('button', { name }));
  expect(screen.getByText(editorMessages.saving)).toBeVisible();
  expect(screen.queryByText(message)).toBeNull();
  if (outcome === 'refusal') {
    vi.spyOn(store, 'commit').mockResolvedValueOnce({ ...saved, refusal: {
      code: 'export-too-large', path: [], reason: libraryMessages['export-too-large'],
    } });
  } else {
    const target = isLanding === (outcome === 'same record')
      ? { kind: 'route', id: 'route' } as const : { kind: 'deck', id: deck.deckId } as const;
    const library = { ...readLibrary(records), originals: records };
    const changed = valueOf(renameLibraryItem(library, target, '別の画面'));
    await store.commit('A', 'other', saved, valueOf(encodeLibrary(changed)), selection, 'other');
  }
  await finish();
  const accepted = outcome === 'independent record';
  if (accepted) expect(screen.getByText(message)).toBeVisible();
  else expect(screen.queryByText(message)).toBeNull();
  const hasChange = (library: ReturnType<typeof readLibrary>) => isLanding
    ? !!valueOf(getBookRevision(library.routes[0].book, BASELINE_BRANCH_ID)).landing
    : library.decks[0].draft.entries.main.length === 1;
  expect(hasChange(readLibrary((await store.readShared('A')).records))).toBe(accepted);
  expect(hasChange(readLibrary((await read()).records))).toBe(outcome !== 'refusal');
  view.unmount();
  render(page('A'));
  await screen.findByRole('heading', { name: '無誘発ルート' });
  expect(screen.queryByText(message)).toBeNull();
});

it('merges the recovery copy with the last queued deck edit', async () => {
  const user = userEvent.setup();
  const key = recordKey('card', 'route', '90001');
  const { page, read, finish } = await delayCommits({ ...records, [key]: ' { ' });
  render(page('A'));
  await changeSize(user);
  const backup = valueOf(exportLibrary(records, { exportedAt: 'now', appVersion: 'test' }));
  await user.upload(screen.getByLabelText('コピーとして読み込む'),
    new File([backup], 'backup.json', { type: 'application/json' }));
  expect(screen.queryByText(editorMessages.openedCopy)).toBeNull();
  await finish();
  expect(await screen.findByText(editorMessages.openedCopy)).toBeVisible();
  const saved = await read();
  expect(saved.records[key]).toBe(' { ');
  const library = readLibrary(saved.records);
  expect(library.routes).toHaveLength(2);
  const original = library.decks.find(row => row.draft.deckId === deck.deckId);
  expect(original?.draft.partialMainSize).toBe(55);
});

it('drains queued edits to the previous owner without uploading under the new owner', async () => {
  const user = userEvent.setup();
  const { page, read, store, finish, delayed, remote } = await delayCommits();
  await store.consent('A', 'tab', true);
  const view = render(page('A'));
  await changeSize(user);
  expect(delayed.commit).toHaveBeenCalledOnce();
  view.rerender(page('B'));
  expect(await screen.findByRole('radio', { name: '一部のカードだけ登録する' })).not.toBeChecked();
  view.rerender(page('A'));
  expect(screen.getByText(editorMessages.loading)).toBeVisible();
  await finish();
  const saved = await read();
  expect(readLibrary(saved.records).decks[0].draft.partialMainSize).toBe(55);
  expect((await read('B')).records).toEqual({});
  expect(remote.requests).toEqual([]);
  expect(await screen.findByRole('spinbutton', { name: 'メインデッキの枚数' })).toHaveValue(55);
});

it('does not announce or apply a refused warning change during a delayed landing', async () => {
  const user = userEvent.setup();
  const { page, read, saved, finish, delayed } = await delayCommits();
  render(page('A'));
  await user.click(await screen.findByRole('button', { name: '着地点を記録する' }));
  await user.click(button('このデッキでは外す（罠）'));
  expect(screen.getByText(editorMessages.busy)).toBeVisible();
  expect(screen.queryByText('罠をこのデッキでは外しました')).toBeNull();
  expect(button('このデッキでは外す（罠）')).toBeEnabled();
  expect(await read()).toEqual(saved);
  await finish();
  await waitFor(() => expect(screen.queryByText(editorMessages.saving)).toBeNull());
  expect(delayed.commit).toHaveBeenCalledOnce();
  expect(readLibrary((await read()).records).decks[0].warnings.removals).toEqual([]);
  await user.click(button('このデッキでは外す（罠）'));
  expect(await screen.findByText('罠をこのデッキでは外しました')).toBeVisible();
  expect(readLibrary((await read()).records).decks[0].warnings.removals).toEqual([90003]);
});

it('waits for local acceptance before applying and announcing a warning change', async () => {
  const user = userEvent.setup();
  const { page, read, saved, finish, store } = await delayCommits();
  const reason = libraryMessages['export-too-large'];
  vi.spyOn(store, 'commit').mockResolvedValueOnce({
    ...saved, refusal: { code: 'export-too-large', path: [], reason },
  });
  render(page('A'));
  await user.click(await screen.findByRole('button', { name: 'このデッキでは外す（罠）' }));
  expect(screen.getByText(editorMessages.saving)).toBeVisible();
  expect(screen.queryByText('罠をこのデッキでは外しました')).toBeNull();
  expect(button('このデッキでは外す（罠）')).toBeEnabled();
  await finish();
  expect(await screen.findByText(reason)).toBeVisible();
  expect(screen.queryByText('罠をこのデッキでは外しました')).toBeNull();
  expect(button('このデッキでは外す（罠）')).toBeEnabled();
  expect(await read()).toEqual(saved);
});
