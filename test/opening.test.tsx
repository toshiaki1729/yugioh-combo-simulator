import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import type { RandomSource } from '../src/core';
import { createSeededRandom } from './core/helpers/openingDecks';
import { tabToField } from './routeScreen';

const twelveBeasts = ['十二獣モルモラット', '十二獣ラム', '十二獣ブルホーン', '十二獣ワイルドボウ'];
const cards: CardData[] = [
  { konamiId: 12749, name: '十二獣モルモラット', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12753, name: '十二獣ラム', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12786, name: '十二獣ブルホーン', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12789, name: '十二獣ワイルドボウ', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 13036, name: 'デコード・トーカー', kinds: ['monster'], monsterTypes: ['link', 'effect'] },
];
const loaded: CardDbLoadResult = {
  ok: true, value: { version: 1, generatedAt: '2026-11-27T00:00:00Z', cards },
};
const loadCards = async () => loaded;
const needsValidDeck = 'デッキの問題を解消すると、初手を作れます';
// Tab だけで登録から初手まで通すため、既定の 5 秒では足りない。
const KEYBOARD_TEST_TIMEOUT = 30_000;
const s8Remaining = '残りのメインデッキ 35 枚（名前あり 9 枚・種類だけ 2 枚・その他 24 枚）';

// 何回乱数を使ったかを数え、「使わない」の切り替えで引き直していないことを確かめる。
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
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={loadAuthoredCatalog} random={random} />);
  await waitFor(() => expect(getField()).toBeEnabled());
  await waitFor(() => expect(screen.queryByText('カードデータを読み込んでいます')).toBeNull());
  return user;
}

function getField() {
  return screen.getByRole('searchbox', { name: 'カード名で検索' });
}

function getOpeningSection() {
  return within(screen.getByRole('region', { name: '初手' }));
}

