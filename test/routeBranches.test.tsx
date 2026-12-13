import { screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { getBookArchive } from '../src/moves';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getChainRows, getLegend, getMoveSummaries,
  getBoard, getRoute, getRouteStatus, getZoneRows, tabToField, tabUntil, writeNotes,
} from './routeScreen';
import { createBookRoute, getTreeRows, openZoodiacBook, renderBookRoute } from './routeBranchScene';

// S17・S18 を、絢嵐十二獣の無誘発ルートからキーボードだけで通す。警戒する誘発は、設定の画面（T57）
// の代わりにうらら・泡影・ヴェーラーを渡す。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const ratPoint = '相手の手札誘発を受ける枝を作る（十二獣モルモラットの①の効果の発動に）';
const ashBranch = '灰流うらら（十二獣モルモラットの①の効果に）';
const baselineMoves = [
  'モルモラット A を通常召喚しました。', 'モルモラット A の①を発動しました。',
  'デッキから《十二獣ラム》を墓地へ送りました。',
  'モルモラット A に《十二獣ワイルドボウ》を重ねてエクシーズ召喚しました。',
  'ワイルドボウがモルモラット A から得た効果を発動しました。',
  'デッキからモルモラット B を特殊召喚しました。',
  'モルモラット B に《十二獣ブルホーン》を重ねてエクシーズ召喚しました。',
  'モルモラット B を取り除き、ブルホーンの②を発動しました。',
  '《絢嵐たるスエン》を相手に見せて手札に加えました。',
];

function getPointTexts() {
  return [...document.querySelectorAll('.MoveList .ResponsePoint')].map(row => row.textContent);
}

function getGroupHeadings() {
  return [...document.querySelectorAll('.MoveForm-step .MoveForm-groupHeading')]
    .map(row => row.textContent);
}

function getBoardHeadings() {
  return getBoard().getAllByRole('heading', { level: 4 }).map(heading => heading.textContent ?? '');
}

