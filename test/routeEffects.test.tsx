import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import artmage from '../data/catalog/artmage.json';
import zoodiac from '../data/catalog/zoodiac.json';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { createSeededRandom } from './core/helpers/openingDecks';
import {
  acceptWithKeyboard, answerWithKeyboard, button, chooseRadio, getBoard, getChainRows, getLegend,
  writeNotes,
  getMoveSummaries, getPreviewAdded, getPreviewSummaries, getProblem, getRoute, getRouteStatus,
  getZoneRows,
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
// 十二獣の定義が参照する出典の一部（デッキのシャッフル）は artmage.json にあるため、両方を読む。
const authored = loadAuthoredCatalog({ 'zoodiac.json': zoodiac, 'artmage.json': artmage });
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
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={loadAuthored}
    random={createSeededRandom(3)} />);
  const field = await screen.findByRole('searchbox', { name: 'カード名で検索' });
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

// 誘発効果が 1 つだけならラジオボタン、複数ならチェックボックスで出る。どちらもキーボードで選ぶ。
async function chooseTrigger(user: UserEvent, label: string) {
  const triggers = getRoute().getByRole('group', { name: '発動する誘発効果を順に選んでください' });
  const [first] = within(triggers).queryAllByRole('checkbox');
  if (!first) {
    await chooseRadio(user, label);
    return;
  }
  expect(first).toHaveFocus();
  expect(first.closest('label')).toHaveTextContent(label);
  await user.keyboard(' ');
  expect(first.closest('label')).toHaveTextContent('1 番目');
}

