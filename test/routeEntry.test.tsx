import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import type { Catalog, DecodeResult, RandomSource } from '../src/core';
import { createSeededRandom } from './core/helpers/openingDecks';

// 効果の定義を持たない小さなカードデータ。公式の特殊召喚の一覧を取り込んだ版として扱う。
const cards: CardData[] = [
  { konamiId: 90001, name: '試験の下級', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
  { konamiId: 90002, name: '試験の魔法', kinds: ['spell'], property: 'normal' },
  { konamiId: 90005, name: '試験の特殊召喚', kinds: ['monster'], level: 4,
    monsterTypes: ['effect', 'special'] },
  { konamiId: 90101, name: '試験のリンク', kinds: ['monster'], monsterTypes: ['link', 'effect'],
    linkArrows: ['bottom'] },
  { konamiId: 90103, name: '試験のエクシーズ', kinds: ['monster'], rank: 4,
    monsterTypes: ['xyz', 'effect'] },
];
const loaded: CardDbLoadResult = { ok: true, value: { version: 1,
  generatedAt: '2026-11-28T00:00:00Z', specialSummonList: { checkedAt: '2026-11-28', count: 1 },
  cards } };
const loadCards = async () => loaded;
const emptyAuthored: DecodeResult<Catalog> = { ok: true, value: { cards: [], evidence: [] } };
const loadAuthored = () => emptyAuthored;
const lockText =
  '手順を入力した後は「使わない」の切り替えができません。すべての手順を取り消すと切り替えられます。';
const earlierLock = '前の版に手順が残っているため、「使わない」の切り替えはできません。'
  + '切り替えるときは、初手を作り直してください。';
const reservedReason = '初手で「使わない」と指定した「試験の下級」は、この手順には使えません。';
// Tab だけで登録から展開まで通すため、既定の 5 秒では足りない。
const KEYBOARD_TEST_TIMEOUT = 40_000;

function createCountingRandom(seed: number) {
  const seeded = createSeededRandom(seed);
  const counter = { calls: 0, shouldFail: false };
  const random: RandomSource = exclusiveMax => {
    counter.calls++;
    return counter.shouldFail ? Number.NaN : seeded(exclusiveMax);
  };
  return { random, counter };
}

async function renderApp(random: RandomSource = createSeededRandom(7)) {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={loadAuthored} random={random} />);
  const field = await screen.findByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(field).toBeEnabled());
  return user;
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

function getRoute() {
  return within(screen.getByRole('region', { name: '展開の入力' }));
}

function getRouteStatus() {
  return getRoute().getByRole('status');
}

// 盤面の 1 つの領域の行の文字列。見出しの直後のリストを読む。
function getZoneRows(heading: string, scope = getBoard()) {
  const zone = scope.getByRole('heading', { name: heading, level: 4 }).parentElement!;
  return [...zone.querySelectorAll(':scope > ul > li')].map(row => row.textContent);
}

function getBoard() {
  return within(getRoute().getByRole('heading', { name: '盤面' }).parentElement!);
}

function getMoveSummaries() {
  return [...document.querySelectorAll('.MoveNodes-summary')].map(row => row.textContent);
}

function getProblem() {
  return document.querySelector('.MoveForm-step .MoveForm-problem')?.textContent ?? '';
}

async function addCopies(user: UserEvent, name: string, copies: number) {
  for (let count = 0; count < copies; count++) await user.click(button(name));
}

// 部分登録のデッキ。メイン 40 枚のうち名前ありは 6 枚で、残りは「その他」。
async function registerDeck(user: UserEvent) {
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(screen.getByRole('searchbox', { name: 'カード名で検索' }), '試験');
  await addCopies(user, '試験の下級をメインに追加', 3);
  await addCopies(user, '試験の魔法をメインに追加', 2);
  await addCopies(user, '試験の特殊召喚をメインに追加', 1);
  await addCopies(user, '試験のリンクを EX に追加', 2);
  await addCopies(user, '試験のエクシーズを EX に追加', 1);
}

