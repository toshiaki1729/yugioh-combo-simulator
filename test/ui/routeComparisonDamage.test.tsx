import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, expect, it } from 'vitest';
import { createCardDb } from '../../src/carddb';
import { branchKey, type BranchId } from '../../src/core';
import { openSavedBranch, readLibrary, recordKey, type LibraryRoute } from '../../src/library';
import {
  BASELINE_BRANCH_ID, addBookRevision, getBookRevision, recordBookLanding, startBookFork,
} from '../../src/moves';
import { DamagedRouteSection } from '../../src/ui/route/DamagedRouteSection';
import { valueOf } from '../core/helpers/branchRoute';
import { runTerminus } from '../fixtures/trials/terminus';
import { makeAnnotatedMedius } from '../library/medius';
import { roundTrip } from '../library/roundTrip';
import { scene } from '../moves/scene';
import { complete, fromSession, manual, pay } from '../moves/selectionScene';
import { tabUntil } from '../routeScreen';
import { getComparisonNotes, readComparisonBlock } from '../trialScreenScene';

const warning = '記録の一部を読み取れないため、読み取れた内容だけを表示しています。';
const parentName = '別のサーチ先: 混絶獄神ヴィードリウム';
const drollName = 'ドロール＆ロックバード（チェーンの処理後に）';
const parentButton = `分岐元の枝「${parentName}」と比べる（${drollName}）`;
const cardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [] });
let trial: ReturnType<typeof runTerminus>['second'];
beforeAll(() => { trial = runTerminus().second; }, 60_000);

