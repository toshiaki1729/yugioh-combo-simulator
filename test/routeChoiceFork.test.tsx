import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { branchKey } from '../src/core';
import { BASELINE_BRANCH_ID } from '../src/moves';
import {
  answerWithKeyboard, button, getLegend, getMoveSummaries, getRoute, getRouteStatus, tabUntil,
} from './routeScreen';
import { getTreeRows, renderBookRoute } from './routeBranchScene';

// S18 の選択の分岐を、絢嵐十二獣の無誘発ルートからキーボードだけで通す。ブルホーンの②でサーチした
// 《絢嵐たるスエン》の代わりに、デッキに残る十二獣モルモラットを手札に加える枝を作る。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const searchChoice = /^解決時に別の選択をする枝を作る（\d+ 手目: 手札に加える）$/u;

function getChoiceRows() {
  return [...document.querySelectorAll('.MoveList .ChoiceFork')].map(row => row.textContent);
}

function getSearchFork() {
  return getRoute().getByRole('button', { name: searchChoice });
}

function readBaseline(route: ReturnType<typeof renderBookRoute>) {
  const { book } = route.current.book!.editor;
  const key = branchKey({ id: BASELINE_BRANCH_ID, revision: book.heads[BASELINE_BRANCH_ID] });
  return JSON.stringify(book.revisions[key]);
}

it('lists recorded choices with a fork button or the reason it cannot fork', () => {
  renderBookRoute();
  expect(getChoiceRows()).toEqual([
    '選んだ処理: 墓地へ送る解決時に別の選択をする枝を作る',
    '選んだ処理: 召喚する「十二獣ワイルドボウ」のこの処理では、ほかの選択肢がありません。',
    '選んだ処理: 素材を取り除く「十二獣モルモラット」のこの処理では、ほかの選択肢がありません。',
    '選んだ処理: 処理を選ぶ解決時に別の選択をする枝を作る',
    '選んだ処理: 召喚する解決時に別の選択をする枝を作る',
    '選んだ処理: 召喚する解決時に別の選択をする枝を作る',
    '選んだ処理: 素材を取り除く「十二獣ブルホーン」のこの処理では、ほかの選択肢がありません。',
    '選んだ処理: 手札に加える解決時に別の選択をする枝を作る',
  ]);
  // 同じ処理の名前のボタンも、何手目かで見分けられる。
  const names = getRoute().getAllByRole('button', { name: /^解決時に別の選択をする枝を作る（/u })
    .map(row => row.getAttribute('aria-label'));
  expect(new Set(names).size).toBe(names.length);
  expect(names).toHaveLength(5);
});

it('cancels a choice fork back to its button, then forks the search to Ratpier and opens it', async () => {
  const user = userEvent.setup();
  const route = renderBookRoute();
  const baseline = readBaseline(route);
  const forkName = getSearchFork().getAttribute('aria-label')!;
  await tabUntil(user, forkName);
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('デッキから手札に加えるカードを選んでください');
  expect(document.querySelector('.MoveForm-step .MoveForm-context'))
    .toHaveTextContent('分岐する選択: 手札に加える');
  expect(screen.getByRole('radio', { name: /^十二獣モルモラット/u })).toHaveFocus();
  // 最初の問いでは戻れない。「やめる」で、押したボタンへ戻る。正本は変わらない。
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(getSearchFork()).toHaveFocus();
  expect(route.current.book!.fork).toBeUndefined();
  expect(readBaseline(route)).toBe(baseline);

  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '十二獣モルモラット');
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝を作りました');
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', '-別のサーチ先: 十二獣モルモラット 入力中 開いています']);
  expect(document.querySelector('.RouteSection-branch'))
    .toHaveTextContent('別のサーチ先: 十二獣モルモラット');
  expect(getMoveSummaries().at(-1)).toContain('十二獣モルモラット');
  expect(document.activeElement).toBe(button('通常召喚・セットする'));
  expect(readBaseline(route)).toBe(baseline);
}, KEYBOARD_TEST_TIMEOUT);
