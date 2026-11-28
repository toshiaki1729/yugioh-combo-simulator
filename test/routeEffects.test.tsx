import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import zoodiac from '../data/catalog/zoodiac.json';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { createSeededRandom } from './core/helpers/openingDecks';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getBoard, getChainRows, getLegend,
  getMoveSummaries, getPreviewAdded, getPreviewSummaries, getRoute, getRouteStatus, getZoneRows,
  tabUntil,
} from './routeScreen';

// 十二獣の定義（data/catalog/zoodiac.json）と、名前と種類だけの小さなカードデータ。
const cards: CardData[] = [
  { konamiId: 12749, name: '十二獣モルモラット', kinds: ['monster'], level: 4,
    monsterTypes: ['effect'] },
  { konamiId: 12753, name: '十二獣ラム', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
  { konamiId: 21780, name: '絢嵐たるスエン', kinds: ['monster'], level: 3,
    monsterTypes: ['effect'] },
  { konamiId: 12789, name: '十二獣ワイルドボウ', kinds: ['monster'], rank: 4,
    monsterTypes: ['xyz', 'effect'] },
  { konamiId: 12786, name: '十二獣ブルホーン', kinds: ['monster'], rank: 4,
    monsterTypes: ['xyz', 'effect'] },
];
const loaded: CardDbLoadResult = { ok: true, value: { version: 1,
  generatedAt: '2026-11-28T00:00:00Z', specialSummonList: { checkedAt: '2026-11-28', count: 0 },
  cards } };
const loadCards = async () => loaded;
const authored = loadAuthoredCatalog({ 'zoodiac.json': zoodiac });
const loadAuthored = () => authored;
const manualNotice = 'この効果には自動で処理できない部分があります。手動処理で記録してください。';
// Tab だけで展開を入力するため、既定の 5 秒では足りない。
const KEYBOARD_TEST_TIMEOUT = 60_000;

async function addCopies(user: UserEvent, name: string, copies: number) {
  for (let count = 0; count < copies; count++) await user.click(button(name));
}

// S7 に近い部分登録のデッキ（モルモラット 3 枚・ラム・スエン、EX にワイルドボウとブルホーン）と、
// モルモラット 1 枚と「その他」4 枚の初手。
async function prepareOpening() {
  const user = userEvent.setup();
  render(<App loadCards={loadCards} loadAuthored={loadAuthored}
    random={createSeededRandom(3)} />);
  const field = screen.getByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(field).toBeEnabled());
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(field, '十二獣');
  await addCopies(user, '十二獣モルモラットをメインに追加', 3);
  await user.click(button('十二獣ラムをメインに追加'));
  await user.click(button('十二獣ワイルドボウを EX に追加'));
  await user.click(button('十二獣ブルホーンを EX に追加'));
  await user.clear(field);
  await user.type(field, '絢嵐');
  await user.click(button('絢嵐たるスエンをメインに追加'));
  await user.click(button('手札を指定する'));
  await user.click(button('十二獣モルモラットを手札に加える'));
  await addCopies(user, 'その他を手札に加える', 4);
  await user.click(button('この 5 枚で初手を作る'));
  return user;
}

async function commitWithKeyboard(user: UserEvent) {
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
}