// 下級 2 枚・魔法・特殊召喚・その他の初手。reserved の位置（0 始まり）を「使わない」にする。
async function makeOpening(user: UserEvent, reserved: number[] = []) {
  await user.click(button('手札を指定する'));
  await addCopies(user, '試験の下級を手札に加える', 2);
  await user.click(button('試験の魔法を手札に加える'));
  await user.click(button('試験の特殊召喚を手札に加える'));
  await user.click(button('その他を手札に加える'));
  for (const position of reserved) {
    const row = document.querySelectorAll('.OpeningPicker ol > li')[position];
    await user.click(within(row as HTMLElement).getByRole('checkbox'));
  }
  await user.click(button('この 5 枚で初手を作る'));
}

async function tabUntil(user: UserEvent, name: string, shift = false) {
  for (let step = 0; step < 120; step++) {
    const focused = document.activeElement;
    if ((focused?.getAttribute('aria-label') ?? focused?.textContent) === name) return;
    await user.tab({ shift });
  }
  throw new Error(`${name} に Tab で届きません`);
}

// フォーカスのあるラジオボタンから、名前が text で始まる候補まで矢印キーで動かして選ぶ。
async function chooseRadio(user: UserEvent, text: string) {
  for (let step = 0; step < 20; step++) {
    const focused = document.activeElement as HTMLInputElement;
    expect(focused.type).toBe('radio');
    if (focused.closest('label')!.textContent!.startsWith(text)) {
      if (!focused.checked) await user.keyboard(' ');
      expect(focused).toBeChecked();
      return;
    }
    await user.keyboard('{ArrowDown}');
  }
  throw new Error(`${text} の候補がありません`);
}

// 問いに答えて「次へ」を押す。次の段の最初の操作にフォーカスが移る。
async function answerWithKeyboard(user: UserEvent, text: string) {
  await chooseRadio(user, text);
  await user.tab();
  expect(document.activeElement).toHaveTextContent('次へ');
  await user.keyboard('{Enter}');
}

async function clickAnswer(user: UserEvent, text: string) {
  const option = getRoute().getAllByRole('radio').find(radio =>
    radio.closest('label')!.textContent!.startsWith(text));
  await user.click(option!);
  await user.click(button('次へ'));
}

async function normalSummonByClicks(user: UserEvent, card = '試験の下級', slot = 'モンスターゾーン 1') {
  await user.click(button('通常召喚・セットする'));
  await clickAnswer(user, '通常召喚する');
  await clickAnswer(user, card);
  await clickAnswer(user, slot);
}

