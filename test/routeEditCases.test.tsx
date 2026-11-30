import { render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { branchKey, startOpening, type BranchId, type DeckVersion } from '../src/core';
import {
  BASELINE_BRANCH_ID, commitBookDraft, createRouteBook, openBookBranch, recordBookLanding,
  startRouteSession, type RouteBook, type RouteSession,
} from '../src/moves';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { clause, definition, deck as fromDeck, withEffects } from './moves/draftScene';
import { catalog, db, scene } from './moves/scene';
import { activateAcademy, makeFieldSpellRoute, makeS20Book, renderEdit } from './routeEditScene';
import { listBranchAssumptions } from '../src/ui/route/branchRows';
import { activateResponse, playBook } from './moves/windowForkScene';
import {
  acceptWithKeyboard, answerWithKeyboard, button, chooseRadio, getChainRows, getLegend, getMoveSummaries,
  getPreviewSummaries, getProblem, getRoute, getRouteStatus, getZoneRows, tabToCandidates, tabUntil, writeNotes,
} from './routeScreen';

const KEYBOARD_TEST_TIMEOUT = 60_000;

// 展開の入力だけを描く。名前の検索には小さなカードデータを使う。
function Harness({ session }: { session: RouteSession }) {
  const [route, setRoute] = useState<RouteWorkspace>({ session, startProblem: '', form: idleForm,
    notice: '', landingProblem: '', focus: undefined, serial: 0, searchCards: db.search });
  function dispatch(action: Parameters<typeof reduceRoute>[1]) {
    setRoute(current => reduceRoute(current, action));
  }
  return <RouteSection route={route} dispatch={dispatch} />;
}

// 下級 3 枚と魔法 1 枚だけを登録した 40 枚のデッキ。残りの 36 枚は「その他」。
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

const search = definition([clause('add', { kind: 'move', selector: fromDeck, to: 'hand',
  reason: 'addToHand', cause: 'effect' }, { phase: 'resolution', choices: [
  { kind: 'cards', key: 'card', selector: fromDeck, minimum: 1, maximum: 1 }] })]);
const assumption = '仮定:「その他」の 1 枚が上級';
// 定義の節が参照する出典。着地点の記録（保存形式への書き出し）で参照先が要る。
const evidence = { id: 'evidence', kind: 'cardText', url: 'https://example.com/card/90001',
  context: { format: 'MD' }, premises: [], isUnconfirmed: false, derivedFrom: [],
  capturedOn: '2026-11-28' } as const;

function withEvidence(session: RouteSession): RouteSession {
  return { ...session, catalog: { ...session.catalog, evidence: [evidence] } };
}

function getLabels() {
  return [...document.querySelectorAll('.MoveList .MoveNodes-labels')].map(row => row.textContent);
}

it('continues an undetermined search by assuming one 「その他」 copy (S22)', async () => {
  const user = userEvent.setup();
  render(<Harness session={withEvidence(withEffects(partialScene(), search))} />);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, label => label.startsWith('下級'));
  await answerWithKeyboard(user, '下級の①の効果');
  await user.keyboard('{Enter}');
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  expect(getLegend()).toBe('デッキから手札に加えるカードを選んでください');
  await user.keyboard('上級');
  await tabToCandidates(user);
  await answerWithKeyboard(user, '上級');
  // 情報不足で止めた理由の隣に、「その他」の 1 枚を仮定して続ける方法を出し、そこへフォーカスを移す。
  expect(getProblem()).toMatch(/^情報不足: /u);
  const assume = button('「その他」の 1 枚がこのカードだったと仮定して続ける');
  expect(assume).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe('');
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
  expect(getZoneRows('手札')).toContain('上級');
  expect(getLabels()).toContain(assumption);
  await tabUntil(user, '着地点を記録する');
  await user.keyboard('{Enter}');
  const landing = within(getRoute().getByRole('heading', { name: '着地点' }).parentElement!);
  expect(getZoneRows('未解決の事項', landing)).toContain(assumption);
}, KEYBOARD_TEST_TIMEOUT);

