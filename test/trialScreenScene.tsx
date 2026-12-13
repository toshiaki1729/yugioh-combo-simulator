import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import { createCardDb, type CardData } from '../src/carddb';
import type { BookEditor } from '../src/moves';
import { renderGoalScreen } from './routeGoalScene';
import { getLegend, getRouteStatus } from './routeScreen';

// 試行 1〜3 の画面テストで共有する操作。試行の正本は、下書きから組み立てた試行のフィクスチャ
// （test/fixtures/trials）を使い、画面ではその上で分岐・比較・選び直しを操作する。

/** 試行の正本のカタログから、名前で探せる小さなカードデータを作り、展開の入力と目標と比較を描く。 */
export function renderTrial(editor: BookEditor, warned: readonly number[]) {
  const catalog = editor.session.catalog;
  const cards = catalog.cards.map((card): CardData => ({ konamiId: card.konamiId, name: card.name,
    kinds: [card.attributes.kinds?.[0] ?? 'monster'] }));
  const cardDb = createCardDb({ version: 1, generatedAt: 'test', cards });
  return renderGoalScreen(editor, catalog, cardDb, [...warned]);
}

/** 入力欄の今の段。 */
export function getStep() {
  return within(document.querySelector<HTMLElement>('.MoveForm-step')!);
}

/** 応答できる時点の行。timing はその行の時点の説明（「…の発動に」など）。 */
export function getPoint(timing: string, index = 0) {
  const rows = [...document.querySelectorAll<HTMLElement>('.ResponsePoint')]
    .filter(row => row.querySelector('.ResponsePoint-timing')?.textContent === timing);
  return rows[index];
}

/** 応答できる時点の「この時点で撃てる誘発: …」の文。無ければ空。 */
export function getMarks(timing: string, index = 0) {
  return getPoint(timing, index)?.querySelector('.ResponsePoint-able')?.textContent ?? '';
}

/** マウスで候補を選んで「次へ」を押す。name は候補の読み上げる名前。 */
export async function answerByMouse(user: UserEvent, name: RegExp | string,
  role: 'radio' | 'checkbox' = 'radio') {
  const [option] = getStep().getAllByRole(role, { name });
  await user.click(option);
  await user.click(screen.getByRole('button', { name: '次へ' }));
}

/** 最初から選んである答え（「適用した」など）のまま、マウスで「次へ」を押す。 */
export async function acceptByMouse(user: UserEvent, legend: string) {
  expect(getLegend()).toBe(legend);
  await user.click(screen.getByRole('button', { name: '次へ' }));
}

/** マウスで「この内容で記録する」を押し、読み上げる結果を確かめる。 */
export async function commitByMouse(user: UserEvent, notice = '手順を記録しました') {
  await user.click(screen.getByRole('button', { name: 'この内容で記録する' }));
  expect(getRouteStatus()).toHaveTextContent(notice);
}

/** 手順の一覧の、操作ごとの手の文（要約・判定・理由・ラベル）。 */
export function getActionTexts(index: number) {
  const action = document.querySelectorAll('.MoveList-action')[index];
  return [...action.querySelectorAll('.MoveNodes-node')].map(node =>
    [...node.querySelectorAll('p')].map(row => row.textContent));
}

/** 比較の 1 つの見出しの欄。行ごとに、小見出しと両側の文。 */
export function readComparisonBlock(heading: string) {
  const block = [...document.querySelectorAll('.Comparison-block')]
    .find(row => row.querySelector('h5')?.textContent === heading)!;
  const note = block.querySelector(':scope > .Comparison-unknown')?.textContent;
  const rows = [...block.querySelectorAll('.Comparison-row')].map(row => {
    const sides = [...row.querySelectorAll('.Comparison-side')].map(side =>
      [...side.querySelectorAll('li, .GoalNotes-text, .Comparison-unknown')]
        .map(line => line.textContent));
    return { label: row.querySelector('.Comparison-label')?.textContent, before: sides[0],
      after: sides[1] };
  });
  return note ? { note, rows } : { rows };
}

/** 比較の前に出す注記（比べている枝と版・手動処理・停止など）。 */
export function getComparisonNotes() {
  return [...document.querySelectorAll('.Comparison > .Comparison-note')]
    .map(row => row.textContent);
}

/** 目標と比較の欄で、枝の比較を開く。label はボタンの読み上げる名前。 */
export async function openComparison(user: UserEvent, label: string) {
  const goals = within(screen.getByRole('region', { name: '目標と比較' }));
  await user.click(goals.getByRole('button', { name: label }));
}

/** 開いている比較を閉じる。 */
export async function closeComparison(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: '比較を閉じる' }));
}

/** 着地点の妨害の内訳を書いて記録する。 */
export async function writeBreakdown(user: UserEvent, text: string) {
  const field = screen.getByRole('textbox', { name: '妨害の内訳' });
  await user.clear(field);
  await user.type(field, text);
  await user.click(screen.getByRole('button', { name: '妨害の内訳を記録する' }));
}