async function compare(route: LibraryRoute, name: string, branchId = BASELINE_BRANCH_ID) {
  const user = userEvent.setup();
  render(<DamagedRouteSection route={route} branchId={branchId} onSelectBranch={() => {}}
    cardDb={cardDb} warned={[]} />);
  const goals = within(screen.getByRole('region', { name: '目標と比較' }));
  await tabUntil(user, name);
  expect(goals.getByRole('button', { name })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(goals.getByRole('heading', { level: 4, name: /の比較$/u })).toHaveFocus();
  expect(getComparisonNotes()).toContain(warning);
  return user;
}

function damageParent(part: 'head' | 'pin' | 'earlier' | 'common') {
  const { baseline, droll } = trial;
  const book = valueOf(addBookRevision(droll.book, baseline.ref.id));
  const { records, id } = roundTrip(book, droll.session.catalog);
  const pin = valueOf(getBookRevision(book, baseline.ref)).branch;
  const refs = {
    head: valueOf(getBookRevision(book, baseline.ref.id)).branch,
    pin, earlier: { id: pin.id, revision: pin.previousRevision! },
  };
  const key = part === 'common'
    ? recordKey('node', id, droll.session.nodes[0].executable.id)
    : recordKey('branch', id, branchKey(refs[part]));
  return readLibrary({ ...records, [key]: '{' }).routes[0];
}

it('opens a readable parent pin by keyboard without a head, and omits its unconfirmed note', async () => {
  const route = damageParent('head');
  expect(openSavedBranch(route, BASELINE_BRANCH_ID, cardDb.getCard).ok).toBe(true);
  expect(openSavedBranch(route, trial.baseline.ref.id, cardDb.getCard).ok).toBe(false);
  const user = await compare(route, parentButton);
  expect(getComparisonNotes()).toContain(`比較対象の枝: ${parentName}（版 2）`);
  expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({
    before: ['記録を読み取れません'], after: ['なし（メセナを温存）'],
  });
  expect(readComparisonBlock('違う領域').rows).toContainEqual({
    label: '制約', before: ['神芸学都アルトメギアの効果による召喚制限（自分が受ける）'],
    after: ['ドロール＆ロックバードの効果による手札に加えることの制限（相手が受ける）',
      'ドロール＆ロックバードの効果による手札に加えることの制限（自分が受ける）'],
  });
  await tabUntil(user, '比較を閉じる');
  expect(screen.getByRole('button', { name: '比較を閉じる' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: parentButton })).toHaveFocus();
});

it('shows the missing pin diagnostic beside the route warning without inventing empty values', async () => {
  await compare(damageParent('pin'), `分岐元の枝「名前を確認できません」と比べる（${drollName}）`);
  const diagnostic = '比較元の枝の版を読み取れないため、差分を表示できません。';
  expect(getComparisonNotes().filter(note => note === diagnostic)).toHaveLength(1);
  for (const heading of ['妨害の内訳', '後続', '相手に与えたドロー', '仮定']) {
    for (const row of readComparisonBlock(heading).rows) {
      expect(row.before).toEqual(['記録を読み取れません']);
    }
  }
  expect(readComparisonBlock('手札').note).toBe('記録を読み取れません');
  expect(readComparisonBlock('違う領域').note).toBe('記録を読み取れません');
});

it('shows the missing ordinal alongside the comparison when the pin itself is intact', async () => {
  await compare(damageParent('earlier'), parentButton);
  expect(getComparisonNotes()).toContain('以前の版を読み取れないため、比較元の版の番号を確認できません。');
  expect(getComparisonNotes()).toContain(`比較対象の枝: ${parentName}`);
  expect(readComparisonBlock('妨害の内訳').rows[0].before).toEqual(['墓地のメセナ②']);
});

it('compares without any replayable branch and keeps unavailable assumptions unknown', async () => {
  const route = damageParent('common');
  for (const id of Object.keys(route.book.heads) as BranchId[]) {
    expect(openSavedBranch(route, id, cardDb.getCard).ok).toBe(false);
  }
  await compare(route, parentButton);
  expect(readComparisonBlock('仮定').rows[0].before).toEqual(['記録を読み取れません']);
  expect(readComparisonBlock('手札').rows[0].before)
    .toEqual(['神芸学徒 グラフレア（手札）', '神芸学徒 リテラ（手札）']);
});

it('shows only established assumptions, manual labels and the mark with another sibling open', async () => {
  const { book, catalog, children } = makeAnnotatedMedius();
  const { records, id } = roundTrip(book, catalog);
  const row = valueOf(getBookRevision(book, children[2].id));
  const key = recordKey('node', id, row.branch.tip!);
  const node = JSON.parse(records[key]);
  node.value.executable = null;
  const [route] = readLibrary({ ...records, [key]: JSON.stringify(node) }).routes;
  expect(openSavedBranch(route, children[0].id, cardDb.getCard).ok).toBe(true);
  await compare(route, '無誘発ルートと比べる（枝（3 本目））', children[0].id);
  expect(getComparisonNotes()).toContain('比較対象の枝: 無誘発ルート（版 1）');
  expect(getComparisonNotes().some(note => note?.includes('手動処理を含む'))).toBe(true);
  expect(document.querySelector('.Comparison > .GoalNotes-marked')).toHaveTextContent('マスカン候補');
  expect(readComparisonBlock('仮定').rows[0].after)
    .toEqual(['相手は《幽鬼うさぎ》を持ち、場のメディウスが発動した①に直接チェーンします。']);
  const usages = readComparisonBlock('違う領域').rows.find(row => row.label === '使用回数')!;
  expect(usages.before).toContain('アルトメギアの獄神獣の②の効果: 1 回');
});

it('keeps counts without inferring an effect when a usage transition cannot be read', async () => {
  const { book, catalog, children } = makeAnnotatedMedius();
  const { records, id } = roundTrip(book, catalog);
  const first = valueOf(getBookRevision(book, BASELINE_BRANCH_ID)).actions[0][0];
  const [route] = readLibrary({ ...records, [recordKey('node', id, first)]: '{' }).routes;
  await compare(route, '無誘発ルートと比べる（枝（3 本目））', children[0].id);
  const usages = readComparisonBlock('違う領域').rows.find(row => row.label === '使用回数')!;
  expect(usages.before.length).toBeGreaterThan(0);
  expect(usages.before.every(line => line === '効果名を確認できません: 1 回')).toBe(true);
});

it('distinguishes a readable unlanded parent from an unavailable revision', async () => {
  const session = scene();
  const paid = complete(fromSession(session), manual(session, [pay]));
  const baseline = valueOf(recordBookLanding(paid));
  const point = { kind: 'window' as const, nodeId: paid.session.nodes[0].executable.id,
    windowId: paid.session.state.window!.id };
  const { catalog, getCard } = session;
  const parent = valueOf(startBookFork(baseline.book, baseline.ref.id, point, catalog, getCard));
  const child = valueOf(startBookFork(parent.book, parent.ref.id, point, catalog, getCard));
  const { records, id } = roundTrip(valueOf(recordBookLanding(child)).book, catalog);
  const [route] = readLibrary({ ...records, [recordKey('card', id, '90006')]: '{' }).routes;
  await compare(route, '分岐元の枝「枝（1 本目）」と比べる（枝（2 本目））');
  expect(getComparisonNotes()).toContain('比較元の枝に着地点が記録されていないため、差分を表示できません。');
  expect(getComparisonNotes()).not.toContain('比較元の枝の版を読み取れないため、差分を表示できません。');
});