// 無誘発ルートはサーチで「その他」の 1 枚を上級と仮定する。枝は発動の後で分かれ、その手を持たない。
function makeAssumedBook() {
  const session = withEvidence(withEffects(partialScene(), search));
  const book = valueOf(createRouteBook(session.deck, session.opening, session.catalog));
  const opened = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, session.catalog, db.getCard));
  const active = playBook(opened, { kind: 'activation',
    source: session.opening.hand[0].card.instanceId }, { effect: 'ability' });
  const resolved = commitBookDraft(active, { request: { kind: 'resolution' }, answers: [
    { kind: 'select', ids: ['apply'] }, { kind: 'name', konamiId: 90006 },
    { kind: 'select', ids: ['assumeDeckIdentity'] }] }, db.search);
  if (resolved.kind !== 'complete') throw Error('Expected the assumed search');
  const baseline = resolved.editor;
  const head = baseline.book.revisions[branchKey(baseline.ref)];
  const first = head.actions[0];
  const sibling = { ...head, parent: baseline.ref, actions: [first], landing: undefined,
    branch: { ...head.branch, id: 'branch:sibling' as BranchId, tip: first.at(-1)! } };
  const withSibling: RouteBook = { ...baseline.book,
    heads: { ...baseline.book.heads, 'branch:sibling': sibling.branch.revision },
    revisions: { ...baseline.book.revisions, [branchKey(sibling.branch)]: sibling } };
  return { editor: { ...baseline, book: withSibling }, catalog: session.catalog };
}

it('shows the assumption on the branch that made it and not on its sibling (S22)', () => {
  const { editor, catalog: assumedCatalog } = makeAssumedBook();
  renderEdit(editor, assumedCatalog, db);
  const rows = [...document.querySelectorAll('.BranchTree-row')].map(row =>
    [row.querySelector('.BranchTree-name')!.textContent,
      [...row.querySelectorAll('.BranchTree-assumption')].map(span => span.textContent)]);
  expect(rows).toEqual([['無誘発ルート', [assumption]], ['枝', []]]);
});

function readTreeRows() {
  return [...document.querySelectorAll('.BranchTree-row')].map(row =>
    [row.querySelector('.BranchTree-name')!.textContent,
      [...row.querySelectorAll('.BranchTree-assumption')].map(span => span.textContent)]);
}

it('renders the tree when one branch has a record that does not decode', () => {
  const { editor, catalog: assumedCatalog } = makeAssumedBook();
  const { book } = editor;
  const sibling = book.revisions[branchKey({ id: 'branch:sibling' as BranchId,
    revision: book.heads['branch:sibling' as BranchId] })];
  const [firstId] = sibling.actions[0];
  const damaged = { ...book.nodes[firstId], executable: { ...book.nodes[firstId].executable,
    id: 'node:damaged', premises: [null] } } as unknown as typeof book.nodes[typeof firstId];
  const other = { ...sibling, actions: [['node:damaged']], branch: { ...sibling.branch,
    id: 'branch:damaged', tip: 'node:damaged' } } as unknown as typeof sibling;
  const withDamaged = { ...book, nodes: { ...book.nodes, ['node:damaged' as never]: damaged },
    heads: { ...book.heads, ['branch:damaged' as never]: other.branch.revision },
    revisions: { ...book.revisions, [branchKey(other.branch)]: other } };
  renderEdit({ ...editor, book: withDamaged }, assumedCatalog, db);
  // 読めない記録の手は仮定を出さず、ほかの枝はそのまま並べる。
  expect(readTreeRows()).toEqual([['無誘発ルート', [assumption]], ['枝（1 本目）', []],
    ['枝（2 本目）', []]]);
});

