import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { deckMessages } from '../src/deck';
import { tabToField } from './routeScreen';

const problems = deckMessages.problems;
const fillers: CardData[] = Array.from({ length: 14 }, (_, index) => ({
  konamiId: 200 + index, name: `試験カード${String(index + 1).padStart(2, '0')}`,
  kinds: ['monster'], monsterTypes: ['effect'],
}));
const cards: CardData[] = [
  { konamiId: 12749, name: '十二獣モルモラット', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12753, name: '十二獣ラム', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12786, name: '十二獣ブルホーン', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 12789, name: '十二獣ワイルドボウ', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 14558, name: '灰流うらら', kinds: ['monster'], monsterTypes: ['effect', 'tuner'] },
  { konamiId: 9455, name: '増殖するＧ', kinds: ['monster'], monsterTypes: ['effect'] },
  { konamiId: 13036, name: 'デコード・トーカー', kinds: ['monster'], monsterTypes: ['link', 'effect'] },
  { konamiId: 4370, name: 'カオス・ソルジャー', kinds: ['monster'], monsterTypes: ['ritual'] },
  { konamiId: 19092, name: 'カオス・ソルジャー', kinds: ['monster'] },
  ...fillers,
];
const loaded: CardDbLoadResult = {
  ok: true, value: { version: 1, generatedAt: '2026-11-27T00:00:00Z', cards },
};
const loadCards = async () => loaded;

function getField() {
  return screen.getByRole('searchbox', { name: 'カード名で検索' });
}

function getRegistration() {
  return within(screen.getByRole('region', { name: 'デッキの登録' }));
}

// 追加の結果を伝える status は、検索の status とは別にある。
function getAnnouncement() {
  return document.querySelector<HTMLElement>('.DeckWorkspace-status')!;
}

function getProblems() {
  return document.querySelector<HTMLElement>('.DeckProblems')!;
}

function getRow(button: string) {
  return within(screen.getByRole('button', { name: button }).closest('li')!);
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

async function renderApp(loadAuthored = loadAuthoredCatalog) {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={loadAuthored} />);
  await waitFor(() => expect(getField()).toBeEnabled());
  await waitFor(() => expect(screen.queryByText('カードデータを読み込んでいます')).toBeNull());
  return user;
}

async function search(user: UserEvent, query: string) {
  await user.clear(getField());
  await user.type(getField(), query);
}

async function addCopies(user: UserEvent, name: string, copies: number) {
  for (let count = 0; count < copies; count++) await user.click(button(name));
}

async function chooseOcg(user: UserEvent) {
  await user.click(screen.getByRole('radio', { name: '紙の OCG' }));
}

async function choosePartial(user: UserEvent) {
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
}

// S7: 十二獣 4 種を 3 枚ずつと、「魔法・罠」3 枚の枠。
async function registerPartialDeck(user: UserEvent) {
  await choosePartial(user);
  await search(user, '十二獣');
  for (const name of ['十二獣モルモラット', '十二獣ラム', '十二獣ブルホーン', '十二獣ワイルドボウ']) {
    await addCopies(user, `${name}をメインに追加`, 3);
  }
  await user.click(button('種類だけの枠を追加'));
  await addCopies(user, '魔法・罠の枠を 1 枚増やす', 2);
}

// 押せる要素へ Tab（shift なら Shift+Tab）だけで進む。届かなければ失敗させる。
async function tabUntil(user: UserEvent, name: string, shift = false) {
  for (let step = 0; step < 60; step++) {
    const focused = document.activeElement;
    if ((focused?.getAttribute('aria-label') ?? focused?.textContent) === name) return;
    await user.tab({ shift });
  }
  throw new Error(`${name} に Tab で届きません`);
}