function getNotice() {
  return document.querySelector<HTMLElement>('.OpeningSection-notice')!;
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

function getCurrentHeading() {
  return screen.getByRole('heading', { name: '現在の初手' });
}

function getCurrent() {
  return within(getCurrentHeading().parentElement!);
}

function getHandLabels() {
  const rows = getCurrent().getAllByRole('listitem');
  return rows.map(row => row.querySelector('.OpeningRow-name')!.textContent);
}

async function addCopies(user: UserEvent, name: string, copies: number) {
  for (let count = 0; count < copies; count++) await user.click(button(name));
}

// S7: 十二獣 4 種を 3 枚ずつと、「魔法・罠」3 枚の枠。残り 25 枚は「その他」。
async function registerPartialDeck(user: UserEvent) {
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(getField(), '十二獣');
  for (const name of twelveBeasts) await addCopies(user, `${name}をメインに追加`, 3);
  await user.click(button('種類だけの枠を追加'));
  await addCopies(user, '魔法・罠の枠を 1 枚増やす', 2);
}

async function makeInvalid(user: UserEvent) {
  await user.clear(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' }));
}

// S8: 十二獣モルモラット 3 枚、魔法・罠 1 枚、その他 1 枚。2 枚目を「使わない」にする。
async function pickS8Hand(user: UserEvent) {
  await user.click(button('手札を指定する'));
  await addCopies(user, '十二獣モルモラットを手札に加える', 3);
  await user.click(button('魔法・罠（名前なし）を手札に加える'));
  await user.click(button('その他を手札に加える'));
  await user.click(screen.getByRole('checkbox', { name: '2 枚目の十二獣モルモラットを使わない' }));
}

// 押せる要素へ Tab（shift なら Shift+Tab）だけで進む。届かなければ失敗させる。
async function tabUntil(user: UserEvent, name: string, shift = false) {
  for (let step = 0; step < 80; step++) {
    const focused = document.activeElement;
    if ((focused?.getAttribute('aria-label') ?? focused?.textContent) === name) return;
    await user.tab({ shift });
  }
  throw new Error(`${name} に Tab で届きません`);
}

describe('初手', () => {
  it('cannot be made while the deck has problems and tells why', async () => {
    const user = await renderApp();
    const section = getOpeningSection();
    for (const name of ['手札を指定する', 'ランダムに 5 枚引く']) {
      expect(section.getByRole('button', { name })).toBeDisabled();
      expect(section.getByRole('button', { name })).toHaveAccessibleDescription(needsValidDeck);
    }
    await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
    expect(section.getByRole('button', { name: '手札を指定する' })).toBeEnabled();
    expect(section.getByRole('button', { name: 'ランダムに 5 枚引く' })).toBeEnabled();
    expect(section.queryByText(needsValidDeck)).toBeNull();
  });

  it('makes the S8 specified opening with a 使わない card and refuses a 4th copy', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    await pickS8Hand(user);
    const pickButton = button('十二獣モルモラットを手札に加える');
    expect(pickButton).toHaveAttribute('aria-disabled', 'true');
    expect(pickButton.closest('li')).toHaveTextContent('残り 0 枚');
    expect(button('十二獣ラムを手札に加える')).toHaveAttribute('aria-disabled', 'true');
    await user.click(pickButton);
    expect(screen.getByRole('heading', { name: '選んだカード（5 枚）' })).toBeVisible();
    expect(getOpeningSection().getByText('残り 24 枚')).toBeVisible();
    await user.click(button('この 5 枚で初手を作る'));
    expect(getCurrentHeading()).toHaveFocus();
    expect(getNotice()).toHaveTextContent('初手を作りました');
    expect(screen.queryByRole('button', { name: 'この 5 枚で初手を作る' })).toBeNull();
    expect(getCurrent().getByText('作り方: 指定')).toBeVisible();
    expect(getHandLabels()).toEqual([
      '十二獣モルモラット', '十二獣モルモラット', '十二獣モルモラット', '魔法・罠（名前なし）', 'その他',
    ]);
    const reserved = screen.getByRole('checkbox', { name: '2 枚目の十二獣モルモラットを使わない' });
    expect(reserved).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '1 枚目の十二獣モルモラットを使わない' }))
      .not.toBeChecked();
    expect(getCurrent().getByText(s8Remaining)).toBeVisible();
    expect(getCurrent().getByText('エクストラデッキ 0 枚')).toBeVisible();
    expect(getCurrent().queryByText(/サイドデッキ/u)).toBeNull();
    expect(getCurrent().queryByText('この初手は変更前のデッキから作られています')).toBeNull();
  });

  it('enables making only at 5 cards and removes a picked card', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    await pickS8Hand(user);
    await user.click(button('3 枚目の十二獣モルモラットを外す'));
    expect(button('3 枚目の魔法・罠（名前なし）を外す')).toHaveFocus();
    expect(screen.getByRole('heading', { name: '選んだカード（4 枚）' })).toBeVisible();
    expect(button('この 5 枚で初手を作る')).toBeDisabled();
    expect(button('十二獣モルモラットを手札に加える')).toHaveAttribute('aria-disabled', 'false');
    await user.click(button('十二獣ラムを手札に加える'));
    expect(button('この 5 枚で初手を作る')).toBeEnabled();
  });

  it('draws a random opening and changes 使わない without redrawing', async () => {
    const { random, counter } = createCountingRandom(11);
    const user = await renderApp(random);
    await registerPartialDeck(user);
    await user.clear(getField());
    await user.type(getField(), 'デコード');
    await user.click(button('デコード・トーカーを EX に追加'));
    await user.click(button('ランダムに 5 枚引く'));
    expect(getCurrentHeading()).toHaveFocus();
    expect(getCurrent().getByText('作り方: ランダム')).toBeVisible();
    const drawn = getHandLabels();
    expect(drawn).toHaveLength(5);
    expect(drawn).not.toContain('デコード・トーカー');
    expect(getCurrent().getByText('エクストラデッキ 1 枚')).toBeVisible();
    const remaining = getCurrent().getByText(/^残りのメインデッキ 35 枚/u).textContent;
    const calls = counter.calls;
    const third = screen.getByRole('checkbox', { name: `3 枚目の${drawn[2]}を使わない` });
    await user.click(third);
    expect(third).toBeChecked();
    expect(getHandLabels()).toEqual(drawn);
    expect(getCurrent().getByText(/^残りのメインデッキ/u)).toHaveTextContent(remaining!);
    expect(counter.calls).toBe(calls);
    await user.click(third);
    expect(third).not.toBeChecked();
    expect(getHandLabels()).toEqual(drawn);
  });

  it('redraws from the current deck and cannot redraw while the deck has problems', async () => {
    const user = await renderApp(createSeededRandom(3));
    await registerPartialDeck(user);
    await user.click(button('ランダムに 5 枚引く'));
    await user.click(button('十二獣ラムを外す'));
    expect(getCurrent().getByText('この初手は変更前のデッキから作られています')).toBeVisible();
    await user.click(button('引き直す'));
    expect(getCurrentHeading()).toHaveFocus();
    expect(getCurrent().queryByText('この初手は変更前のデッキから作られています')).toBeNull();
    expect(getHandLabels()).not.toContain('十二獣ラム');
    expect(getCurrent().getByText(/^残りのメインデッキ 35 枚/u)).toBeVisible();
    await makeInvalid(user);
    expect(button('引き直す')).toBeDisabled();
    expect(button('引き直す')).toHaveAccessibleDescription(needsValidDeck);
    expect(button('ランダムに 5 枚引く')).toBeDisabled();
  });

  it('clears unfinished picks when the deck changes and keeps a made opening', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    await user.click(button('ランダムに 5 枚引く'));
    const drawn = getHandLabels();
    await user.click(button('手札を指定する'));
    await user.click(button('十二獣ラムを手札に加える'));
    await user.click(button('その他を手札に加える'));
    await user.click(button('十二獣ワイルドボウを 1 枚減らす'));
    expect(getNotice()).toHaveTextContent('デッキを変更したため、手札の選択を取り消しました');
    expect(screen.getByRole('heading', { name: '選んだカード（0 枚）' })).toBeVisible();
    expect(button('十二獣ワイルドボウを手札に加える').closest('li')).toHaveTextContent('残り 2 枚');
    expect(getHandLabels()).toEqual(drawn);
    expect(getCurrent().getByText('この初手は変更前のデッキから作られています')).toBeVisible();
  });

  it('keeps the earlier opening changeable while the edited deck has problems', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    await pickS8Hand(user);
    await user.click(button('この 5 枚で初手を作る'));
    await makeInvalid(user);
    expect(button('手札を指定する')).toBeDisabled();
    expect(screen.queryByRole('heading', { name: /選んだカード/u })).toBeNull();
    expect(getCurrent().getByText('この初手は変更前のデッキから作られています')).toBeVisible();
    expect(getCurrent().getByText(s8Remaining)).toBeVisible();
    const first = screen.getByRole('checkbox', { name: '1 枚目の十二獣モルモラットを使わない' });
    await user.click(first);
    expect(first).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '2 枚目の十二獣モルモラットを使わない' }))
      .toBeChecked();
    expect(getHandLabels()[4]).toBe('その他');
  });

  it('shows a core diagnostic in the 初手 section and keeps the opening', async () => {
    const { random, counter } = createCountingRandom(5);
    const user = await renderApp(random);
    await registerPartialDeck(user);
    await user.click(button('ランダムに 5 枚引く'));
    const drawn = getHandLabels();
    counter.shouldFail = true;
    await user.click(button('引き直す'));
    const error = document.querySelector('.OpeningSection-error')!;
    expect(error.textContent).not.toBe('');
    expect(getOpeningSection().getByText(error.textContent!)).toBe(error);
    expect(getHandLabels()).toEqual(drawn);
    expect(getNotice()).toHaveTextContent('初手を作りました');
  });

  it('is used with the keyboard alone from the deck list to the earlier-version notice', async () => {
    const user = await renderApp();
    await tabToField(user, 'すべてのカードを登録する');
    expect(screen.getByRole('radio', { name: 'すべてのカードを登録する' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    await user.tab();
    await user.tab();
    expect(getField()).toHaveFocus();
    await user.keyboard('十二獣');
    for (const name of twelveBeasts) {
      await tabUntil(user, `${name}をメインに追加`);
      await user.keyboard('{Enter}{Enter}{Enter}');
    }
    await tabUntil(user, '種類だけの枠を追加');
    await user.keyboard('{Enter}');
    await tabUntil(user, '魔法・罠の枠を 1 枚増やす', true);
    await user.keyboard('{Enter}{Enter}');
    await tabUntil(user, '手札を指定する');
    await user.keyboard('{Enter}');
    await tabUntil(user, '十二獣モルモラットを手札に加える');
    await user.keyboard('{Enter}{Enter}{Enter}');
    expect(button('十二獣モルモラットを手札に加える')).toHaveFocus();
    await tabUntil(user, '魔法・罠（名前なし）を手札に加える');
    await user.keyboard('{Enter}');
    await tabUntil(user, 'その他を手札に加える');
    await user.keyboard('{Enter}');
    await tabUntil(user, '2 枚目の十二獣モルモラットを使わない');
    await user.keyboard(' ');
    await tabUntil(user, 'この 5 枚で初手を作る');
    await user.keyboard('{Enter}');
    expect(getCurrentHeading()).toHaveFocus();
    expect(getCurrent().getByText(s8Remaining)).toBeVisible();
    await tabUntil(user, 'ランダムに 5 枚引く', true);
    await user.keyboard('{Enter}');
    expect(getCurrentHeading()).toHaveFocus();
    const drawn = getHandLabels();
    await tabUntil(user, `1 枚目の${drawn[0]}を使わない`);
    await user.keyboard(' ');
    expect(document.activeElement).toBeChecked();
    expect(getHandLabels()).toEqual(drawn);
    await tabUntil(user, '引き直す');
    await user.keyboard('{Enter}');
    expect(getCurrentHeading()).toHaveFocus();
    await tabUntil(user, '十二獣ラムを外す', true);
    await user.keyboard('{Enter}');
    await tabUntil(user, '手札を指定する');
    expect(getCurrent().getByText('この初手は変更前のデッキから作られています')).toBeVisible();
  }, KEYBOARD_TEST_TIMEOUT);
});