// 手動処理で動かすカードの候補では、相手のカードに相手の場所を添える。確かめたら入力をやめる。
async function checkOpponentPlace(user: UserEvent) {
  await tabUntil(user, '手動処理で記録する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'モンスターの効果を発動する');
  await answerWithKeyboard(user, '十二獣モルモラット');
  await answerWithKeyboard(user, 'この機会に発動する');
  await answerWithKeyboard(user, 'カードを移動する');
  await answerWithKeyboard(user, '除外する');
  await answerWithKeyboard(user, 'コスト');
  const rows = [...document.querySelectorAll('.MoveForm-step .MoveForm-option')]
    .map(row => row.textContent);
  expect(rows).toContain('灰流うらら相手の墓地');
  expect(rows.filter(row => row?.startsWith('十二獣モルモラット')).every(row =>
    !row?.includes('相手の'))).toBe(true);
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
}

function getBranchHeading() {
  return document.querySelector('.RouteSection-branch');
}

// 応答できる時点の「相手の手札誘発を受ける枝を作る」から、警戒している誘発のうららを発動する。
async function forkWithAsh(user: UserEvent, point = ratPoint) {
  await tabUntil(user, point);
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('相手が発動するカードを選んでください');
  expect(screen.getByRole('radio', { name: '灰流うらら' })).toHaveFocus();
  await answerWithKeyboard(user, '灰流うらら');
  expect(getLegend()).toBe('発動する効果を選んでください');
  await answerWithKeyboard(user, '灰流うららの①の効果');
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝を作りました');
  expect(button('チェーンを解決する')).toHaveFocus();
}

// うらら（チェーン 2）とモルモラットの①（チェーン 1）を順に解決する。①は無効になる。
async function resolveAshChain(user: UserEvent) {
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual(['チェーン 1: 十二獣モルモラットの①の効果効果を無効にされました',
    'チェーン 2: 灰流うららの①の効果解決済み']);
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual([]);
  expect(button('通常召喚・セットする')).toHaveFocus();
}

// モルモラット A を素材にワイルドボウをエクシーズ召喚する。
async function summonWildbow(user: UserEvent) {
  await tabUntil(user, 'エクストラデッキから召喚する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'エクシーズ召喚');
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  expect(getLegend()).toBe('素材にするモンスターを選んでください');
  await user.keyboard(' ');
  await acceptWithKeyboard(user);
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  await answerWithKeyboard(user, '表側攻撃表示');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
}

// 定義のないカードの発動を、操作を足さずに説明だけで記録する。
async function recordManualActivation(user: UserEvent, note: string) {
  expect(getLegend()).toBe('発動する効果を選んでください');
  await answerWithKeyboard(user, '手動処理で記録する');
  await tabUntil(user, '操作の入力を終える');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('手動処理の説明を入力してください');
  await writeNotes(user, note, 'カードの本文を確認しました。');
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝を作りました');
}

it('forks with Ash at the marked Ratpier point, resolves, continues and records a landing', async () => {
  const user = userEvent.setup();
  const route = renderBookRoute();
  const baselineBook = JSON.stringify(route.current.book!.editor.book);
  expect(getTreeRows()).toEqual(['無誘発ルート 停止 開いています']);
  const points = getPointTexts();
  expect(points).toHaveLength(8);
  expect(points[0]).toBe('十二獣モルモラットの①の効果の発動に'
    + 'この時点で撃てる誘発: 灰流うらら・無限泡影相手の手札誘発を受ける枝を作る');
  // 定義のないヴェーラーは警戒していても撃てるとは示さない。どの時点からも分岐できる。
  expect(points.join('')).not.toContain('ヴェーラー');
  expect(getRoute().getAllByRole('button', { name: /^相手の手札誘発を受ける枝を作る（/ })).toHaveLength(8);

  await tabUntil(user, ratPoint);
  await user.keyboard('{Enter}');
  expect(getGroupHeadings()).toEqual(['警戒している誘発', '定義のある誘発', '名前で探す']);
  const definedGroup = getRoute().getByText('定義のある誘発').parentElement!;
  expect(within(definedGroup).getAllByRole('radio')).toEqual([within(definedGroup).getByRole('radio', { name: '幽鬼うさぎ' })]);
  expect(getRoute().getByText('分岐する時点: 十二獣モルモラットの①の効果の発動に')).toBeVisible();
  expect(getRoute().getByRole('searchbox', { name: 'カード名で検索' })).toBeVisible();
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(button(ratPoint)).toHaveFocus();
  expect(JSON.stringify(route.current.book!.editor.book)).toBe(baselineBook);

  expect(getBoardHeadings().some(text => text.startsWith('相手の'))).toBe(false);
  await forkWithAsh(user);
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch} 入力中 開いています`]);
  // 相手が手札に仮定した灰流うららは、コストで相手の墓地へ送られている。
  expect(getZoneRows('相手の墓地')).toEqual(['灰流うらら']);
  expect(getBoardHeadings().filter(text => text.startsWith('相手の'))).toEqual(['相手の墓地']);
  expect(getBranchHeading()).toHaveTextContent(ashBranch);
  await resolveAshChain(user);
  await checkOpponentPlace(user);
  await summonWildbow(user);
  await tabUntil(user, '着地点を記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('着地点を記録しました');
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch} 着地点 開いています`]);
  const landing = within(getRoute().getByRole('heading', { name: '着地点' }).parentElement!);
  expect(getZoneRows('相手の墓地', landing)).toEqual(['灰流うらら']);
  expect(getMoveSummaries().slice(2, 5)).toEqual(['灰流うららの①の効果を発動しました。',
    '灰流うららの①の効果を解決しました。', '十二獣モルモラットの①の効果を解決しました。']);

  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  expect(getBranchHeading()).toHaveFocus();
  expect(getBranchHeading()).toHaveTextContent('無誘発ルート');
  expect(getMoveSummaries()).toEqual(baselineMoves);
  const book = route.current.book!.editor.book;
  expect(Object.keys(book.heads)).toHaveLength(2);
  expect(getBookArchive(book).ok).toBe(true);
}, KEYBOARD_TEST_TIMEOUT);

it('selects an undecidable card from the third group by keyboard', async () => {
  const user = userEvent.setup();
  const editor = openZoodiacBook();
  const catalog = editor.session.catalog;
  const cards = catalog.cards.map(card => card.konamiId === 21486
    ? { ...card, effects: [{ ...card.effects[0], clauses: [] }] } : card);
  renderBookRoute(createBookRoute({ ...editor, session: { ...editor.session, catalog: { ...catalog, cards } } }));
  await tabUntil(user, ratPoint);
  await user.keyboard('{Enter}');
  expect(getGroupHeadings()).toEqual(['警戒している誘発', '定義のある誘発', '確かめられない誘発', '名前で探す']);
  const group = getRoute().getByText('確かめられない誘発').parentElement!;
  const name = 'アルトメギア・メセナ－覚醒－';
  expect(within(group).getByRole('radio', { name })).not.toBeChecked();
  // T135: 確かめられない誘発には、足りない事実を名前の下に添え、説明として読み上げる。
  const reason = within(group).getByRole('radio', { name }).getAttribute('aria-describedby')!;
  expect(document.getElementById(reason)?.textContent).toMatch(/^情報不足: /u);
  await answerWithKeyboard(user, name);
  expect(getLegend()).toBe('発動する効果を選んでください');
  expect(getRoute().getByRole('radio', { name: '手動処理で記録する' })).toBeEnabled();
}, KEYBOARD_TEST_TIMEOUT);