describe('デッキの登録', () => {
  it('shows the OCG copy-limit policy and lets the user repair a limited entry by keyboard', async () => {
    const user = await renderApp();
    expect(screen.getByText(/マスターデュエルの禁止・制限への適合は未確認/)).toBeVisible();
    const masterDuel = screen.getByRole('radio', { name: 'マスターデュエル' });
    for (let step = 0; step < 10 && document.activeElement !== masterDuel; step++) {
      await user.tab();
    }
    expect(masterDuel).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: '紙の OCG', checked: true })).toHaveFocus();
    expect(screen.getByText(/2026-10-01 適用/)).toBeVisible();
    for (let step = 0; step < 10 && document.activeElement !== getField(); step++) {
      await user.tab();
    }
    expect(getField()).toHaveFocus();
    await user.keyboard('増殖するＧ');
    await screen.findByRole('button', { name: '増殖するＧをメインに追加' });
    await tabUntil(user, '増殖するＧをメインに追加');
    await user.keyboard('{Enter}{Enter}');
    const limit = problems['same-name-limit']('増殖するＧ', 2, 1);
    expect(getProblems()).toHaveTextContent(limit);
    await tabUntil(user, '増殖するＧを 1 枚減らす');
    await user.keyboard('{Enter}');
    expect(getProblems()).not.toHaveTextContent(limit);
    expect(screen.getByRole('button', { name: '増殖するＧを 1 枚減らす' })).toHaveFocus();
  });

  it('offers the format and mode choices with their defaults', async () => {
    await renderApp();
    const registration = getRegistration();
    expect(registration.getByRole('radio', { name: 'マスターデュエル' })).toBeChecked();
    expect(registration.getByRole('radio', { name: 'すべてのカードを登録する' })).toBeChecked();
    expect(registration.queryByRole('spinbutton', { name: 'メインデッキの枚数' })).toBeNull();
    expect(registration.getByRole('heading', { name: 'メインデッキ（0 枚）' })).toBeVisible();
    expect(registration.queryByRole('heading', { name: /サイドデッキ/u })).toBeNull();
    expect(getProblems()).toHaveTextContent(problems['full-main-size'](0));
  });

  it('adds to main, EX and side, keeps focus and announces the count', async () => {
    const user = await renderApp();
    await chooseOcg(user);
    await search(user, 'デコード');
    expect(screen.queryByRole('button', { name: 'デコード・トーカーをメインに追加' })).toBeNull();
    expect(button('デコード・トーカーをサイドに追加')).toBeVisible();
    await user.click(button('デコード・トーカーを EX に追加'));
    expect(button('デコード・トーカーを EX に追加')).toHaveFocus();
    expect(getAnnouncement())
      .toHaveTextContent('デコード・トーカーをエクストラデッキに追加しました（現在 1 枚）');
    expect(screen.getByRole('heading', { name: 'エクストラデッキ（1 枚）' })).toBeVisible();
    await search(user, '灰流');
    expect(screen.queryByRole('button', { name: '灰流うららを EX に追加' })).toBeNull();
    await addCopies(user, '灰流うららをメインに追加', 2);
    expect(getAnnouncement()).toHaveTextContent('灰流うららをメインデッキに追加しました（現在 2 枚）');
    await user.click(button('灰流うららをサイドに追加'));
    expect(screen.getByRole('heading', { name: 'メインデッキ（2 枚）' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'サイドデッキ（1 枚）' })).toBeVisible();
  });

  it('changes counts with ＋ and −, and removes rows with 外す moving focus sensibly', async () => {
    const user = await renderApp();
    await search(user, '十二獣');
    await user.click(button('十二獣モルモラットをメインに追加'));
    await user.click(button('十二獣ラムをメインに追加'));
    await user.click(button('十二獣ブルホーンをメインに追加'));
    const row = getRow('十二獣モルモラットを外す');
    expect(row.getByText('モンスター')).toBeVisible();
    expect(row.getByText('効果の定義あり')).toBeVisible();
    expect(getRow('十二獣ラムを外す').getByText('効果の定義なし（手動処理）')).toBeVisible();
    await addCopies(user, '十二獣モルモラットを 1 枚増やす', 3);
    expect(row.getByText('4 枚')).toBeVisible();
    expect(getAnnouncement()).toBeEmptyDOMElement();
    await user.click(button('十二獣モルモラットを 1 枚減らす'));
    expect(row.getByText('3 枚')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'メインデッキ（5 枚）' })).toBeVisible();
    await user.click(button('十二獣ラムを外す'));
    expect(button('十二獣ブルホーンを外す')).toHaveFocus();
    await user.click(button('十二獣ブルホーンを 1 枚減らす'));
    expect(button('十二獣モルモラットを外す')).toHaveFocus();
    await user.click(button('十二獣モルモラットを外す'));
    expect(screen.getByRole('heading', { name: 'メインデッキ（0 枚）' })).toHaveFocus();
  });

  it('reports a 4th copy across sections and same-name cards in 紙の OCG', async () => {
    const user = await renderApp();
    await chooseOcg(user);
    await search(user, '灰流');
    await addCopies(user, '灰流うららをメインに追加', 3);
    expect(getProblems()).not.toHaveTextContent(problems['same-name-limit']('灰流うらら', 4));
    await user.click(button('灰流うららをサイドに追加'));
    expect(getProblems()).toHaveTextContent(problems['same-name-limit']('灰流うらら', 4));
    await search(user, 'カオス');
    expect(getRow('カオス・ソルジャー（CID 4370）をメインに追加').getByText('CID 4370'))
      .toBeVisible();
    await addCopies(user, 'カオス・ソルジャー（CID 4370）をメインに追加', 2);
    await addCopies(user, 'カオス・ソルジャー（CID 19092）をメインに追加', 2);
    expect(getRow('カオス・ソルジャー（CID 19092）を外す').getByText('CID 19092')).toBeVisible();
    expect(getProblems()).toHaveTextContent(problems['same-name-limit']('カオス・ソルジャー', 4));
  });

  it('names the section in row buttons when one card is in two sections', async () => {
    const user = await renderApp();
    await chooseOcg(user);
    await search(user, '灰流');
    await user.click(button('灰流うららをメインに追加'));
    expect(button('灰流うららを外す')).toBeVisible();
    await user.click(button('灰流うららをサイドに追加'));
    expect(screen.queryByRole('button', { name: '灰流うららを外す' })).toBeNull();
    expect(button('灰流うらら（メインデッキ）を 1 枚増やす')).toBeVisible();
    expect(button('灰流うらら（サイドデッキ）を 1 枚減らす')).toBeVisible();
    await user.click(button('灰流うらら（サイドデッキ）を外す'));
    expect(button('灰流うららを外す')).toBeVisible();
    await search(user, 'カオス');
    await user.click(button('カオス・ソルジャー（CID 4370）をメインに追加'));
    await user.click(button('カオス・ソルジャー（CID 4370）をサイドに追加'));
    expect(button('カオス・ソルジャー（CID 4370・メインデッキ）を外す')).toBeVisible();
    expect(button('カオス・ソルジャー（CID 4370・サイドデッキ）を外す')).toBeVisible();
  });

  it('keeps side entries with the MD problem and clears it back in 紙の OCG', async () => {
    const user = await renderApp();
    await search(user, '灰流');
    expect(screen.queryByRole('button', { name: '灰流うららをサイドに追加' })).toBeNull();
    await chooseOcg(user);
    await user.click(button('灰流うららをサイドに追加'));
    expect(getProblems()).not.toHaveTextContent(problems['md-side-deck']());
    await user.click(screen.getByRole('radio', { name: 'マスターデュエル' }));
    expect(screen.queryByRole('button', { name: '灰流うららをサイドに追加' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'サイドデッキ（1 枚）' })).toBeVisible();
    expect(button('灰流うららを外す')).toBeVisible();
    expect(getProblems()).toHaveTextContent(problems['md-side-deck']());
    await chooseOcg(user);
    expect(getProblems()).not.toHaveTextContent(problems['md-side-deck']());
  });

  it('reports a full deck of 39 and accepts 40', async () => {
    const user = await renderApp();
    await search(user, '試験カード');
    for (const card of fillers.slice(0, 13)) await addCopies(user, `${card.name}をメインに追加`, 3);
    expect(screen.getByRole('heading', { name: 'メインデッキ（39 枚）' })).toBeVisible();
    expect(getProblems()).toHaveTextContent(problems['full-main-size'](39));
    await user.click(button('試験カード14をメインに追加'));
    expect(getProblems()).toHaveTextContent('このデッキで初手を作れます');
    expect(within(getProblems()).queryByRole('list')).toBeNull();
  });

  it('registers part of a deck with a kind-only slot and shows the S7 totals', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    expect(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' })).toHaveValue(40);
    expect(screen.getByText('メインデッキ 40 枚・登録 15 枚・その他 25 枚')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'メインデッキ（40 枚）' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: '1 番目の枠の種類' })).toHaveValue('spellTrap');
    expect(getProblems()).toHaveTextContent('このデッキで初手を作れます');
    await user.selectOptions(screen.getByRole('combobox', { name: '1 番目の枠の種類' }), '罠');
    expect(getRow('罠の枠を外す').getByText('3 枚')).toBeVisible();
    await user.clear(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' }));
    expect(getProblems()).toHaveTextContent(problems['partial-main-size']());
    await user.type(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' }), '14');
    expect(getProblems()).toHaveTextContent(problems['registered-over-size'](15, 14));
  });

  it('keeps slots after switching back to full and reports them', async () => {
    const user = await renderApp();
    await registerPartialDeck(user);
    await user.click(screen.getByRole('radio', { name: 'すべてのカードを登録する' }));
    expect(screen.queryByRole('button', { name: '種類だけの枠を追加' })).toBeNull();
    expect(button('魔法・罠の枠を外す')).toBeVisible();
    expect(getProblems()).toHaveTextContent(problems['slot-in-full-deck'](deckMessages.slot(0)));
  });

  it('names same-kind slots by position and removes a slot with focus on the next one', async () => {
    const user = await renderApp();
    await choosePartial(user);
    await user.click(button('種類だけの枠を追加'));
    await user.click(button('種類だけの枠を追加'));
    await user.click(button('種類だけの枠を追加'));
    await user.selectOptions(screen.getByRole('combobox', { name: '1 番目の枠の種類' }), 'モンスター');
    expect(button('モンスターの枠を外す')).toBeVisible();
    await user.click(button('モンスターの枠を外す'));
    expect(button('1 番目の枠（魔法・罠）を外す')).toHaveFocus();
    expect(button('1 番目の枠（魔法・罠）を外す')).toBeVisible();
    await user.click(button('1 番目の枠（魔法・罠）を外す'));
    expect(button('魔法・罠の枠を外す')).toHaveFocus();
    await user.click(button('魔法・罠の枠を 1 枚減らす'));
    expect(screen.getByRole('heading', { name: 'メインデッキ（40 枚）' })).toHaveFocus();
  });

  it('registers the S7 partial deck with the keyboard alone and removes a row', async () => {
    const user = await renderApp();
    await tabToField(user, 'マスターデュエル');
    expect(screen.getByRole('radio', { name: 'マスターデュエル' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('radio', { name: 'すべてのカードを登録する' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: '一部のカードだけ登録する' })).toBeChecked();
    await user.tab();
    expect(screen.getByRole('spinbutton', { name: 'メインデッキの枚数' })).toHaveFocus();
    await user.tab();
    expect(getField()).toHaveFocus();
    await user.keyboard('十二獣');
    for (const name of ['十二獣モルモラット', '十二獣ラム', '十二獣ブルホーン', '十二獣ワイルドボウ']) {
      await tabUntil(user, `${name}をメインに追加`);
      await user.keyboard('{Enter}{Enter}{Enter}');
    }
    expect(getAnnouncement())
      .toHaveTextContent('十二獣ワイルドボウをメインデッキに追加しました（現在 3 枚）');
    await tabUntil(user, '種類だけの枠を追加');
    await user.keyboard('{Enter}');
    await tabUntil(user, '魔法・罠の枠を 1 枚増やす', true);
    await user.keyboard('{Enter}{Enter}');
    expect(screen.getByText('メインデッキ 40 枚・登録 15 枚・その他 25 枚')).toBeVisible();
    expect(getProblems()).toHaveTextContent('このデッキで初手を作れます');
    await tabUntil(user, '十二獣ラムを外す', true);
    await user.keyboard('{Enter}');
    expect(button('十二獣ブルホーンを外す')).toHaveFocus();
    expect(screen.getByText('メインデッキ 40 枚・登録 12 枚・その他 28 枚')).toBeVisible();
  });

  it('shows no definition status in deck rows when the authored catalog fails', async () => {
    const broken = loadAuthoredCatalog({ '/data/catalog/broken.json': { version: 0 } });
    const user = await renderApp(() => broken);
    await search(user, 'モルモラット');
    await user.click(button('十二獣モルモラットをメインに追加'));
    const row = getRow('十二獣モルモラットを外す');
    expect(row.getByText('モンスター')).toBeVisible();
    expect(row.queryByText('効果の定義あり')).toBeNull();
    expect(row.queryByText('効果の定義なし（手動処理）')).toBeNull();
  });
});
