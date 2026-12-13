import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';
import App from '../../src/App';
import { createDeckDraft, setRegistration } from '../../src/deck';
import * as library from '../../src/library';
import {
  createMemoryStore, encodeLibrary, exportLibrary, parseLibraryExport, readLibrary,
  type LibraryStore, type StoreSnapshot,
} from '../../src/library';
import { BASELINE_BRANCH_ID, recordBookLanding } from '../../src/moves';
import { editorMessages } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from '../library/roundTrip';
import { checkExport, FakeRemote } from '../library/syncScene';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { tabUntil } from '../routeScreen';

const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: 'test', cards: [],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const size = { name: 'メインデッキの枚数' };
const download = { name: editorMessages.export };
const draft = setRegistration(createDeckDraft('private'), 'partial');
const initial = valueOf(encodeLibrary({
  decks: [{ name: 'A', draft, warnings: { environmentId: null, additions: [], removals: [] },
    revision: '1' }],
  routes: [], environments: [],
}));

const timings = ['before switching', 'while away', 'after returning'];

function delayFailure(store: LibraryStore) {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const fail = () => act(async () => release());
  const commit = vi.fn<LibraryStore['commit']>(async () => {
    await waiting;
    throw new Error('quota');
  });
  return { fail, delayed: { ...store, commit } };
}

