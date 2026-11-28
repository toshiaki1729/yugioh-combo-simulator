import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

// 展開の入力の画面テストで共有する操作。キーボードだけで候補を選んで進める。

export function button(name: string) {
  return screen.getByRole('button', { name });
}

export function getRoute() {
  return within(screen.getByRole('region', { name: '展開の入力' }));
}

export function getRouteStatus() {
  return getRoute().getByRole('status');
}

export function getBoard() {
  return within(getRoute().getByRole('heading', { name: '盤面' }).parentElement!);
}

// 盤面の 1 つの領域の行の文字列。見出しの直後のリストを読む。
export function getZoneRows(heading: string, scope = getBoard()) {
  const zone = scope.getByRole('heading', { name: heading, level: 4 }).parentElement!;
  return [...zone.querySelectorAll(':scope > ul > li')].map(row => row.textContent);
}

export function getMoveSummaries() {
  return [...document.querySelectorAll('.MoveList .MoveNodes-summary')].map(row => row.textContent);
}

export function getPreviewSummaries() {
  return [...document.querySelectorAll('.MoveForm-step .MoveNodes-summary')]
    .map(row => row.textContent);
}

export function getPreviewAdded() {
  return [...document.querySelectorAll('.MoveForm-step .MoveNodes-added li')]
    .map(row => row.textContent);
}

export function getChainRows() {
  return [...document.querySelectorAll('.ChainView-row')].map(row => row.textContent);
}

export function getProblem() {
  return document.querySelector('.MoveForm-step .MoveForm-problem')?.textContent ?? '';
}

export function getLegend() {
  return document.querySelector('.MoveForm-step legend')?.textContent ?? '';
}

export async function tabUntil(user: UserEvent, name: string, shift = false) {
  for (let step = 0; step < 150; step++) {
    const focused = document.activeElement;
    if ((focused?.getAttribute('aria-label') ?? focused?.textContent) === name) return;
    await user.tab({ shift });
  }
  throw new Error(`${name} に Tab で届きません`);
}

function readLabel(input: Element) {
  return input.closest('label')!.textContent!;
}

// フォーカスのあるラジオボタンから、文字列が合う候補まで矢印キーで動かして選ぶ。
export async function chooseRadio(user: UserEvent, matches: string | ((label: string) => boolean)) {
  const isMatch = typeof matches === 'string' ? (label: string) => label.startsWith(matches)
    : matches;
  for (let step = 0; step < 60; step++) {
    const focused = document.activeElement as HTMLInputElement;
    expect(focused.type).toBe('radio');
    if (isMatch(readLabel(focused))) {
      if (!focused.checked) await user.keyboard(' ');
      expect(focused).toBeChecked();
      return;
    }
    await user.keyboard('{ArrowDown}');
  }
  throw new Error(`${String(matches)} の候補がありません`);
}

// 問いに答えて「次へ」を押す。次の段の最初の操作にフォーカスが移る。
export async function answerWithKeyboard(user: UserEvent,
  matches: string | ((label: string) => boolean)) {
  await chooseRadio(user, matches);
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
}

// 選んだ状態のまま「次へ」を押す（「適用した」などが最初から選んである問い）。
export async function acceptWithKeyboard(user: UserEvent) {
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
}
