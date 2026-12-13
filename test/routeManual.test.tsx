import { render, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { startOpening, type DeckVersion } from '../src/core';
import { startRouteSession, type RouteSession } from '../src/moves';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { clause, definition, withEffects } from './moves/draftScene';
import { valueOf } from './core/helpers/branchRoute';
import { catalog, db, scene } from './moves/scene';
import {
  acceptWithKeyboard, answerWithKeyboard, button, chooseRadio, getBoard, getChainRows, getLegend,
  getMoveSummaries, getProblem, getRoute, getRouteStatus, getZoneRows, tabToCandidates, tabToField,
  tabUntil, writeNotes,
} from './routeScreen';

// 作った展開から、展開の入力だけを描く。名前の検索には小さなカードデータを使う。
function Harness({ session }: { session: RouteSession }) {
  const [route, setRoute] = useState<RouteWorkspace>({ session, startProblem: '', form: idleForm,
    notice: '', landingProblem: '', focus: undefined, serial: 0, searchCards: db.search });
  function dispatch(action: Parameters<typeof reduceRoute>[1]) {
    setRoute(current => reduceRoute(current, action));
  }
  return <RouteSection route={route} dispatch={dispatch} />;
}

// 下級の①は 1 枚ドローする。上級には効果の定義がない。
const draw = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
const KEYBOARD_TEST_TIMEOUT = 60_000;
// 定義の節が参照する出典。着地点の記録（保存形式への書き出し）で参照先が要る。
const evidence = { id: 'evidence', kind: 'cardText', url: 'https://example.com/card/90001',
  context: { format: 'MD' }, premises: [], isUnconfirmed: false, derivedFrom: [],
  capturedOn: '2026-11-28' } as const;

function withEvidence(session: RouteSession): RouteSession {
  return { ...session, catalog: { ...session.catalog, evidence: [evidence] } };
}

function getOperations() {
  const heading = getRoute().getByRole('heading', { name: '追加した操作' });
  return [...heading.parentElement!.querySelectorAll('li')].map(row => row.textContent);
}

function getPreviewBoard() {
  return within(getRoute().getByRole('heading', { name: '操作した後の盤面' }).parentElement!);
}

// 入力欄の中の盤面は、領域の見出しが 1 段下（h5）になる。
function getPreviewRows(heading: string) {
  const zone = getPreviewBoard().getByRole('heading', { name: heading, level: 5 }).parentElement!;
  return [...zone.querySelectorAll(':scope > ul > li')].map(row => row.textContent);
}

function getOptionTexts() {
  return [...document.querySelectorAll('.MoveForm-step .MoveForm-option')]
    .map(row => row.textContent);
}

function getMoveLabels() {
  return [...document.querySelectorAll('.MoveList .MoveNodes-labels')].map(row => row.textContent);
}

function getDeckCount(scope = getBoard()) {
  return scope.getByRole('heading', { name: 'デッキ' }).nextElementSibling!.textContent;
}

// 「手動処理で記録する」から種類と効果の名前を決め、処理を行うカードを選ぶ。
async function startManual(user: UserEvent, kind: string, source: string, label = '') {
  await tabUntil(user, '手動処理で記録する');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('手動処理で記録する内容を選んでください');
  await chooseRadio(user, kind);
  if (label) {
    await tabToField(user, '効果の名前（任意）');
    await user.keyboard(label);
  }
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, source);
}

// 名前で探す欄にフォーカスがある問いでは、Tab で候補の一覧に移ってから選ぶ。候補が多い問いでは、
// 間にある絞り込みの欄も Tab で越える。
async function answerAfterSearch(user: UserEvent, label: string) {
  expect(getRoute().getByRole('searchbox', { name: 'カード名で探す' })).toHaveFocus();
  await tabToCandidates(user);
  await answerWithKeyboard(user, label);
}

async function finishOperations(user: UserEvent) {
  await tabUntil(user, '操作の入力を終える');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('手動処理の説明を入力してください');
}