it.each(timings)(
  'keeps the last edit private and exportable if the write fails %s', async timing => {
    const store = createMemoryStore();
    const empty = await store.read('A', 'tab');
    await store.commit('A', 'tab', empty, initial, { ...empty.selection, deckId: draft.deckId }, 'seed');
    await store.consent('A', 'tab', true);
    const remote = new FakeRemote();
    const { fail, delayed } = delayFailure(store);
    const page = (owner: string | null) => <App store={delayed} owner={owner} clientId="tab"
      remote={remote} loadCards={loadCards} loadAuthored={loadAuthored} />;
    const user = userEvent.setup();
    const view = render(page('A'));
    const field = await screen.findByRole('spinbutton', size);
    await user.clear(field);
    await user.type(field, '55');
    expect(field).toHaveValue(55);
    expect(delayed.commit).toHaveBeenCalledOnce();
    if (timing === 'before switching') {
      await fail();
      expect(await screen.findByText(editorMessages.memoryOnly)).toBeVisible();
    }
    for (const owner of ['B', null]) {
      view.rerender(page(owner));
      expect(await screen.findByRole('radio', { name: '一部のカードだけ登録する' })).not.toBeChecked();
      if (timing === 'while away' && owner === 'B') await fail();
      expect(screen.queryByRole('spinbutton', size)).toBeNull();
      expect(screen.queryByText(editorMessages.memoryOnly)).toBeNull();
      expect(screen.queryByRole('button', download)).toBeNull();
      expect(await store.read(owner, 'tab')).toMatchObject({ records: {}, pending: [], consent: false });
    }
    view.rerender(page('A'));
    if (timing === 'after returning') {
      expect(screen.getByText(editorMessages.loading)).toBeVisible();
      await fail();
    }
    expect(await screen.findByRole('spinbutton', size)).toHaveValue(55);
    expect(screen.getByText(editorMessages.memoryOnly)).toBeVisible();
    expect(remote.requests).toEqual([]);
    let blob: Blob | undefined;
    const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(value => {
      blob = value as Blob;
      return 'blob:test';
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await tabUntil(user, editorMessages.export);
      expect(screen.getByRole('button', download)).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(click).toHaveBeenCalledOnce();
    } finally {
      url.mockRestore();
      click.mockRestore();
    }
    view.unmount();
    render(page('A'));
    expect(await screen.findByRole('spinbutton', size)).toHaveValue(40);
    expect(screen.queryByText(editorMessages.memoryOnly)).toBeNull();
    expect((await store.read('A', 'tab')).records).toEqual(initial);
    const { records } = valueOf(parseLibraryExport(await blob!.text()));
    const [original] = readLibrary(initial).decks;
    const edited = { ...original, revision: '4',
      draft: { ...original.draft, revision: draft.revision + 3, partialMainSize: 55 } };
    expect(records).toEqual(valueOf(encodeLibrary({ decks: [edited], routes: [], environments: [] })));
    expect(readLibrary(records).decks).toEqual([edited]);
    expect(remote.requests).toEqual([]);
  });

// カードデータを読めない場合の書き出しボタンは T63。ここでは画面に渡った原文を検査する。
function observeOpenedSnapshots() {
  const snapshots: StoreSnapshot[] = [];
  const createClient = library.createLibraryClient;
  const factory = vi.spyOn(library, 'createLibraryClient').mockImplementation(options => {
    const client = createClient(options);
    return { ...client, open: async owner => {
      const snapshot = await client.open(owner);
      snapshots.push(snapshot);
      return snapshot;
    } };
  });
  onTestFinished(() => factory.mockRestore());
  return snapshots;
}

it.each(timings)(
  'retains the selected landing for export without card data when the write fails %s', async timing => {
    const session = scene();
    const played = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
      { source: session.opening.hand[0].card.instanceId, slot: 0 });
    const { id, records } = roundTrip(played.book, session.catalog);
    const landed = valueOf(recordBookLanding(played)).book;
    const selection = { deckId: session.deck.deckId, routeId: id, branchId: BASELINE_BRANCH_ID };
    const store = createMemoryStore();
    await store.commit('A', 'tab', await store.read('A', 'tab'), records, selection, 'seed');
    const saved = await store.consent('A', 'tab', true);
    const { fail, delayed } = delayFailure(store);
    const remote = new FakeRemote();
    const opened = observeOpenedSnapshots();
    const missing = 'cards.ja.json を読み込めませんでした（HTTP 404）。';
    const unavailable = async () => ({ ok: false as const, code: 'card-db-http-error', reason: missing });
    const ready = async () => ({ ok: true as const, value: { version: 1, generatedAt: db.generatedAt,
      specialSummonList: db.specialSummonList,
      cards: session.catalog.cards.map(card => session.getCard(card.konamiId)!) } });
    const page = (owner: string | null, canLoad = false) => <App store={delayed} owner={owner}
      clientId="tab" remote={remote} loadCards={canLoad ? ready : unavailable} loadAuthored={loadAuthored} />;
    const user = userEvent.setup();
    const view = render(page('A', true));
    await user.click(await screen.findByRole('button', { name: '着地点を記録する' }));
    expect(delayed.commit).toHaveBeenCalledOnce();
    const [, , , latest, , changeId] = delayed.commit.mock.calls[0];
    expect(readLibrary(latest).routes[0].book).toEqual(landed);
    if (timing === 'before switching') {
      await fail();
      await screen.findByText(editorMessages.memoryOnly);
    }
    for (const owner of ['B', null]) {
      view.rerender(page(owner));
      await screen.findByRole('radio', { name: '一部のカードだけ登録する' });
      if (timing === 'while away' && owner === 'B') await fail();
      const other = opened.at(-1)!;
      expect(other).toEqual(await store.read(owner, 'tab'));
      checkExport(other, {});
      expect(screen.queryByRole('button', download)).toBeNull();
    }
    view.rerender(page('A'));
    if (timing === 'after returning') {
      expect(screen.getByText(editorMessages.loading)).toBeVisible();
      await fail();
    }
    await screen.findByText(missing);
    expect(opened.map(row => row.owner)).toEqual(['A', 'B', null, 'A']);
    const retained = opened.at(-1)!;
    const entries = Object.keys(latest).filter(key => latest[key] !== records[key])
      .map(key => ({ key, value: latest[key], baseRevision: saved.revisions[key] ?? null }));
    const revisions = { ...saved.revisions };
    for (const { key } of entries) revisions[key] = changeId;
    expect(retained).toEqual({ ...saved, records: latest, revisions, selection,
      pending: [...saved.pending, { id: changeId, entries }] });
    const file = valueOf(exportLibrary(retained.records, { appVersion: 'test', exportedAt: 'now' }));
    view.unmount();
    render(page('A'));
    await screen.findByText(missing);
    expect(opened.at(-1)).toEqual(saved);
    const parsed = valueOf(parseLibraryExport(file));
    expect(parsed.records).toEqual(latest);
    expect(readLibrary(parsed.records).routes[0].book).toEqual(landed);
    expect(remote.requests).toEqual([]);
  });
