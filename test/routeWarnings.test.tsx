import { screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { button, getLegend, tabUntil } from './routeScreen';
import { getDeckWarnings } from '../src/ui/deck/warningWorkspace';
import { ash, getTreeRows, impermanence, veiler } from './routeBranchScene';
import { ogre, renderWarningsAndRoute } from './routeWarningsScene';

// S19 を、枝を持つ展開で通す。設定の欄で変えた警戒する誘発が、開いている枝のまま応答できる時点の
// 表示と、分岐で選ぶカードのグループに、すぐに反映される。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const ratTiming = '十二獣モルモラットの①の効果の発動に';
const ratPoint = `相手の手札誘発を受ける枝を作る（${ratTiming}）`;
const ashBranch = '灰流うらら（十二獣モルモラットの①の効果に）';

function getRatPoint() {
  return document.querySelector('.MoveList .ResponsePoint')?.textContent;
}

function getWarnings() {
  return within(screen.getByRole('group', { name: '警戒する誘発' }));
}

function getWarningRows() {
  return [...document.querySelectorAll('.DeckWarnings .DeckRow')].map(row =>
    [...row.querySelectorAll('.DeckRow-name, .DeckWarnings-mark')].map(cell => cell.textContent)
      .join(' '));
}

// 分岐で相手のカードを尋ねる問いの、グループの見出しと各グループの候補。
function getCardGroups() {
  return [...document.querySelectorAll('.MoveForm-step .MoveForm-group')].map(group => [
    group.querySelector('.MoveForm-groupHeading')?.textContent,
    ...[...group.querySelectorAll('.MoveForm-optionName')].map(row => row.textContent)]);
}

async function openRatFork(user: UserEvent) {
  await tabUntil(user, ratPoint);
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('相手が発動するカードを選んでください');
}

it('changes the marks and the fork’s warned group at once, keeping the open branch and revision', async () => {
  const user = userEvent.setup();
  const latest = renderWarningsAndRoute();
  const opened = latest.route.book!.editor.ref;
  const tree = getTreeRows();
  expect(tree).toEqual(['無誘発ルート 停止 開いています', `-${ashBranch} 入力中`]);
  expect(getRatPoint()).toBe(`${ratTiming}この時点で撃てる誘発: 灰流うらら・無限泡影相手の手札誘発を受ける枝を作る`);
  await openRatFork(user);
  expect(getCardGroups()).toEqual([['警戒している誘発', '灰流うらら', '無限泡影', 'エフェクト・ヴェーラー'],
    ['定義のある誘発', '幽鬼うさぎ'], ['名前で探す']]);
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(button(ratPoint)).toHaveFocus();

  // このデッキでは泡影を外す。印はその場で変わり、フォーカスは設定の欄に残る。
  await tabUntil(user, 'このデッキでは外す（無限泡影）', true);
  await user.keyboard('{Enter}');
  expect(button('外すのをやめる（無限泡影）')).toHaveFocus();
  expect(getRatPoint()).toBe(`${ratTiming}この時点で撃てる誘発: 灰流うらら相手の手札誘発を受ける枝を作る`);

  // このデッキだけにうさぎを足す。
  await tabUntil(user, '誘発を追加する');
  await user.keyboard('{Enter}');
  expect(getWarnings().getByRole('searchbox', { name: 'カード名で検索' })).toHaveFocus();
  await user.keyboard('うさぎ');
  await tabUntil(user, 'このデッキだけに追加する（幽鬼うさぎ）');
  await user.keyboard('{Enter}');
  expect(document.querySelector('.DeckWarnings > [role="status"]'))
    .toHaveTextContent('幽鬼うさぎをこのデッキで警戒します');
  expect(getWarningRows()).toEqual(['灰流うらら', '無限泡影 このデッキでは外す', 'エフェクト・ヴェーラー',
    '幽鬼うさぎ このデッキだけ追加']);
  expect(getRatPoint()).toBe(`${ratTiming}この時点で撃てる誘発: 灰流うらら・幽鬼うさぎ相手の手札誘発を受ける枝を作る`);

  // 同じ枝・同じ版のまま。枝は減らない。分岐の問いは新しい「警戒している誘発」を使う。
  expect(latest.route.book!.editor.ref).toEqual(opened);
  expect(getTreeRows()).toEqual(tree);
  await openRatFork(user);
  expect(getCardGroups()).toEqual([['警戒している誘発', '灰流うらら', 'エフェクト・ヴェーラー', '幽鬼うさぎ'],
    ['定義のある誘発', '無限泡影'], ['名前で探す']]);
  expect(Object.keys(latest.route.book!.editor.book.heads)).toHaveLength(2);
  // 同じ環境を選んだ別のデッキの設定は変わらない。
  expect(getDeckWarnings(latest.warnings, 'other-deck')).toEqual([ash, impermanence, veiler]);
  expect(getDeckWarnings(latest.warnings, latest.deckId)).toEqual([ash, veiler, ogre]);
}, KEYBOARD_TEST_TIMEOUT);

it('keeps another opened branch open when the warnings change, and drops only a pending fork draft', async () => {
  const user = userEvent.setup();
  const latest = renderWarningsAndRoute();
  await tabUntil(user, `開く（${ashBranch}）`);
  await user.keyboard('{Enter}');
  const opened = latest.route.book!.editor.ref;
  const books = latest.route.book!.editor.book;
  expect(opened.id).not.toBe('branch:baseline');
  await tabUntil(user, '相手の手札誘発を受ける枝を作る（灰流うららの①の効果の発動に）');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('相手が発動するカードを選んでください');
  await tabUntil(user, 'このデッキでは外す（灰流うらら）', true);
  await user.keyboard('{Enter}');
  expect(button('外すのをやめる（灰流うらら）')).toHaveFocus();
  // 仮の正本で入力していた分岐の下書きは捨てる。正本と開いている枝は変わらない。
  expect(latest.route.book!.fork).toBeUndefined();
  expect(latest.route.form.stage).toBe('idle');
  expect(latest.route.book!.editor.ref).toEqual(opened);
  expect(latest.route.book!.editor.book).toBe(books);
  expect(document.querySelector('.RouteSection-branch')).toHaveTextContent(ashBranch);
}, KEYBOARD_TEST_TIMEOUT);