async function commitWithKeyboard(user: UserEvent) {
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
}

// 上級の効果を手動処理で発動する。自身を捨てるコストを発動時に、デッキの振り子を手札に加える処理を解決時に入力する。
async function activateBaseCard(user: UserEvent) {
  await startManual(user, 'モンスターの効果を発動する', '上級', '①');
  expect(getLegend()).toBe('追加する操作を選んでください');
  expect(getOperations()).toEqual([]);
  await answerWithKeyboard(user, 'カードを移動する');
  expect(getLegend()).toBe('カードをどう動かすかを選んでください');
  await answerWithKeyboard(user, '捨てる');
  expect(getLegend()).toBe('コストか、効果の処理かを選んでください');
  await answerWithKeyboard(user, 'コスト');
  expect(getLegend()).toBe('コストとして捨てるカードを選んでください');
  await answerAfterSearch(user, '上級手札');
  expect(getLegend()).toBe('追加する操作を選んでください');
  expect(getOperations()).toEqual(['コスト 捨てる: 上級（手札 → 墓地）']);
  expect(getPreviewRows('墓地')).toEqual(['上級']);
  expect(getZoneRows('墓地')).toEqual([]);
  await finishOperations(user);
  expect(getRoute().getByText('出典を選ぶ（任意・1 件）')).toBeVisible();
  await writeNotes(user, '上級を捨てて発動しました。', 'カードの本文を確認しました。');
  await commitWithKeyboard(user);
  expect(getMoveSummaries()).toEqual(['上級の効果を発動しました。']);
  expect(getMoveLabels()).toEqual(['手動処理']);
  expect(getChainRows()).toEqual(['チェーン 1: 上級の①の効果']);
  expect(getZoneRows('墓地')).toEqual(['上級']);
  expect(button('チェーンを解決する')).toHaveFocus();
  // チェーンの途中では、チェーンに積む発動だけを手動処理で記録できる。
  await tabUntil(user, '手動処理で記録する');
  await user.keyboard('{Enter}');
  const kinds = within(getRoute().getByRole('group', { name: '手動処理で記録する内容を選んでください' }))
    .getAllByRole('radio').map(radio => radio.closest('label')!.textContent);
  expect(kinds).not.toContain('チェーンを作らない手順として記録する');
  expect(kinds).toContain('モンスターの効果を発動する');
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(button('チェーンを解決する')).toHaveFocus();
}

async function resolveBaseCard(user: UserEvent) {
  await user.keyboard('{Enter}');
  expect(getRoute().getByText('チェーン 1: 上級の①の効果を解決します')).toBeVisible();
  await answerWithKeyboard(user, 'カードを移動する');
  await answerWithKeyboard(user, '手札に加える');
  expect(getLegend()).toBe('手札に加えるカードを選んでください');
  await answerAfterSearch(user, '振り子カード名で指定');
  expect(getOperations()).toEqual(['手札に加える: 振り子（デッキ → 手札）']);
  expect(getDeckCount(getPreviewBoard())).toMatch(/^残り 1 枚/u);
  await finishOperations(user);
  await writeNotes(user, '振り子を手札に加えました。', 'カードの本文を確認しました。');
  await commitWithKeyboard(user);
  expect(getChainRows()).toEqual([]);
  expect(getZoneRows('手札')).toContain('振り子');
  expect(getDeckCount()).toMatch(/^残り 1 枚/u);
  expect(getMoveLabels()).toEqual(['手動処理', '手動処理']);
}