it('does not show the assumption of a move that no longer holds after a correction', () => {
  const { editor } = makeAssumedBook();
  const { book } = editor;
  const revision = book.revisions[branchKey(editor.ref)];
  const assumed = revision.actions[1][0];
  expect(listBranchAssumptions(book, revision)).toEqual([assumption]);
  const held = { ...book, nodes: { ...book.nodes, [assumed]: { ...book.nodes[assumed],
    historical: { ...book.nodes[assumed].historical, operationsApplied: false } } } };
  expect(listBranchAssumptions(held, revision)).toEqual([]);
});

// 手札の下級を処理するカードにして、チェーンを作らない手順の操作を 1 つ選ぶ。
async function startManualOperation(user: UserEvent, operation: string) {
  await tabUntil(user, '手動処理で記録する');
  await user.keyboard('{Enter}');
  await chooseRadio(user, 'チェーンを作らない手順として記録する');
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '下級手札・1 枚目');
  await answerWithKeyboard(user, operation);
}

it('records an opponent draw as an unknown card and shows the count on the landing (S21)',
  async () => {
    const user = userEvent.setup();
    render(<Harness session={scene()} />);
    await startManualOperation(user, '相手がドローする');
    const operations = getRoute().getByRole('heading', { name: '追加した操作' }).parentElement!;
    // 引いたカードは選ばず、枚数だけを記録する。相手のカードは「不明なカード」と呼ぶ。
    expect([...operations.querySelectorAll('li')].map(row => row.textContent))
      .toEqual(['相手が 1 枚ドローする: 不明なカード']);
    await tabUntil(user, '操作の入力を終える');
    await user.keyboard('{Enter}');
    await writeNotes(user, '相手が 1 枚引きました。', '本文のとおりです。');
    await user.keyboard('{Enter}');
    expect(getMoveSummaries()).toEqual(['相手が 1 枚ドローしました。']);
    expect(getZoneRows('相手の手札')).toEqual(['不明なカード']);
    // 手動処理で動かすカードの候補でも、相手が引いたカードは「その他」ではなく「不明なカード」。
    await startManualOperation(user, 'カードを移動する');
    await answerWithKeyboard(user, '捨てる');
    await answerWithKeyboard(user, 'コスト');
    const options = [...document.querySelectorAll('.MoveForm-step .MoveForm-option')]
      .map(row => row.textContent);
    expect(options).toContain('不明なカード相手の手札');
    expect(options.filter(text => text?.includes('相手の手札'))).toEqual(['不明なカード相手の手札']);
    await tabUntil(user, 'やめる');
    await user.keyboard('{Enter}');
    await tabUntil(user, '着地点を記録する');
    await user.keyboard('{Enter}');
    const landing = within(getRoute().getByRole('heading', { name: '着地点' }).parentElement!);
    expect(getZoneRows('相手の手札', landing)).toEqual(['不明なカード']);
    expect(getZoneRows('相手に与えたドロー', landing)).toEqual(['1 枚']);
  }, KEYBOARD_TEST_TIMEOUT);

it('cancels a correction and returns focus to the button that started it', async () => {
  const user = userEvent.setup();
  const latest = renderEdit(makeS20Book());
  const book = latest.current.book!.editor.book;
  const name = 'この前に操作を入れる（2 手目: 十二獣モルモラットの①の効果を発動しました）';
  await tabUntil(user, name);
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('group', { name: /^操作を入れる位置: 2 手目/u })).toBeVisible();
  // 入れる位置の盤面（モルモラットの召喚後）で、操作を選ぶボタンが並ぶ。
  expect(getZoneRows('モンスターゾーン')).toEqual(['十二獣モルモラットゾーン 1・表側攻撃表示']);
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(button(name)).toHaveFocus();
  expect(getRoute().queryByText('この前に操作を入れています')).toBeNull();
  expect(latest.current.book!.editor.book).toBe(book);
  expect(screen.getAllByRole('heading', { name: '盤面' })).toHaveLength(1);
}, KEYBOARD_TEST_TIMEOUT);

const replacement = 'フィールドゾーンの神芸学都アルトメギアをルールで墓地へ送りました。神芸学都アルトメギアを発動しました。';

function getAddedRows() {
  return [...document.querySelectorAll('.MoveList .MoveNodes-added li')].map(row => row.textContent);
}

