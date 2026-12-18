import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import type { CardDbLoadResult } from '../../src/carddb/loadCardDb';
import { readLibrary } from '../../src/library';
import { BASELINE_BRANCH_ID, getBookRevision } from '../../src/moves';
import { createIndexedDbStore } from '../../src/storage/indexedDbStore';
import { getTreeRows } from '../routeBranchScene';
import { getTreeGoals } from '../routeGoalScene';
import { button, getMoveSummaries, getRouteStatus, getZoneRows } from '../routeScreen';
import { answerByMouse, writeBreakdown } from '../trialScreenScene';

const cards: CardDbLoadResult = { ok: true, value: {
  version: 1, generatedAt: 'test', specialSummonList: { checkedAt: '2026-11-28', count: 0 },
  cards: [
    { konamiId: 90001, name: '試験の下級', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
    { konamiId: 90002, name: '試験の魔法', kinds: ['spell'], property: 'normal' },
    { konamiId: 13631, name: '無限泡影', kinds: ['trap'], property: 'normal' },
  ],
} };
const loadCards = async () => cards;
const forkName = '無限泡影（試験の下級の通常召喚後に）';
const timeout = 60_000;

async function makeOpening(user: UserEvent) {
  const search = await screen.findByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(search).toBeEnabled());
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(search, '試験');
  await user.click(button('試験の下級をメインに追加'));
  await user.click(button('試験の魔法をメインに追加'));
  await user.click(button('ランダムに 5 枚引く'));
  const toggle = await screen.findByRole('checkbox', { name: '5 枚目のその他を使わない' });
  await user.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
}

async function enterBaseline(user: UserEvent) {
  await user.click(button('通常召喚・セットする'));
  await answerByMouse(user, '通常召喚する');
  await answerByMouse(user, /^試験の下級/u);
  await answerByMouse(user, 'モンスターゾーン 1');
  await user.click(button('この内容で記録する'));
  await waitFor(() => expect(button('着地点を記録する')).toBeEnabled());
  await user.click(button('着地点を記録する'));
  await screen.findByRole('heading', { name: '着地点' });
  await user.click(button('段階を追加する'));
  await user.click(await screen.findByRole('button', { name: '条件を追加する（理想）' }));
  const goals = within(screen.getByRole('region', { name: '目標と比較' }));
  await user.type(goals.getByRole('searchbox', { name: 'カード名で検索' }), '下級');
  await user.click(button('追加する（試験の下級）'));
  await waitFor(() => expect(getTreeGoals()).toEqual(['無誘発ルート 理想に届きました']));
}

async function enterFork(user: UserEvent) {
  await user.click(button('相手の手札誘発を受ける枝を作る（試験の下級の通常召喚後に）'));
  await answerByMouse(user, '無限泡影');
  await answerByMouse(user, /^無限泡影を発動する/u);
  await answerByMouse(user, '魔法＆罠ゾーン 1');
  await answerByMouse(user, /^試験の下級/u);
  await user.click(button('この内容で記録する'));
  await user.click(await screen.findByRole('button', { name: 'チェーンを解決する' }));
  await user.click(button('この内容で記録する'));
  await waitFor(() => expect(button('着地点を記録する')).toBeEnabled());
  await user.click(button('着地点を記録する'));
  await screen.findByRole('heading', { name: '着地点' });
  await writeBreakdown(user, '泡影の後の内訳');
  await waitFor(() => expect(getRouteStatus()).toHaveTextContent('妨害の内訳を記録しました'));
  await user.click(button('マスカン候補にする'));
  await screen.findByRole('button', { name: 'マスカン候補を外す' });
}

function checkFork() {
  expect(getTreeRows()).toEqual(['無誘発ルート 着地点', `-${forkName} 着地点 開いています`]);
  expect(getTreeGoals()).toEqual(['無誘発ルート 理想に届きました', `${forkName} 理想に届きました マスカン候補`]);
  expect(screen.getByRole('textbox', { name: '妨害の内訳' })).toHaveValue('泡影の後の内訳');
  expect(getZoneRows('相手の墓地')).toEqual(['無限泡影']);
}