it('records a base card’s effect by manual processing, then continues with a defined effect (S13)',
  async () => {
    const user = userEvent.setup();
    const route = withEvidence(withEffects(scene([90006, 90001, 90002, 90003, 90004],
      [90008, 90001]), draw));
    render(<Harness session={route} />);
    expect(getDeckCount()).toMatch(/^残り 2 枚/u);
    await activateBaseCard(user);
    await resolveBaseCard(user);
    await tabUntil(user, '効果を発動する');
    await user.keyboard('{Enter}');
    await answerWithKeyboard(user, '下級');
    await answerWithKeyboard(user, '下級の①の効果');
    await commitWithKeyboard(user);
    await user.keyboard('{Enter}');
    await acceptWithKeyboard(user);
    await answerWithKeyboard(user, '不明のままにする');
    await commitWithKeyboard(user);
    expect(getMoveSummaries().at(-1)).toBe('下級の①の効果を解決しました。');
    expect(getMoveLabels()).toEqual(['手動処理', '手動処理']);
    await tabUntil(user, '着地点を記録する');
    await user.keyboard('{Enter}');
    const landing = within(getRoute().getByRole('heading', { name: '着地点' }).parentElement!);
    expect(landing.getByText('手動処理を含む')).toBeVisible();
    // エクストラデッキの 6 枚は裏側のまま。着地点には枚数だけを出し、「なし」とは出さない。
    expect(getZoneRows('エクストラデッキ', landing)).toEqual(['裏側 6 枚']);
  }, KEYBOARD_TEST_TIMEOUT);

it('records a specified and an unknown draw by manual processing (S14)', async () => {
  const user = userEvent.setup();
  render(<Harness session={scene(undefined, [90008, 90001, 90002])} />);
  await startManual(user, 'チェーンを作らない手順として記録する', '下級手札・1 枚目');
  await answerWithKeyboard(user, '自分がドローする');
  expect(getLegend()).toBe('引いたカードの記録方法を選んでください');
  await answerWithKeyboard(user, '引いたカードを指定する');
  expect(getLegend()).toBe('引いたカードを選んでください');
  await answerWithKeyboard(user, '振り子');
  await answerWithKeyboard(user, '自分がドローする');
  await answerWithKeyboard(user, '不明のままにする');
  expect(getOperations()).toEqual(['自分が 1 枚ドローする: 振り子', '自分が 1 枚ドローする: 不明なカード']);
  await finishOperations(user);
  await writeNotes(user, '2 枚ドローしました。', '本文のとおりです。');
  await commitWithKeyboard(user);
  expect(getMoveSummaries()).toEqual(['1 枚ドローしました。1 枚ドローしました。']);
  expect(getMoveLabels()).toEqual(['手動処理']);
  expect(getZoneRows('手札')).toEqual(expect.arrayContaining(['振り子', '不明なカード']));
  expect(getDeckCount()).toMatch(/^残り 1 枚/u);
});

it('chooses the opponent as the drawing player by keyboard and announces the recorded move', async () => {
  const user = userEvent.setup();
  render(<Harness session={scene()} />);
  await startManual(user, 'チェーンを作らない手順として記録する', '下級手札・1 枚目');
  const option = getRoute().getByRole('radio', { name: '相手がドローする' });
  expect(option).not.toBeChecked();
  await chooseRadio(user, '相手がドローする');
  expect(option).toBeChecked();
  expect(option).toHaveFocus();
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getOperations()).toHaveLength(1);
  await finishOperations(user);
  await writeNotes(user, '相手が 1 枚引きました。', '本文のとおりです。');
  await commitWithKeyboard(user);
  expect(getMoveSummaries()).toEqual(['相手が 1 枚ドローしました。']);
});