// 通常召喚で①を誘発効果として挙げ、①を発動する。パスを挟まずに召喚の後の機会に応える。
async function summonAndActivate(user: UserEvent) {
  await tabUntil(user, '通常召喚・セットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '通常召喚する');
  await answerWithKeyboard(user, '十二獣モルモラット');
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  const triggers = getRoute().getByRole('group', { name: '発動する誘発効果を順に選んでください' });
  const first = within(triggers).getAllByRole('checkbox')[0];
  expect(first).toHaveFocus();
  expect(first.closest('label')).toHaveTextContent('十二獣モルモラットの①の効果モンスターゾーン 1');
  await user.keyboard(' ');
  expect(first.closest('label')).toHaveTextContent('1 番目');
  await acceptWithKeyboard(user);
  expect(getPreviewSummaries()).toEqual(['十二獣モルモラットを通常召喚しました。']);
  await commitWithKeyboard(user);
  expect(getRoute().getByRole('heading', { name: '発動を待っている誘発効果' })).toBeVisible();
  expect(getChainRows()).toEqual(['十二獣モルモラットの①の効果']);
  expect(button('効果を発動する')).toHaveFocus();
  expect(getRoute().queryByRole('button', { name: '通常召喚・セットする' })).toBeNull();
  await user.keyboard('{Enter}');
  expect(getPreviewSummaries()).toEqual(['十二獣モルモラットの①の効果を発動しました。']);
  expect(getPreviewAdded()).toEqual([]);
  await commitWithKeyboard(user);
  expect(getChainRows()).toEqual(['チェーン 1: 十二獣モルモラットの①の効果']);
  expect(button('チェーンを解決する')).toHaveFocus();
}

// ①の解決で、デッキの名前から十二獣ラムを選んで墓地へ送る。
async function resolveSend(user: UserEvent) {
  await user.keyboard('{Enter}');
  expect(getRoute().getByText('チェーン 1: 十二獣モルモラットの①の効果を解決します')).toBeVisible();
  expect(getLegend()).toBe('この処理の結果を選んでください');
  expect(getRoute().getByRole('radio', { name: '適用した' })).toBeChecked();
  expect(getRoute().getByRole('radio', { name: '適用した' })).toHaveFocus();
  await acceptWithKeyboard(user);
  expect(getLegend()).toBe('デッキから墓地へ送るカードを選んでください');
  expect(getRoute().getByRole('searchbox', { name: 'カード名で探す' })).toHaveFocus();
  await user.tab();
  await answerWithKeyboard(user, label => label === '十二獣ラムカード名で指定');
  expect(getLegend()).toBe('発動する誘発効果を順に選んでください');
  await acceptWithKeyboard(user);
  expect(getPreviewSummaries()).toEqual(['十二獣モルモラットの①の効果を解決しました。']);
  expect(getPreviewAdded()).toEqual(['両者とも応答しませんでした。', 'チェーンの処理が終わりました。']);
  await commitWithKeyboard(user);
  expect(getZoneRows('墓地')).toEqual(['十二獣ラム']);
  expect(getChainRows()).toEqual([]);
}

async function summonWildbow(user: UserEvent) {
  await tabUntil(user, 'エクストラデッキから召喚する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'エクシーズ召喚');
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  expect(getLegend()).toBe('素材にするモンスターを選んでください');
  expect(getRoute().getByText(/^条件に合わない候補（\d+ 件）$/u)).toBeVisible();
  await answerWithKeyboard(user, '十二獣モルモラットモンスターゾーン 1');
  expect(getLegend()).toBe('十二獣ワイルドボウを置くゾーンを選んでください');
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  await answerWithKeyboard(user, '表側攻撃表示');
  await acceptWithKeyboard(user);
  expect(getPreviewSummaries()).toEqual(['十二獣ワイルドボウをエクシーズ召喚しました。']);
  await commitWithKeyboard(user);
  const zone = getBoard().getByRole('heading', { name: 'モンスターゾーン', level: 4 }).parentElement!;
  const monster = zone.querySelector(':scope > ul > li')!;
  expect(monster.querySelector('.ZoneList-name')).toHaveTextContent('十二獣ワイルドボウ');
  expect(monster.querySelector('.ZoneList-material')).toHaveTextContent('十二獣モルモラット');
}

it('enters the S12 route by keyboard up to the granted effect’s manual part', async () => {
  const user = await prepareOpening();
  await summonAndActivate(user);
  await resolveSend(user);
  await summonWildbow(user);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('効果を発動するカードを選んでください');
  const groups = [...document.querySelectorAll('.MoveForm-groupHeading')].map(row => row.textContent);
  expect(groups).toEqual(['手札', 'モンスターゾーン', '素材', '墓地', 'エクストラデッキ']);
  expect(getRoute().queryByText('デッキ', { selector: '.MoveForm-groupHeading' })).toBeNull();
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  expect(getLegend()).toBe('発動する効果を選んでください');
  await answerWithKeyboard(user, '十二獣モルモラットから付与された効果');
  expect(getRoute().getByText(manualNotice)).toBeVisible();
  expect(getRoute().queryByRole('button', { name: '次へ' })).toBeNull();
  expect(button('戻る')).toBeVisible();
  expect(getMoveSummaries()).toEqual(['十二獣モルモラットを通常召喚しました。',
    '十二獣モルモラットの①の効果を発動しました。', '十二獣モルモラットの①の効果を解決しました。',
    '十二獣ワイルドボウをエクシーズ召喚しました。']);
  await user.click(button('やめる'));
  await chooseFocusAfterCancel(user);
}, KEYBOARD_TEST_TIMEOUT);

async function chooseFocusAfterCancel(user: UserEvent) {
  expect(button('通常召喚・セットする')).toHaveFocus();
  await tabUntil(user, '最後の操作を取り消す');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('最後の操作を取り消しました');
  expect(getRoute().getByRole('heading', { name: '手順' })).toHaveFocus();
  expect(getMoveSummaries()).toHaveLength(3);
}