it('activates a second Field Spell and shows the old one sent to the graveyard by rule (S23)',
  async () => {
    const user = userEvent.setup();
    const { editor, catalog: fieldCatalog } = makeFieldSpellRoute();
    const first = playBook(activateAcademy(editor, 1).active, { kind: 'resolution' });
    renderEdit(first, fieldCatalog, db);
    expect(getZoneRows('フィールドゾーン')).toEqual(['神芸学都アルトメギア表側']);
    await tabUntil(user, '効果を発動する');
    await user.keyboard('{Enter}');
    await answerWithKeyboard(user, label => label.startsWith('神芸学都アルトメギア手札'));
    await answerWithKeyboard(user, '神芸学都アルトメギアを発動する');
    // 記録する前の内容にも、古いフィールド魔法がルールで墓地へ行くことと、新しいカードの発動を出す。
    expect(getPreviewSummaries()).toEqual([replacement]);
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
    expect(getMoveSummaries().at(-1)).toBe(replacement);
    expect(getZoneRows('フィールドゾーン')).toEqual(['神芸学都アルトメギア表側']);
    expect(getZoneRows('墓地')).toEqual(['神芸学都アルトメギア']);
  }, KEYBOARD_TEST_TIMEOUT);

// 無誘発ルートは学都を 2 枚続けて発動する。枝では、相手が 2 枚目の発動を下級で無効にする。
function makeNegatedSibling() {
  const { editor, catalog: fieldCatalog } = makeFieldSpellRoute();
  const first = playBook(activateAcademy(editor, 1).active, { kind: 'resolution' });
  const second = activateAcademy(first, 2);
  const baseline = valueOf(recordBookLanding(playBook(second.active, { kind: 'resolution' })));
  return { sibling: activateResponse(baseline, second.opener, 90001), fieldCatalog };
}

it('resolves an opponent’s negation of the second Field Spell and keeps both branches apart (S23, T72)',
  async () => {
    const user = userEvent.setup();
    const { sibling, fieldCatalog } = makeNegatedSibling();
    renderEdit(sibling, fieldCatalog, db);
    expect(getChainRows()).toEqual(['チェーン 1: 神芸学都アルトメギアの発動', 'チェーン 2: 下級の①の効果']);
    await tabUntil(user, 'チェーンを解決する');
    await user.keyboard('{Enter}');
    await acceptWithKeyboard(user);
    await user.keyboard('{Enter}');
    // 無効にされた 2 枚目は、チェーンの処理が終わるまでフィールドゾーンに残る。
    expect(getZoneRows('フィールドゾーン')).toEqual(['神芸学都アルトメギア表側']);
    await user.keyboard('{Enter}');
    expect(getChainRows()).toEqual([]);
    expect(getAddedRows().at(-1)).toBe('チェーンの処理が終わりました。'
      + '発動が無効になった神芸学都アルトメギアをルールで墓地へ送りました。');
    expect(getMoveSummaries()).toContain(replacement);
    expect(getZoneRows('フィールドゾーン')).toEqual([]);
    expect(getZoneRows('墓地')).toEqual(['神芸学都アルトメギア', '神芸学都アルトメギア']);
    const siblingMoves = getMoveSummaries();

    await tabUntil(user, '開く（無誘発ルート）');
    await user.keyboard('{Enter}');
    expect(getMoveSummaries()).toContain(replacement);
    expect(getZoneRows('フィールドゾーン')).toEqual(['神芸学都アルトメギア表側']);
    expect(getZoneRows('墓地')).toEqual(['神芸学都アルトメギア']);
    await tabUntil(user, '開く（下級（神芸学都アルトメギアの発動に））');
    await user.keyboard('{Enter}');
    expect(getMoveSummaries()).toEqual(siblingMoves);
    expect(getZoneRows('墓地')).toEqual(['神芸学都アルトメギア', '神芸学都アルトメギア']);
  }, KEYBOARD_TEST_TIMEOUT);

