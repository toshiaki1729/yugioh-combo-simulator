import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import {
  BASELINE_BRANCH_ID, annotateBookBranch, openBookBranch, readGoalRevision, saveRouteGoals,
  undoBookAction, type BookEditor,
} from '../src/moves';
import { carryRouteGoals } from '../src/ui/goals/goalActions';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import { idleForm } from '../src/ui/route/moveFormState';
import {
  hasEarlierRevisionMoves, hasRouteMoves, type RouteWorkspace,
} from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { activateResponse, checkLanding, playBook } from './moves/windowForkScene';
import { warned } from './routeBranchScene';
import { goalCardDb, openLandedZoodiac, renderGoalScreen } from './routeGoalScene';
import { getMoveSummaries, getRoute, getRouteStatus, tabToField, tabUntil } from './routeScreen';

// 止めた枝で手順を変える操作を出さないこと、記録していない妨害の内訳を失わないこと、メモだけの版で
// 初手の「使わない」を止めないこと（利用者が決めた、round 1 の使い勝手の点）。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const ashBranch = '灰流うらら（十二獣モルモラットの①の効果に）';
const stoppedNote = 'この枝は止めているため、手順を変えたり、ここから分岐したりできません。'
  + '続けるときは、「この枝のメモ」の「停止を解除する」を押してください。';

function countButtons(pattern: RegExp) {
  return getRoute().queryAllByRole('button', { name: pattern }).length;
}

const changing = [/^最後の操作を取り消す$/u, /^この操作を直す（/u, /^この前に操作を入れる（/u,
  /^相手の手札誘発を受ける枝を作る（/u, /^解決時に別の選択をする枝を作る（/u];

it('hides the controls that change or fork a stopped branch and offers them again after resume',
  async () => {
    const user = userEvent.setup();
    renderGoalScreen();
    for (const pattern of changing) expect(countButtons(pattern)).toBeGreaterThan(0);
    await tabUntil(user, 'この枝をここで止める');
    await user.keyboard('{Enter}');
    expect(document.activeElement).toHaveAccessibleName('止める理由（任意）');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('この枝を止めました');
    for (const pattern of changing) expect(countButtons(pattern)).toBe(0);
    expect(getRoute().getByText(stoppedNote)).toBeVisible();
    // 手順は読めるまま残る。
    expect(getMoveSummaries()).toHaveLength(9);
    await tabUntil(user, '停止を解除する');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('停止を解除しました');
    for (const pattern of changing) expect(countButtons(pattern)).toBeGreaterThan(0);
    expect(getRoute().queryByText(stoppedNote)).toBeNull();
  }, KEYBOARD_TEST_TIMEOUT);

// 無誘発ルートと、うららで応えて着地した枝。無誘発ルートを開く。
function openTwoBranches() {
  const reply = activateResponse(openLandedZoodiac(), 'node:send', 12950);
  const landed = checkLanding(playBook(playBook(reply, { kind: 'resolution' }),
    { kind: 'resolution' }));
  return valueOf(openBookBranch(landed.book, BASELINE_BRANCH_ID, catalog, goalCardDb.getCard));
}

it('keeps an unsaved breakdown when another branch is opened and the branch is reopened',
  async () => {
    const user = userEvent.setup();
    const route = renderGoalScreen(openTwoBranches());
    await tabToField(user, '妨害の内訳');
    await user.keyboard('書きかけの内訳');
    const unsaved = 'この内訳はまだ記録していません';
    expect(screen.getByRole('textbox', { name: '妨害の内訳' }))
      .toHaveAccessibleDescription(expect.stringContaining(unsaved));
    await tabUntil(user, `開く（${ashBranch}）`, true);
    await user.keyboard('{Enter}');
    // 開いた枝の欄は、その枝の内訳（空）で、無誘発ルートの書きかけは出さない。
    expect(screen.getByRole('textbox', { name: '妨害の内訳' })).toHaveValue('');
    await tabUntil(user, '開く（無誘発ルート）', true);
    await user.keyboard('{Enter}');
    const field = screen.getByRole('textbox', { name: '妨害の内訳' });
    expect(field).toHaveValue('書きかけの内訳');
    expect(field).toHaveAccessibleDescription(expect.stringContaining(unsaved));
    await tabUntil(user, '妨害の内訳を記録する');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('妨害の内訳を記録しました');
    expect(screen.getByRole('textbox', { name: '妨害の内訳' }))
      .not.toHaveAccessibleDescription(expect.stringContaining(unsaved));
    expect(route.current.noteDrafts?.[BASELINE_BRANCH_ID]).toBeUndefined();
  }, KEYBOARD_TEST_TIMEOUT);

function workspaceOf(editor: BookEditor): RouteWorkspace {
  const book = createBookWorkspace(editor, { cardDb: goalCardDb, authored: catalog, warned });
  return { session: book.editor.session, startProblem: '', form: idleForm, notice: '',
    landingProblem: '', focus: undefined, serial: 0, book };
}

function undoAll(editor: BookEditor) {
  let current = editor;
  while (current.session.actions.length) current = valueOf(undoBookAction(current));
  return current;
}

it('does not lock 使わない for revisions that only added a breakdown, a mark or a stop', () => {
  const landed = openLandedZoodiac();
  const noted = valueOf(annotateBookBranch(landed.book, BASELINE_BRANCH_ID,
    { kind: 'breakdown', text: '内訳' }));
  const stopped = valueOf(annotateBookBranch(noted, BASELINE_BRANCH_ID, { kind: 'stop' }));
  const resumed = valueOf(annotateBookBranch(stopped, BASELINE_BRANCH_ID, { kind: 'resume' }));
  const opened = valueOf(openBookBranch(resumed, BASELINE_BRANCH_ID, catalog,
    goalCardDb.getCard));
  expect(hasRouteMoves(workspaceOf(opened))).toBe(true);
  expect(hasEarlierRevisionMoves(workspaceOf(opened))).toBe(false);
  const empty = workspaceOf(undoAll(opened));
  expect(Object.keys(empty.book!.editor.book.revisions).length).toBeGreaterThan(1);
  expect(hasRouteMoves(empty)).toBe(false);
  expect(hasEarlierRevisionMoves(empty)).toBe(false);
});

it('keeps the route goals when 使わない is toggled and the empty route starts again', () => {
  const tiers = [{ name: '理想', conditions: [{ alternatives: [{ konamiId: 12786,
    cardName: '十二獣ブルホーン', zone: 'field' as const, count: 1 }] }] }];
  const landed = openLandedZoodiac();
  const withGoals = valueOf(openBookBranch(valueOf(saveRouteGoals(landed.book, tiers)),
    BASELINE_BRANCH_ID, catalog, goalCardDb.getCard));
  const restarted = workspaceOf(undoAll(landed));
  const carried = carryRouteGoals(workspaceOf(withGoals), restarted)!;
  expect(readGoalRevision(carried.book!.editor.book.goals)?.tiers).toEqual(tiers);
  expect(carried.session!.counter).toBe(BigInt(carried.book!.editor.book.counter));
  expect(carried.book!.goalNotice).toBeUndefined();
  expect(carryRouteGoals(restarted, workspaceOf(landed))?.book?.editor.book.goals)
    .toEqual(landed.book.goals);
});