function createBrowser() {
  const factory = new IDBFactory();
  const random = vi.fn(() => 0);
  const clientId = 'resume';
  function mount() {
    const store = createIndexedDbStore('library', factory);
    const { unmount } = render(<App store={store} clientId={clientId} loadCards={loadCards}
      random={random} />);
    const readSnapshot = () => store.read(null, clientId);
    return {
      readSnapshot,
      async read() {
        const { records, selection, pending } = await readSnapshot();
        const library = readLibrary(records);
        expect(library.problems).toEqual([]);
        expect(library.routes).toHaveLength(1);
        const [{ id, book }] = library.routes;
        expect(selection).toMatchObject({ deckId: book.deck.deckId, routeId: id });
        const baseline = getBookRevision(book, BASELINE_BRANCH_ID);
        expect(baseline.ok).toBe(true);
        return { selection, book, baseline, pendingCount: pending.length };
      },
      async reload() {
        unmount();
        await store.close();
        const next = mount();
        await screen.findByRole('heading', { name: forkName });
        return next;
      },
      async close() {
        unmount();
        await store.close();
      },
    };
  }
  return { mount, random };
}

it('resumes a window fork twice, appending exactly one action without revising the baseline',
  async () => {
    const user = userEvent.setup();
    const { mount, random } = createBrowser();
    const first = mount();
    await makeOpening(user);
    expect(random).toHaveBeenCalledTimes(5);
    const opening = await first.read();
    expect(opening.book.opening.hand[4].use).toBe('reserved');
    await enterBaseline(user);
    const baseline = getMoveSummaries();
    const landed = await first.read();
    await enterFork(user);
    checkFork();
    const fork = getMoveSummaries();
    // 最新の下書きからカードを外しても、手順の構築版は初手のものを使う。
    await user.click(button('試験の下級を外す'));
    await screen.findByText('この初手は変更前のデッキから作られています');
    await screen.findByText('このブラウザにだけ保存しています');
    const saved = await first.read();
    expect(saved.selection.routeId).toBe(opening.selection.routeId);
    expect(saved.selection.branchId).not.toBe(BASELINE_BRANCH_ID);
    expect(saved.baseline).toEqual(landed.baseline);

    const second = await first.reload();
    checkFork();
    expect(getMoveSummaries()).toEqual(fork);
    expect(await second.read()).toEqual(saved);
    expect(screen.getByRole('checkbox', { name: '5 枚目のその他を使わない' })).toBeDisabled();
    await user.click(button('魔法・罠をセットする'));
    await answerByMouse(user, /^試験の魔法/u);
    await answerByMouse(user, '魔法＆罠ゾーン 1');
    await user.click(button('この内容で記録する'));
    const appended = [...fork, '試験の魔法をセットしました。'];
    await waitFor(() => expect(getMoveSummaries()).toEqual(appended));

    const third = await second.reload();
    expect(getMoveSummaries()).toEqual(appended);
    expect(getZoneRows('魔法＆罠ゾーン')).toEqual(['試験の魔法ゾーン 1・裏側']);
    const resumed = await third.read();
    expect(resumed.selection).toEqual(saved.selection);
    expect(resumed.pendingCount).toBe(saved.pendingCount + 1);
    expect(resumed.baseline).toEqual(landed.baseline);
    await user.click(button('開く（無誘発ルート）'));
    await waitFor(() => expect(getMoveSummaries()).toEqual(baseline));
    expect((await third.read()).selection.branchId).toBe(BASELINE_BRANCH_ID);
    expect(random).toHaveBeenCalledTimes(5);

    await user.click(button('引き直す'));
    expect(screen.getByRole('group', { name: '今のルートを残して、新しいルートを作ります。' })).toBeVisible();
    await user.click(button('作り直す'));
    await screen.findByText('まだ手順はありません');
    expect(random).toHaveBeenCalledTimes(10);
    const { records, selection } = await third.readSnapshot();
    const library = readLibrary(records);
    expect(library.problems).toEqual([]);
    expect(library.routes).toHaveLength(2);
    expect(selection.routeId).not.toBe(saved.selection.routeId);
    expect(library.routes.find(route => route.id === saved.selection.routeId)?.book)
      .toEqual(resumed.book);
    expect(library.routes.find(route => route.id === selection.routeId)?.book.deck.revision)
      .toBe(String(library.decks[0].draft.revision));
    await user.selectOptions(screen.getByRole('combobox', { name: 'ルート' }),
      saved.selection.routeId!);
    await screen.findByText('この初手は変更前のデッキから作られています');
    expect(getMoveSummaries()).toEqual(baseline);
    expect(getZoneRows('モンスターゾーン')).toEqual(['試験の下級ゾーン 1・表側攻撃表示']);
    expect(random).toHaveBeenCalledTimes(10);
    await third.close();
  }, timeout);
