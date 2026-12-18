import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import type { BranchId } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import {
  createMemoryStore, encodeLibrary, readLibrary, renameLibraryItem, type LibraryStore,
} from '../../src/library';
import { BASELINE_BRANCH_ID, getBookRevision, readGoalRevision } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { ash, impermanence } from '../routeBranchScene';
import { getEditResult, makeS20Book, s20Catalog } from '../routeEditScene';
import {
  acceptWithKeyboard, answerWithKeyboard, getRouteStatus, getZoneRows, tabToCandidates, tabUntil,
} from '../routeScreen';
import { warningCardDb } from '../routeWarningsScene';

const { book } = makeS20Book();
const { deckId } = book.deck;
const selection = { deckId, routeId: 'route', branchId: BASELINE_BRANCH_ID };
const loadCards = async () => ({ ok: true as const, value: { version: 1, generatedAt: 'test',
  cards: [ash, impermanence].map(id => warningCardDb.getCard(id)!) } });
const loadAuthored = () => ({ ok: true as const, value: s20Catalog });
const initial = valueOf(encodeLibrary({
  decks: [{ name: '試験', draft: createDeckDraft(deckId), revision: '1',
    warnings: { environmentId: 'ranked', additions: [], removals: [ash] } }],
  environments: [{ id: 'ranked', name: '試験環境', revision: 1, cardIds: [ash, impermanence] }],
  routes: [{ id: 'route', title: '初手', book, catalog: s20Catalog }],
}));

async function mount(store: LibraryStore) {
  const view = render(<App loadCards={loadCards} loadAuthored={loadAuthored} store={store}
    clientId="tab" />);
  await screen.findByRole('region', { name: '展開の入力' });
  return view;
}

function expectWarnings(cards: string) {
  const mark = document.querySelector('.MoveList .ResponsePoint .ResponsePoint-able');
  expect(mark?.textContent).toBe(`この時点で撃てる誘発: ${cards}`);
}

it('C56 keeps a searched deck addition when another tab removes the excluded card from the environment',
  async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    const base = await store.commit(null, 'tab', await store.read(null, 'tab'), initial, selection, 'seed');
    const view = await mount(store);
    expectWarnings('無限泡影');
    await tabUntil(user, '誘発を追加する');
    await user.keyboard('{Enter}うらら');
    await tabUntil(user, 'このデッキだけに追加する（灰流うらら）');
    const library = readLibrary(base.records);
    const changed = { ...library.environments[0], revision: 2, cardIds: [impermanence] };
    await store.commit(null, 'other', base,
      valueOf(encodeLibrary({ ...library, originals: base.records, environments: [changed] })),
      selection, 'remove');
    await user.keyboard('{Enter}');
    const success = '灰流うららをこのデッキで警戒します';
    expect(await screen.findByText(success)).toBeVisible();
    expectWarnings('無限泡影・灰流うらら');
    const saved = readLibrary((await store.readShared(null)).records);
    expect(saved.environments).toEqual([changed]);
    expect(saved.decks[0].warnings).toEqual({ environmentId: 'ranked', additions: [ash], removals: [] });
    view.unmount();

    await mount(store);
    expect(screen.queryByText(success)).toBeNull();
    expectWarnings('無限泡影・灰流うらら');
    await tabUntil(user, '誘発を追加する');
    await user.keyboard('{Enter}うらら');
    await tabUntil(user, '環境に追加する（灰流うらら）');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('灰流うららを環境「試験環境」に追加しました')).toBeVisible();
    const restored = readLibrary((await store.readShared(null)).records);
    expect(restored.environments[0].cardIds).toEqual([impermanence, ash]);
    expect(restored.decks[0].warnings).toEqual(saved.decks[0].warnings);
    expectWarnings('無限泡影・灰流うらら');
  }, 60_000);

it('C57 preserves the corrected branch names, focus and goal announcement across independent merges',
  async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    await store.commit(null, 'tab', await store.read(null, 'tab'), initial, selection, 'seed');
    const view = await mount(store);
    async function renameDeckElsewhere(name: string) {
      const base = await store.readShared(null);
      const library = { ...readLibrary(base.records), originals: base.records };
      const changed = valueOf(renameLibraryItem(library, { kind: 'deck', id: deckId }, name));
      await store.commit(null, 'other', base, valueOf(encodeLibrary(changed)), selection, name);
    }

    await tabUntil(user, 'この操作を直す（3 手目: 十二獣モルモラットの①の効果を解決しました）');
    await user.keyboard('{Enter}{Enter}');
    await acceptWithKeyboard(user);
    await tabToCandidates(user);
    await answerWithKeyboard(user, '検証用の十二獣デッキ');
    expect(document.activeElement).toHaveTextContent('この内容で記録する');
    await renameDeckElsewhere('別の画面で変更');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('3 本の枝を直しました。');
    const branch = '灰流うらら（十二獣ブルホーンの②の効果に）';
    expect(getEditResult()).toEqual(['3 本の枝を直しました。', '直した枝', '無誘発ルート',
      `${branch}（1 本目）`, `${branch}（2 本目）`]);
    expect(document.querySelector('.EditBranchLists-result')).toHaveFocus();
    const corrected = readLibrary((await store.readShared(null)).records);
    expect(corrected.decks[0].name).toBe('別の画面で変更');
    const heads = corrected.routes[0].book.heads;
    expect(Object.keys(heads)).toEqual(Object.keys(book.heads));
    for (const id of Object.keys(heads) as BranchId[]) {
      const revision = valueOf(getBookRevision(corrected.routes[0].book, id));
      expect(revision.branch.previousRevision).toBe(book.heads[id]);
      expect(revision.change).toEqual({ kind: 'replace', actionIndex: 2 });
    }

    await tabUntil(user, '段階を追加する');
    await renameDeckElsewhere('さらに変更');
    await user.keyboard('{Enter}');
    const goals = within(screen.getByRole('region', { name: '目標と比較' }));
    expect(goals.getByRole('status')).toHaveTextContent('目標を変えました');
    expect(goals.getByRole('textbox', { name: '段階の名前' })).toHaveFocus();
    view.unmount();

    await mount(store);
    const restored = readLibrary((await store.read(null, 'tab')).records);
    expect(restored.decks[0].name).toBe('さらに変更');
    expect(restored.routes[0].book.heads).toEqual(heads);
    expect(readGoalRevision(restored.routes[0].book.goals)?.tiers)
      .toEqual([{ name: '理想', conditions: [] }]);
    expect(getZoneRows('墓地')).toContain('検証用の十二獣');
    expect(screen.getByRole('textbox', { name: '段階の名前' })).toHaveValue('理想');
    expect(getEditResult()).toEqual([]);
    expect(getRouteStatus()).toBeEmptyDOMElement();
    expect(screen.queryByText('目標を変えました')).toBeNull();
  }, 60_000);