describe('展開の入力', () => {
  it('appears only after an opening is made and shows the opening board', async () => {
    const user = await renderApp();
    expect(screen.queryByRole('region', { name: '展開の入力' })).toBeNull();
    await registerDeck(user);
    await makeOpening(user, [1]);
    const hand = getZoneRows('手札');
    expect(hand).toEqual(['試験の下級', '試験の下級使わない', '試験の魔法', '試験の特殊召喚', 'その他']);
    expect(getZoneRows('モンスターゾーン')).toEqual([]);
    expect(getBoard().getAllByText('なし')).toHaveLength(6);
    expect(getZoneRows('エクストラデッキ')).toEqual(['試験のリンク裏側・2 枚', '試験のエクシーズ裏側']);
    expect(getBoard().getByText('残り 35 枚（名前あり 2 枚・種類だけ 0 枚・その他 33 枚・不明 0 枚）'))
      .toBeVisible();
    expect(getRoute().getByText('まだ手順はありません')).toBeVisible();
    expect(button('着地点を記録する')).toBeDisabled();
    expect(button('着地点を記録する')).toHaveAccessibleDescription('手順を 1 つ以上入力してください。');
  });

  it('records a Normal Summon, a Set and a Link Summon and undoes with the keyboard alone', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    await tabUntil(user, '通常召喚・セットする');
    await user.keyboard('{Enter}');
    expect(getRoute().getByRole('group', { name: '通常召喚するか、セットするかを選んでください' }))
      .toBeVisible();
    await answerWithKeyboard(user, '通常召喚する');
    expect(getRoute().getByRole('group', { name: '手札から通常召喚するモンスターを選んでください' }))
      .toBeVisible();
    await answerWithKeyboard(user, '試験の下級');
    expect(getRoute().getByRole('group', { name: '試験の下級を置くゾーンを選んでください' }))
      .toBeVisible();
    await answerWithKeyboard(user, 'モンスターゾーン 2');
    expect(document.activeElement).toHaveTextContent('この内容で記録する');
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。']);
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
    expect(button('通常召喚・セットする')).toHaveFocus();
    expect(getZoneRows('モンスターゾーン')).toEqual(['試験の下級ゾーン 2・表側攻撃表示']);
    expect(getRoute().getByText('判定: 自動判定未対応')).toBeVisible();

    await tabUntil(user, '魔法・罠をセットする');
    await user.keyboard('{Enter}');
    await answerWithKeyboard(user, '試験の魔法');
    await answerWithKeyboard(user, '魔法＆罠ゾーン 3');
    await user.keyboard('{Enter}');
    expect(getZoneRows('魔法＆罠ゾーン')).toEqual(['試験の魔法ゾーン 3・裏側']);
    const afterSet = getBoard().getByRole('heading', { name: '盤面' }).parentElement!.textContent;

    await tabUntil(user, 'エクストラデッキから召喚する');
    await user.keyboard('{Enter}');
    await answerWithKeyboard(user, 'リンク召喚');
    await answerWithKeyboard(user, '試験のリンク');
    expect(getRoute().getByRole('group', { name: '素材にするモンスターを 1 体選んでください' }))
      .toBeVisible();
    await answerWithKeyboard(user, '試験の下級');
    await answerWithKeyboard(user, 'モンスターゾーン 2');
    expect(getRoute().getByText('試験のリンクをリンク召喚しました。素材の条件は確かめていません。'))
      .toBeVisible();
    await user.keyboard('{Enter}');
    expect(getZoneRows('モンスターゾーン')).toEqual(['試験のリンクゾーン 2・表側攻撃表示']);
    expect(getZoneRows('墓地')).toEqual(['試験の下級']);
    expect(getZoneRows('エクストラデッキ')).toEqual(['試験のリンク裏側', '試験のエクシーズ裏側']);
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。', '試験の魔法をセットしました。',
      '試験のリンクをリンク召喚しました。素材の条件は確かめていません。']);
    expect(document.querySelectorAll('.MoveNodes-added li')).toHaveLength(2);

    await tabUntil(user, '最後の操作を取り消す');
    await user.keyboard('{Enter}');
    expect(getRoute().getByRole('heading', { name: '手順' })).toHaveFocus();
    expect(getRouteStatus()).toHaveTextContent('最後の操作を取り消しました');
    expect(getBoard().getByRole('heading', { name: '盤面' }).parentElement!.textContent)
      .toBe(afterSet);
    expect(getMoveSummaries()).toHaveLength(2);
  }, KEYBOARD_TEST_TIMEOUT);

  it('goes back keeping the answer and cancels without recording', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    await user.click(button('通常召喚・セットする'));
    await clickAnswer(user, '裏側守備表示でセットする');
    await clickAnswer(user, '試験の下級');
    await user.click(button('戻る'));
    const kept = getRoute().getAllByRole('radio').find(radio => (radio as HTMLInputElement).checked);
    expect(kept!.closest('label')).toHaveTextContent('試験の下級');
    expect(kept).toHaveFocus();
    await user.click(button('戻る'));
    expect(getRoute().getByRole('radio', { name: '裏側守備表示でセットする' })).toBeChecked();
    await user.click(button('やめる'));
    expect(button('通常召喚・セットする')).toHaveFocus();
    expect(getRoute().getByText('まだ手順はありません')).toBeVisible();
    await user.click(button('通常召喚・セットする'));
    await clickAnswer(user, '裏側守備表示でセットする');
    await clickAnswer(user, '試験の下級');
    await clickAnswer(user, 'モンスターゾーン 1');
    await user.click(button('この内容で記録する'));
    expect(getZoneRows('モンスターゾーン')).toEqual(['試験の下級ゾーン 1・裏側守備表示']);
  });

  it('refuses a 特殊召喚 monster, a 使わない card and a second Normal Summon without changes', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user, [1]);
    await normalSummonByClicks(user, '試験の特殊召喚');
    expect(getProblem()).not.toBe('');
    expect(getRoute().getByRole('radio', { name: 'モンスターゾーン 1' })).toBeChecked();
    expect(getZoneRows('モンスターゾーン')).toEqual([]);
    await user.click(button('やめる'));

    await user.click(button('通常召喚・セットする'));
    await clickAnswer(user, '通常召喚する');
    const reserved = getRoute().getAllByRole('radio')
      .find(radio => radio.closest('label')!.querySelector('.MoveForm-reason')?.textContent);
    expect(reserved!.closest('label')).toHaveTextContent('試験の下級手札');
    await user.click(reserved!);
    await user.click(button('次へ'));
    expect(reserved!.closest('label')!.querySelector('.MoveForm-reason'))
      .toHaveTextContent(reservedReason);
    expect(getRoute().queryByText(/instance:/u)).toBeNull();
    expect(getProblem()).toBe(reservedReason);
    expect(reserved).toBeChecked();
    await user.click(button('やめる'));

    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    const board = getBoard().getByRole('heading', { name: '盤面' }).parentElement!.textContent;
    await normalSummonByClicks(user, '試験の特殊召喚', 'モンスターゾーン 2');
    expect(getProblem()).not.toBe('');
    expect(getBoard().getByRole('heading', { name: '盤面' }).parentElement!.textContent).toBe(board);
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。']);
  });

  it('records the landing and clears it on the next move or undo', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    expect(button('着地点を記録する')).toBeEnabled();
    await user.click(button('着地点を記録する'));
    const heading = getRoute().getByRole('heading', { name: '着地点' });
    expect(heading).toHaveFocus();
    expect(getRouteStatus()).toHaveTextContent('着地点を記録しました');
    const landing = within(heading.parentElement!);
    expect(getZoneRows('モンスターゾーン', landing)).toEqual(['試験の下級ゾーン 1・表側攻撃表示']);
    expect(getZoneRows('手札', landing)).toEqual(['試験の下級', '試験の魔法', '試験の特殊召喚', 'その他']);
    expect(landing.getByRole('heading', { name: '使用回数' })).toBeVisible();
    expect(landing.queryByText('手動処理を含む')).toBeNull();
    await user.click(button('最後の操作を取り消す'));
    expect(getRoute().queryByRole('heading', { name: '着地点' })).toBeNull();
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    await user.click(button('着地点を記録する'));
    await user.click(button('魔法・罠をセットする'));
    await clickAnswer(user, '試験の魔法');
    await clickAnswer(user, '魔法＆罠ゾーン 1');
    await user.click(button('この内容で記録する'));
    expect(getRoute().queryByRole('heading', { name: '着地点' })).toBeNull();
  });

  it('locks 使わない while the route has moves and restarts the empty route on a toggle', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    const second = () => screen.getByRole('checkbox', { name: '2 枚目の試験の下級を使わない' });
    await user.click(second());
    expect(getZoneRows('手札')[1]).toBe('試験の下級使わない');
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    expect(second()).toBeDisabled();
    expect(second()).toHaveAccessibleDescription(lockText);
    await user.click(button('最後の操作を取り消す'));
    expect(second()).toBeEnabled();
    expect(screen.queryByText(lockText)).toBeNull();
    await user.click(second());
    expect(second()).not.toBeChecked();
    expect(getZoneRows('手札')[1]).toBe('試験の下級');
  });

  // C9: 直した後に今の版の手順をすべて取り消しても、前の版の手順が残るため、確かめずに消さない。
  it('keeps 使わない locked and asks before a new opening while an earlier revision has moves', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    const second = () => screen.getByRole('checkbox', { name: '2 枚目の試験の下級を使わない' });
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    await user.click(button('この操作を直す（1 手目: 試験の下級を通常召喚しました）'));
    await user.click(button('魔法・罠をセットする'));
    await clickAnswer(user, '試験の魔法');
    await clickAnswer(user, '魔法＆罠ゾーン 1');
    await user.click(button('この内容で記録する'));
    expect(getRouteStatus()).toHaveTextContent('1 本の枝を直しました。');
    expect(getMoveSummaries()).toEqual(['試験の魔法をセットしました。']);
    // 今の版にも前の版にも手順があるときから、取り消しでは解けないことを書く。
    expect(second()).toHaveAccessibleDescription(earlierLock);
    await user.click(button('最後の操作を取り消す'));
    expect(getRoute().getByText('まだ手順はありません')).toBeVisible();
    expect(second()).toBeDisabled();
    // 今の版の手順を取り消しても切り替えられないため、取り消せば切り替えられるとは書かない。
    expect(second()).toHaveAccessibleDescription(earlierLock);
    await user.click(button('ランダムに 5 枚引く'));
    expect(screen.getByRole('group', { name: '今のルートを残して、新しいルートを作ります。' })).toBeVisible();
    expect(button('やめる')).toHaveFocus();
  });

  it('asks before a new opening, uses no random value on cancel and keeps the route on failure', async () => {
    const { random, counter } = createCountingRandom(5);
    const user = await renderApp(random);
    await registerDeck(user);
    await makeOpening(user);
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    const calls = counter.calls;
    await user.click(button('ランダムに 5 枚引く'));
    expect(screen.getByRole('group', { name: '今のルートを残して、新しいルートを作ります。' })).toBeVisible();
    // 新しいルートを作る前に、「やめる」が先にあり、開いた直後の Enter はやめる。
    expect(button('やめる')).toHaveFocus();
    expect(counter.calls).toBe(calls);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('group', { name: '今のルートを残して、新しいルートを作ります。' })).toBeNull();
    expect(button('ランダムに 5 枚引く')).toHaveFocus();
    expect(counter.calls).toBe(calls);
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。']);

    counter.shouldFail = true;
    await user.click(button('ランダムに 5 枚引く'));
    await user.click(button('作り直す'));
    expect(document.querySelector('.OpeningSection-error')!.textContent).not.toBe('');
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。']);
    expect(screen.getByRole('heading', { name: '現在の初手' }).parentElement)
      .toHaveTextContent('作り方: 指定');

    counter.shouldFail = false;
    await user.click(button('ランダムに 5 枚引く'));
    await user.click(button('作り直す'));
    expect(counter.calls).toBeGreaterThan(calls);
    expect(screen.getByRole('heading', { name: '現在の初手' })).toHaveFocus();
    expect(getRoute().getByText('まだ手順はありません')).toBeVisible();
  });

  it('asks before making a specified opening and keeps the route while the deck is invalid', async () => {
    const user = await renderApp();
    await registerDeck(user);
    await makeOpening(user);
    await normalSummonByClicks(user);
    await user.click(button('この内容で記録する'));
    await user.clear(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' }));
    expect(button('手札を指定する')).toBeDisabled();
    expect(getMoveSummaries()).toEqual(['試験の下級を通常召喚しました。']);
    expect(getZoneRows('モンスターゾーン')).toEqual(['試験の下級ゾーン 1・表側攻撃表示']);
    await user.type(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' }), '40');
    await makeOpening(user);
    expect(button('やめる')).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(button('作り直す')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(getRoute().getByText('まだ手順はありません')).toBeVisible();
  });
});
