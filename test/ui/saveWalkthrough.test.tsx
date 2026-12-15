import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';
import App from '../../src/App';
import type { CardDbLoadResult } from '../../src/carddb/loadCardDb';
import { createMemoryStore, readLibrary, type LibraryStore } from '../../src/library';
import { BASELINE_BRANCH_ID, getBookRevision } from '../../src/moves';
import type { AccountState, FirebaseAccess } from '../../src/storage/firebaseAccess';
import { editorMessages as words } from '../../src/ui/editorMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { FakeRemote } from '../library/syncScene';
import { answerWithKeyboard, getMoveSummaries } from '../routeScreen';
import { pause } from './recoveryScene';
import { selectFile } from './saveWalkthroughFiles';

const owner = 'A';
const loadCards = async (): Promise<CardDbLoadResult> => ({ ok: true, value: {
  version: 1, generatedAt: 'test', specialSummonList: { checkedAt: '2026-11-28', count: 0 },
  cards: [
    { konamiId: 90001, name: '試験の下級', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
    { konamiId: 90002, name: '試験の魔法', kinds: ['spell'], property: 'normal' },
  ],
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const summaries = ['試験の下級を通常召喚しました。', '試験の魔法をセットしました。'];

function createAuth(remote: FakeRemote): FirebaseAccess {
  let state: AccountState = { kind: 'guest', owner: null };
  const listeners = new Set<() => void>();
  function update(next: AccountState) {
    state = next;
    for (const listener of listeners) listener();
    return 'ok' as const;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    signIn: async () => update({ kind: 'account', owner, remote }),
    async signOut(store, displayed, confirmed) {
      expect(displayed.owner).toBe(owner);
      if (!confirmed && (await store.readShared(owner)).pending.length) {
        return 'confirmation-required';
      }
      return update({ kind: 'guest', owner: null });
    },
  };
}

async function reach(user: UserEvent, target: HTMLElement, shift = false) {
  for (let i = 0; i < 150 && document.activeElement !== target; i++) await user.tab({ shift });
  expect(target).toHaveFocus();
}

function openTab(user: UserEvent, store: LibraryStore, clientId: string, auth?: FirebaseAccess) {
  const page = render(<App auth={auth} clientId={clientId} store={store}
    loadCards={loadCards} loadAuthored={loadAuthored} random={() => 0} />);
  const view = within(page.container);
  async function press(name: string, shift = false) {
    const button = await view.findByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    await reach(user, button, shift);
    await user.keyboard('{Enter}');
  }
  async function rename(kind: 'デッキ' | 'ルート', next: string) {
    await press(`${kind}の名前を変える`);
    expect(view.getByRole('textbox', { name: `${kind}の名前` })).toHaveFocus();
    await user.keyboard(`{Control>}a{/Control}${next}{Enter}`);
  }
  return { view, press, rename, close: page.unmount };
}

async function enterRoute(user: UserEvent, tab: ReturnType<typeof openTab>) {
  const { view, press } = tab;
  await reach(user, await view.findByRole('radio', { name: 'すべてのカードを登録する' }));
  await user.keyboard('{ArrowRight}');
  expect(view.getByRole('radio', { name: '一部のカードだけ登録する' })).toBeChecked();
  await reach(user, view.getByRole('searchbox', { name: 'カード名で検索' }));
  await user.keyboard('試験');
  await press('試験の下級をメインに追加');
  await press('試験の魔法をメインに追加');
  await press('ランダムに 5 枚引く');
  await press('通常召喚・セットする');
  await answerWithKeyboard(user, '通常召喚する');
  await answerWithKeyboard(user, '試験の下級');
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  await press('この内容で記録する');
  await press('魔法・罠をセットする');
  await answerWithKeyboard(user, '試験の魔法');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  await press('この内容で記録する');
  await waitFor(() => expect(getMoveSummaries()).toEqual(summaries));
}

it('S26–S28: saves, retries, exports a losing tab and restores pending work by keyboard at 1280px',
  async () => {
    const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    const files: Blob[] = [];
    const url = vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      files.push(blob as Blob);
      return 'blob:test';
    });
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    onTestFinished(() => {
      width.mockRestore();
      url.mockRestore();
      download.mockRestore();
    });
    const user = userEvent.setup();
    const store = createMemoryStore();
    const remote = new FakeRemote();
    const auth = createAuth(remote);
    const published = async () => (await remote.read(owner)).image.records;
    const first = openTab(user, store, 'first', auth);

    // 1. 未ログインで入力した手順は、端末にだけ残る。
    await enterRoute(user, first);
    expect(screen.getByText(words.localOnly)).toHaveRole('status');
    const guest = await store.readShared(null);
    const library = readLibrary(guest.records);
    expect(library.problems).toEqual([]);
    expect(library.decks[0].draft.entries.main.map(row => row.konamiId)).toEqual([90001, 90002]);
    const { book } = library.routes[0];
    const revision = valueOf(getBookRevision(book, BASELINE_BRANCH_ID));
    expect(revision.actions.map(ids => book.nodes[ids.at(-1)!].historical.summary)).toEqual(summaries);
    expect(remote.requests).toEqual([]);

    // 2. 同意だけでは未ログインの記録を送らない。
    await first.press('Google でログインする');
    expect(await screen.findByText('デッキと展開ルートは、Google の Firebase サーバーに保存されます。保存したデータを読み書きできるのは、ログインしたこの Google アカウントだけです。')).toBeVisible();
    expect(screen.getByRole('button', { name: '保存を始める' })).toHaveFocus();
    expect((await store.readShared(owner)).consent).toBe(false);
    expect(remote.requests).toEqual([]);
    await first.press('保存を始める');
    await screen.findByRole('button', { name: '移行しない' });
    expect(screen.getByRole('button', { name: '移行する' })).toHaveFocus();
    expect((await store.readShared(owner)).consent).toBe(true);
    expect(remote.requests).toEqual([]);
    await first.press('移行する');
    expect(await screen.findByText(words.saved)).toHaveRole('status');
    expect(await published()).toEqual(guest.records);
    expect(await store.readShared(owner)).toMatchObject({ records: guest.records, pending: [] });
    expect((await store.readShared(null)).records).toEqual({});
    expect(getMoveSummaries()).toEqual(summaries);

    // 3. 送信の失敗後、同じ変更 ID で再試行する。
    remote.next = 'offline';
    await first.rename('デッキ', '再送するデッキ');
    expect(await screen.findByText(`未保存（${words.reasons.offline}）`)).toHaveRole('status');
    const offline = await store.readShared(owner);
    expect(offline.pending).toHaveLength(1);
    expect(readLibrary(offline.records).decks[0].name).toBe('再送するデッキ');
    expect(await published()).toEqual(guest.records);
    const retry = pause();
    remote.wait = retry.wait;
    await first.press(words.retry, true);
    expect(await screen.findByText(words.saving)).toHaveRole('status');
    expect(screen.queryByText(words.saved)).toBeNull();
    expect(await published()).toEqual(guest.records);
    await retry.release();
    await screen.findByText(words.saved);
    expect(remote.requests.slice(-2).map(row => row.change.id)).toEqual([
      offline.pending[0].id, offline.pending[0].id,
    ]);
    expect(await published()).toEqual(offline.records);
    expect((await store.readShared(owner)).pending).toEqual([]);

    // 4. 同じ版を開いた別タブが付けた名前は、公開版を変えずに書き出せる。
    const second = openTab(user, store, 'second', auth);
    await second.view.findByRole('heading', { name: '無誘発ルート' });
    await first.rename('ルート', '先に保存した名前');
    await first.view.findByText(words.saved);
    const winner = await published();
    expect(readLibrary(winner).routes[0].title).toBe('先に保存した名前');
    await second.rename('ルート', '後から付けた名前');
    expect(await second.view.findByText(`未保存（${words.conflict}）`)).toHaveRole('status');
    await second.press('この画面の変更をファイルに書き出す', true);
    expect(download).toHaveBeenCalledOnce();
    const losing = JSON.parse(await files[0].text()).records;
    expect(losing).toEqual((await store.read(owner, 'second')).records);
    expect(readLibrary(losing).routes[0]).toEqual({
      ...readLibrary(winner).routes[0], title: '後から付けた名前',
    });
    expect(await published()).toEqual(winner);
    second.close();

    // 5. 追加したルートだけを削除する。
    await first.press('新しいルートを作る');
    expect(screen.getByRole('heading', { name: '初手' })).toHaveFocus();
    await first.press('ランダムに 5 枚引く');
    await first.press('作り直す');
    await screen.findByText(words.saved);
    const created = await published();
    expect(readLibrary(created).routes).toHaveLength(2);
    await first.press('このルートを削除する');
    expect(screen.getByText('削除すると元に戻せません。')).toBeVisible();
    expect(screen.getByRole('button', { name: 'やめる' })).toHaveFocus();
    expect(await published()).toEqual(created);
    await user.keyboard('{Tab}{Enter}');
    await screen.findByText(words.deleted);
    await screen.findByText(words.saved);
    expect(await published()).toEqual(winner);

    // 6. 未送信のままのログアウトをやめても、変更は残る。
    remote.next = 'offline';
    await first.rename('デッキ', '未保存のデッキ');
    await screen.findByText(`未保存（${words.reasons.offline}）`);
    const pending = await store.readShared(owner);
    expect(pending.pending).toHaveLength(1);
    await first.press('ログアウトする');
    expect(await screen.findByText('保存していない変更があります。')).toBeVisible();
    expect(screen.getByRole('button', { name: 'やめる' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'ログアウトする' })).toHaveFocus();
    expect(auth.getSnapshot().owner).toBe(owner);
    expect(await store.readShared(owner)).toEqual(pending);
    expect(await published()).toEqual(winner);

    // 7. 書き出した未保存分を空のブラウザに読み込む。ファイル選択の結果だけを差し替える。
    await first.press('ファイルに書き出す', true);
    expect(download).toHaveBeenCalledTimes(2);
    const text = await files[1].text();
    expect(JSON.parse(text).records).toEqual(pending.records);
    await first.press('ログアウトする');
    await screen.findByText('保存していない変更があります。');
    await user.keyboard('{Tab}{Enter}');
    await screen.findByRole('button', { name: 'Google でログインする' });
    expect(auth.getSnapshot().owner).toBeNull();
    expect(await store.readShared(owner)).toEqual(pending);
    first.close();
    const fresh = createMemoryStore();
    const target = openTab(user, fresh, 'restore');
    const file = new File([text], 'library.json', { type: 'application/json' });
    await selectFile(user, file);
    expect(await screen.findByRole('button', { name: 'やめる' })).toHaveFocus();
    expect((await fresh.readShared(null)).records).toEqual({});
    await user.keyboard('{Tab}{Enter}');
    await screen.findByText('ファイルを読み込みました');
    const restored = await fresh.readShared(null);
    expect(restored.records).toEqual(pending.records);
    expect(readLibrary(restored.records).decks[0].name).toBe('未保存のデッキ');
    expect(readLibrary(restored.records).routes).toEqual(readLibrary(winner).routes);
    target.close();
    openTab(user, fresh, 'restore');
    await screen.findByRole('heading', { name: '無誘発ルート' });
    expect(getMoveSummaries()).toEqual(summaries);
    expect(await published()).toEqual(winner);
  }, 60_000);