// 発動できる誘発効果を尋ねられたら、何も選ばずに進む。
async function skipTriggers(user: UserEvent) {
  if (getLegend() === '発動する誘発効果を順に選んでください') await acceptWithKeyboard(user);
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
  await chooseTrigger(user, '十二獣モルモラットの①の効果モンスターゾーン 1');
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
  await skipTriggers(user);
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
  await skipTriggers(user);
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
  expect(getLegend()).toBe('追加する操作を選んでください');
  expect(button('操作の入力を終える')).toBeVisible();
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

// ワイルドボウがモルモラットから得た効果を発動する。素材を確かめる節は手動処理で、コストは定義どおりに選ぶ。
async function activateGrantedByHand(user: UserEvent) {
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  await answerWithKeyboard(user, '十二獣モルモラットから付与された効果');
  expect(getLegend()).toBe('追加する操作を選んでください');
  expect(getRoute().getByText(manualNotice)).toBeVisible();
  const operations = within(getRoute().getByRole('heading', { name: '追加した操作' }).parentElement!);
  expect(operations.getByText('なし')).toBeVisible();
  expect(getRoute().getByRole('heading', { name: '操作した後の盤面' })).toBeVisible();
  await tabUntil(user, '操作の入力を終える');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('コストとして取り除く素材を選んでください');
  await answerWithKeyboard(user, '十二獣モルモラット素材');
  expect(getLegend()).toBe('手動処理の説明を入力してください');
  expect(getRoute().getByRole('textbox', { name: '何をしたか' })).toHaveFocus();
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe('「何をしたか」を入力してください。');
  await writeNotes(user, '素材のモルモラットが与えた効果として発動しました。',
    '素材のモルモラットを取り除いても、発動した効果は処理します。');
  expect(getPreviewLabels()).toEqual(['手動処理']);
  await commitWithKeyboard(user);
  expect(getMoveLabels()).toEqual(['手動処理']);
  // 一部を手動処理した発動も、手順の一覧ではコストではなく発動として要約する。
  expect(getMoveSummaries().at(-1)).toBe('十二獣ワイルドボウの効果を発動しました。');
  expect(getChainRows()).toEqual(['チェーン 1: 十二獣ワイルドボウに付与された効果']);
  expect(button('チェーンを解決する')).toHaveFocus();
}

// 付与された効果の解決はすべて定義どおりに入力し、デッキのモルモラット B を特殊召喚する。
async function resolveGranted(user: UserEvent) {
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  expect(getLegend()).toBe('行う処理を選んでください');
  await answerWithKeyboard(user, 'デッキから特殊召喚する');
  await acceptWithKeyboard(user);
  expect(getLegend()).toBe('デッキから特殊召喚するモンスターを選んでください');
  await user.tab();
  await answerWithKeyboard(user, label => label === '十二獣モルモラットカード名で指定');
  await answerWithKeyboard(user, '十二獣モルモラットデッキ・1 枚目');
  await answerWithKeyboard(user, 'モンスターゾーン 2');
  await answerWithKeyboard(user, '表側攻撃表示');
  await skipTriggers(user);
  expect(getPreviewLabels()).toEqual([]);
  await commitWithKeyboard(user);
  expect(getMoveLabels()).toEqual(['手動処理']);
  expect(getChainRows()).toEqual([]);
}

async function summonBullhornAndSearch(user: UserEvent) {
  await tabUntil(user, 'エクストラデッキから召喚する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'エクシーズ召喚');
  await answerWithKeyboard(user, '十二獣ブルホーン');
  await answerWithKeyboard(user, '十二獣モルモラットモンスターゾーン 2');
  await answerWithKeyboard(user, 'モンスターゾーン 2');
  await answerWithKeyboard(user, '表側攻撃表示');
  await skipTriggers(user);
  await commitWithKeyboard(user);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '十二獣ブルホーン');
  await answerWithKeyboard(user, '十二獣ブルホーンの②の効果');
  await answerWithKeyboard(user, '十二獣モルモラット素材');
  await commitWithKeyboard(user);
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  await user.tab();
  await answerWithKeyboard(user, label => label === '絢嵐たるスエンカード名で指定');
  await commitWithKeyboard(user);
  expect(getZoneRows('手札')).toContain('絢嵐たるスエン公開');
}

function getPreviewLabels() {
  return [...document.querySelectorAll('.MoveForm-step .MoveNodes-labels')]
    .map(row => row.textContent);
}

function getMoveLabels() {
  return [...document.querySelectorAll('.MoveList .MoveNodes-labels')].map(row => row.textContent);
}

it('enters the S12 route by keyboard through the granted effect’s manual part to its landing', async () => {
  const user = await prepareOpening();
  await summonAndActivate(user);
  await resolveSend(user);
  await summonWildbow(user);
  await activateGrantedByHand(user);
  await resolveGranted(user);
  await summonBullhornAndSearch(user);
  await tabUntil(user, '着地点を記録する');
  await user.keyboard('{Enter}');
  const heading = getRoute().getByRole('heading', { name: '着地点' });
  expect(heading).toHaveFocus();
  const landing = within(heading.parentElement!);
  expect(landing.getByText('手動処理を含む')).toBeVisible();
  expect(getZoneRows('モンスターゾーン', landing)).toEqual(['十二獣ワイルドボウゾーン 1・表側攻撃表示',
    '十二獣ブルホーンゾーン 2・表側攻撃表示']);
  expect([...getZoneRows('墓地', landing)].sort()).toEqual(['十二獣モルモラット', '十二獣モルモラット',
    '十二獣ラム']);
  expect(getZoneRows('手札', landing)).toContain('絢嵐たるスエン');
  // エクストラデッキの 2 枚はどちらも召喚したので、裏側のカードは残っていない。
  expect(getZoneRows('エクストラデッキ', landing)).toEqual([]);
}, KEYBOARD_TEST_TIMEOUT);

// 発動時の手動の操作で素材を先に取り除くと、定義のコストに選べる素材が残らない。そのときも
// フォーカスは段の中（条件に合わない候補の見出し）に置き、<body> へ落とさない。
it('keeps the focus in a step whose candidates all fail the condition', async () => {
  const user = await prepareOpening();
  await summonAndActivate(user);
  await resolveSend(user);
  await summonWildbow(user);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  await answerWithKeyboard(user, '十二獣モルモラットから付与された効果');
  await answerWithKeyboard(user, '素材を取り除く');
  await answerWithKeyboard(user, '墓地');
  await tabUntil(user, '操作の入力を終える');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('コストとして取り除く素材を選んでください');
  // 候補はすべて、閉じた「条件に合わない候補」の中にある。
  const summary = getRoute().getByText(/^条件に合わない候補（\d+ 件）$/u);
  const folded = summary.closest('details')!;
  expect(folded).not.toHaveAttribute('open');
  expect(getRoute().getAllByRole('radio', { hidden: true }).every(radio => folded.contains(radio)))
    .toBe(true);
  expect(summary).toHaveFocus();
  await tabUntil(user, '戻る');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('追加する操作を選んでください');
}, KEYBOARD_TEST_TIMEOUT);