it('opens search alone by keyboard and records the selected card manually', async () => {
  const user = userEvent.setup();
  const editor = openZoodiacBook();
  const catalog = editor.session.catalog;
  const cards = catalog.cards.filter(row => ![12950, 13631, 11708].includes(row.konamiId));
  renderBookRoute(createBookRoute({ ...editor, session: { ...editor.session, catalog: { ...catalog, cards } } }, []));
  await tabUntil(user, ratPoint);
  await user.keyboard('{Enter}');
  expect(getGroupHeadings()).toEqual(['名前で探す']);
  await tabToField(user, 'カード名で検索');
  await user.keyboard('増殖');
  await tabUntil(user, '選ぶ（増殖するＧ）');
  await user.keyboard('{Enter}');
  await recordManualActivation(user, '相手が手札から発動しました。');
  expect(getTreeRows().at(-1)).toContain('増殖するＧ');
  expect(button('チェーンを解決する')).toHaveFocus();
}, KEYBOARD_TEST_TIMEOUT);

it('keeps a second reply, a branch from a branch and manual Veiler and Maxx C branches, and deletes one', async () => {
  const user = userEvent.setup();
  renderBookRoute();
  await forkWithAsh(user);
  await resolveAshChain(user);
  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  await forkWithAsh(user);
  await tabUntil(user, '相手の手札誘発を受ける枝を作る（灰流うららの①の効果の発動に）');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'エフェクト・ヴェーラー');
  await recordManualActivation(user, '手札から捨てて発動しました。');
  const veilerBranch = 'エフェクト・ヴェーラー（灰流うららの①の効果に）';
  // 同じ時点・同じ誘発の応手は同じ名前になるため、作った順の番号を添えて見分ける。
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch}（1 本目） 入力中`,
    `-${ashBranch}（2 本目） 入力中`, `--${veilerBranch} 入力中 開いています`]);
  expect(getMoveSummaries().at(-1)).toBe('エフェクト・ヴェーラーの効果を発動しました。');

  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  await tabUntil(user, '相手の手札誘発を受ける枝を作る（十二獣ブルホーンのエクシーズ召喚後に）');
  await user.keyboard('{Enter}');
  await tabToField(user, 'カード名で検索');
  await user.keyboard('増殖');
  await tabUntil(user, '選ぶ（増殖するＧ）');
  await user.keyboard('{Enter}');
  await recordManualActivation(user, '相手が手札から発動しました。');
  expect(getTreeRows().at(-1)).toBe('-増殖するＧ（十二獣ブルホーンのエクシーズ召喚後に） 入力中 開いています');

  // 分かれた枝がある操作は取り消せない。理由はボタンの隣に出る。
  getRoute().getByRole('button', { name: `開く（${ashBranch}（2 本目））` }).focus();
  await user.keyboard('{Enter}');
  await tabUntil(user, '最後の操作を取り消す');
  await user.keyboard('{Enter}');
  const refusal = getRoute().getByText('この操作から分かれた枝があるため、取り消せません。'
    + '直すときは「この操作を直す」を使ってください。');
  expect(refusal).toBeVisible();
  expect(refusal).toHaveAttribute('aria-live', 'polite');
  expect(button('最後の操作を取り消す')).toHaveFocus();

  const remove = getRoute().getByRole('button',
    { name: `この枝を削除する（${ashBranch}（2 本目））` });
  remove.focus();
  await user.keyboard('{Enter}');
  const confirm = getRoute().getByRole('group',
    { name: 'この枝と、ここから分かれた 1 本の枝を削除します。元に戻せません。' });
  // 消す操作の確認なので「やめる」が先にあり、開いた直後の Enter は何も消さない。
  expect(within(confirm).getByRole('button', { name: 'やめる' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(remove).toHaveFocus();
  expect(getTreeRows()).toHaveLength(5);
  await user.keyboard('{Enter}');
  await user.keyboard('{Tab}');
  expect(within(getRoute().getByRole('group', { name: /を削除します。/u }))
    .getByRole('button', { name: '削除する' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝を削除しました');
  expect(screen.getByRole('heading', { name: '枝', level: 3 })).toHaveFocus();
  expect(getTreeRows()).toEqual(['無誘発ルート 停止 開いています', `-${ashBranch} 入力中`,
    '-増殖するＧ（十二獣ブルホーンのエクシーズ召喚後に） 入力中']);
}, KEYBOARD_TEST_TIMEOUT);