it('refuses a 「使わない」 card and a second Normal Summon, and removes the last operation',
  async () => {
    const user = userEvent.setup();
    render(<Harness session={scene(undefined, undefined, [2])} />);
    await startManual(user, 'チェーンを作らない手順として記録する', '下級手札・1 枚目');
    await answerWithKeyboard(user, 'カードを移動する');
    await answerWithKeyboard(user, '捨てる');
    await answerWithKeyboard(user, 'コスト');
    await answerAfterSearch(user, '魔法手札');
    expect(getProblem()).toBe('初手で「使わない」と指定した「魔法」は、コストに使えません。');
    expect(getLegend()).toBe('コストとして捨てるカードを選んでください');
    await tabUntil(user, '戻る');
    await user.keyboard('{Enter}');
    await tabUntil(user, '戻る');
    await user.keyboard('{Enter}');
    await tabUntil(user, '戻る');
    await user.keyboard('{Enter}');
    expect(getLegend()).toBe('追加する操作を選んでください');
    await summonByHand(user, '下級手札・1 枚目', 'モンスターゾーン 1');
    expect(getOperations()).toEqual(['通常召喚する: 下級（手札 → モンスターゾーン 1）']);
    await answerWithKeyboard(user, '召喚する');
    await answerWithKeyboard(user, '通常召喚');
    await answerAfterSearch(user, '下級手札');
    await acceptWithKeyboard(user);
    await answerWithKeyboard(user, 'モンスターゾーン 2');
    await answerWithKeyboard(user, '表側攻撃表示');
    expect(getProblem()).not.toBe('');
    expect(getLegend()).toBe('表示形式を選んでください');
    expect(getZoneRows('モンスターゾーン')).toEqual([]);
    await tabUntil(user, 'やめる', true);
    await user.keyboard('{Enter}');
    await startManual(user, 'チェーンを作らない手順として記録する', '下級手札・1 枚目');
    await summonByHand(user, '下級手札・1 枚目', 'モンスターゾーン 1');
    await tabUntil(user, '最後の操作を外す');
    await user.keyboard('{Enter}');
    expect(getOperations()).toEqual([]);
    expect(getMoveSummaries()).toEqual([]);
    expect(getZoneRows('モンスターゾーン')).toEqual([]);
  }, KEYBOARD_TEST_TIMEOUT);

async function summonByHand(user: UserEvent, card: string, slot: string) {
  await answerWithKeyboard(user, '召喚する');
  await answerWithKeyboard(user, '通常召喚');
  await answerAfterSearch(user, card);
  expect(getLegend()).toMatch(/^リリースするモンスターを 0〜\d+ 体選んでください$/u);
  await acceptWithKeyboard(user);
  await answerWithKeyboard(user, slot);
  expect(getLegend()).toBe('表示形式を選んでください');
  await answerWithKeyboard(user, '表側攻撃表示');
}

// メイン 40 枚のうち、下級 3 枚と魔法 1 枚だけを登録した部分登録のデッキ。初手は下級 1 枚と「その他」4 枚。
function partialScene() {
  const deck: DeckVersion = { registration: 'partial', mainTotal: 40, deckId: 'partial',
    revision: '1', context: { format: 'MD' }, entries: { side: [], extra: [],
      main: [{ konamiId: 90001, copies: 3, certainty: 'exact' },
        { konamiId: 90002, copies: 1, certainty: 'exact' }] } };
  const { opening } = valueOf(startOpening(deck, { method: 'specified', id: 'opening',
    hand: [{ card: { kind: 'card', konamiId: 90001 }, use: 'available' },
      ...Array.from({ length: 4 }, () => ({ card: { kind: 'unregistered' }, use: 'available' }) as const)] }));
  return valueOf(startRouteSession(deck, opening, catalog, db.getCard));
}

it('groups the manual operand candidates by zone and collapses the 「その他」 copies', async () => {
  const user = userEvent.setup();
  render(<Harness session={partialScene()} />);
  await startManual(user, 'チェーンを作らない手順として記録する', '下級手札');
  await answerWithKeyboard(user, 'カードを移動する');
  await answerWithKeyboard(user, '捨てる');
  await answerWithKeyboard(user, 'コスト');
  const groups = [...document.querySelectorAll('.MoveForm-group')].map(group => [
    group.querySelector('.MoveForm-groupHeading')!.textContent,
    [...group.querySelectorAll('label')].map(label => label.textContent)]);
  expect(groups).toEqual([
    ['手札', ['下級手札', 'その他（4 枚）手札']],
    ['デッキ', ['下級カード名で指定', '魔法カード名で指定', '下級デッキ・1 枚目', '下級デッキ・2 枚目',
      '魔法デッキ', 'その他（32 枚）デッキ']],
  ]);
  await answerAfterSearch(user, 'その他（4 枚）手札');
  expect(getOperations()).toEqual(['コスト 捨てる: その他（手札 → 墓地）']);
  await finishOperations(user);
  await writeNotes(user, '手札を 1 枚捨てました。', '本文のとおりです。');
  await commitWithKeyboard(user);
  expect(getZoneRows('墓地')).toEqual(['その他']);
  expect(getZoneRows('手札')).toEqual(['下級', 'その他', 'その他', 'その他']);
});

// 不明のドローの後は、区別できないデッキのカードを枚数付きの 1 行にまとめる（1 つだけ選ぶ問い）。
// 候補の多い問いには絞り込みの欄が付き、キーボードだけで「その他」を 2 枚選んで進められる。
it('groups the unknown deck cards after an unknown draw and filters a long list by keyboard',
  async () => {
    const user = userEvent.setup();
    render(<Harness session={partialScene()} />);
    await startManual(user, 'チェーンを作らない手順として記録する', '下級手札');
    await answerWithKeyboard(user, '自分がドローする');
    await answerWithKeyboard(user, '不明のままにする');
    await answerWithKeyboard(user, 'カードを移動する');
    await answerWithKeyboard(user, '墓地へ送る');
    await answerWithKeyboard(user, '効果');
    expect(getLegend()).toBe('墓地へ送るカードを選んでください');
    const unknownRows = getOptionTexts().filter(text => text.startsWith('不明なカード'));
    expect(unknownRows).toEqual(['不明なカード手札', '不明なカードデッキ', '不明なカード（32 枚）デッキ']);
    await answerAfterSearch(user, '不明なカード（32 枚）デッキ');
    await answerWithKeyboard(user, '墓地');
    expect(getOperations()).toEqual(['自分が 1 枚ドローする: 不明なカード',
      '墓地へ送る: 不明なカード（デッキ → 墓地）']);
    await answerWithKeyboard(user, '召喚する');
    await answerWithKeyboard(user, '通常召喚');
    await answerAfterSearch(user, '下級手札');
    expect(getLegend()).toMatch(/^リリースするモンスターを 0〜\d+ 体選んでください$/u);
    // 段の始めは絞り込みの欄にフォーカスがある。
    const filter = getRoute().getByRole('searchbox', { name: '候補を絞り込む（カード名・ゾーン）' });
    expect(filter).toHaveFocus();
    await user.keyboard('その他');
    expect(getRoute().getByText(/^\d+ 件中 4 件を表示しています$/u)).toBeVisible();
    expect(getOptionTexts()).toEqual(['その他手札・1 枚目', 'その他手札・2 枚目', 'その他手札・3 枚目',
      'その他手札・4 枚目']);
    await tabToCandidates(user);
    await user.keyboard(' ');
    await user.tab();
    await user.keyboard(' ');
    expect(getRoute().getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    await tabUntil(user, '次へ');
    await user.keyboard('{Enter}');
    expect(getProblem()).toBe('');
    expect(getLegend()).toBe('下級を置くゾーンを選んでください');
    // 戻ると、選んだ 2 枚が残り、絞り込みの欄は空に戻る。
    await tabUntil(user, '戻る');
    await user.keyboard('{Enter}');
    expect(getRoute().getAllByRole('checkbox', { checked: true }).map(box =>
      box.closest('label')!.textContent)).toEqual(['その他手札・1 枚目', 'その他手札・2 枚目']);
    expect(getRoute().getByRole('searchbox', { name: '候補を絞り込む（カード名・ゾーン）' }))
      .toHaveValue('');
  }, KEYBOARD_TEST_TIMEOUT);
