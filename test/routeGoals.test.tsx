import { cleanup, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import {
  BASELINE_BRANCH_ID, openBookBranch, readGoalRevision, undoBookAction, type BookEditor,
} from '../src/moves';
import { valueOf } from './core/helpers/branchRoute';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { activateResponse, checkLanding, playBook } from './moves/windowForkScene';
import { getTreeRows } from './routeBranchScene';
import { makeSetBranch, smallSources } from './routeEditScene';
import {
  getComparisonHeadings, getGoalSection, getTreeGoals, goalCardDb, openLandedZoodiac,
  renderGoalScreen,
} from './routeGoalScene';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getChainRows, getRoute, getRouteStatus,
  tabToField, tabUntil,
} from './routeScreen';

// S21 を、絢嵐十二獣の無誘発ルートと、うららの枝からキーボードだけで通す。
const KEYBOARD_TEST_TIMEOUT = 120_000;

// 「条件を追加する」「候補を追加する」の欄で、領域を矢印キーで選び、カード名で探して追加する。
async function addCard(user: UserEvent, opener: string, query: string, card: string,
  zoneSteps = 0) {
  await tabUntil(user, opener);
  await user.keyboard('{Enter}');
  expect(document.activeElement).toHaveAccessibleName('場');
  for (let step = 0; step < zoneSteps; step++) await user.keyboard('{ArrowDown}');
  await tabToField(user, 'カード名で検索');
  await user.keyboard(query);
  await tabUntil(user, `追加する（${card}）`);
  await user.keyboard('{Enter}');
  expect(document.activeElement).toHaveAccessibleName(opener);
}

// 理想 = ブルホーンが場に、スエンが手札に。妥協 = ワイルドボウかブルホーンが場に。
async function defineS21Goals(user: UserEvent) {
  await tabUntil(user, '段階を追加する');
  await user.keyboard('{Enter}');
  expect(document.activeElement).toHaveAccessibleName('段階の名前');
  expect(document.activeElement).toHaveValue('理想');
  await addCard(user, '条件を追加する（理想）', 'ブルホーン', '十二獣ブルホーン');
  await addCard(user, '条件を追加する（理想）', 'スエン', '絢嵐たるスエン', 4);
  await tabUntil(user, '段階を追加する');
  await user.keyboard('{Enter}');
  expect(document.activeElement).toHaveValue('妥協');
  await addCard(user, '条件を追加する（妥協）', 'ワイルドボウ', '十二獣ワイルドボウ');
  await addCard(user, '候補を追加する（妥協の条件 1）', 'ブルホーン', '十二獣ブルホーン');
}

it('defines tiered goals by keyboard and shows the tier each landing reaches (S21)', async () => {
  const user = userEvent.setup();
  const route = renderGoalScreen();
  expect(getGoalSection().getByText('まだ目標はありません')).toBeVisible();
  await defineS21Goals(user);
  const goals = readGoalRevision(route.current.book!.editor.book.goals)!;
  expect(goals.tiers.map(tier => [tier.name, tier.conditions.map(condition =>
    condition.alternatives.map(row => `${row.cardName}/${row.zone}/${row.count}`))])).toEqual([
    ['理想', [['十二獣ブルホーン/field/1'], ['絢嵐たるスエン/hand/1']]],
    ['妥協', [['十二獣ワイルドボウ/field/1', '十二獣ブルホーン/field/1']]],
  ]);
  const editor = getGoalSection();
  expect(editor.getByText('条件 1（どれか 1 つ）')).toBeVisible();
  expect(editor.getByText('十二獣ワイルドボウ（場）')).toBeVisible();
  expect(editor.getByText('絢嵐たるスエン（手札）')).toBeVisible();
  expect(getTreeGoals()).toEqual(['無誘発ルート 理想に届きました']);
  const landing = within(screen.getByRole('heading', { name: '着地点' }).parentElement!);
  expect(landing.getByText('理想に届きました')).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);

const ratPoint = '相手の手札誘発を受ける枝を作る（十二獣モルモラットの①の効果の発動に）';
const ashBranch = '灰流うらら（十二獣モルモラットの①の効果に）';

// 応答できる時点の「相手の手札誘発を受ける枝を作る」から、警戒している誘発のうららを発動し、チェーンを解決する。
async function forkWithAsh(user: UserEvent) {
  await tabUntil(user, ratPoint);
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '灰流うらら');
  await answerWithKeyboard(user, '灰流うららの①の効果');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝を作りました');
  expect(button('チェーンを解決する')).toHaveFocus();
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  await user.keyboard('{Enter}');
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual([]);
}

// モルモラット A を素材にワイルドボウをエクシーズ召喚して、着地点を記録する。
async function landWithWildbow(user: UserEvent) {
  await tabUntil(user, 'エクストラデッキから召喚する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, 'エクシーズ召喚');
  await answerWithKeyboard(user, '十二獣ワイルドボウ');
  await user.keyboard(' ');
  await acceptWithKeyboard(user);
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  await answerWithKeyboard(user, '表側攻撃表示');
  await user.keyboard('{Enter}');
  await tabUntil(user, '着地点を記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('着地点を記録しました');
}

// 開いている枝の「妨害の内訳」に書いて記録する。改行は Shift+Enter ではなく textarea の Enter。
async function writeBreakdown(user: UserEvent, text: string) {
  await tabUntil(user, '妨害の内訳を記録する', true);
  await tabToField(user, '妨害の内訳', true);
  await user.clear(document.activeElement!);
  await user.keyboard(text);
  await tabUntil(user, '妨害の内訳を記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('妨害の内訳を記録しました');
  expect(button('妨害の内訳を記録する')).toHaveFocus();
}

// 比較の見出しの欄。前の版の着地点にも同じ名前の見出しがあるため、比較の直下の欄から探す。
function getBlock(comparison: HTMLElement, heading: string) {
  return [...comparison.querySelectorAll<HTMLElement>(':scope > .Comparison-block')]
    .find(block => block.querySelector('h5')?.textContent === heading)!;
}

const baselineText = 'ブルホーンの効果で 1 回（除去か無効のどちらか1回）';
const ashText = '  ワイルドボウだけ\n  妨害なし  ';

it('writes breakdowns, marks a reply, stops another and compares with the baseline by keyboard (S21)',
  async () => {
    const user = userEvent.setup();
    const route = renderGoalScreen();
    await defineS21Goals(user);
    await writeBreakdown(user, baselineText);
    await forkWithAsh(user);
    await landWithWildbow(user);
    expect(getTreeGoals()).toEqual(['無誘発ルート 理想に届きました', `${ashBranch} 妥協に届きました`]);
    await writeBreakdown(user, ashText.replace('\n', '{Enter}'));
    await tabUntil(user, 'マスカン候補にする');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('マスカン候補にしました');
    expect(button('マスカン候補を外す')).toHaveFocus();
    expect(getTreeGoals()).toEqual(['無誘発ルート 理想に届きました',
      `${ashBranch} 妥協に届きました マスカン候補`]);

    // 無誘発ルートの応答できる時点に、印を付けた枝を名前で出す。同じ時点から 2 本目の応手を作って止める。
    await tabUntil(user, '開く（無誘発ルート）', true);
    await user.keyboard('{Enter}');
    expect(getRoute().getByText(`マスカン候補: ${ashBranch}`)).toBeVisible();
    await forkWithAsh(user);
    await tabUntil(user, 'この枝をここで止める');
    await user.keyboard('{Enter}');
    expect(document.activeElement).toHaveAccessibleName('止める理由（任意）');
    await user.keyboard('うららの後の応手は未確認');
    await tabUntil(user, '止める');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('この枝を止めました');
    expect(button('停止を解除する')).toHaveFocus();
    expect(getRoute().getByText('この手順は停止。他の応手は未確認')).toBeVisible();
    expect(getTreeRows()).toEqual(['無誘発ルート 着地点', `-${ashBranch}（1 本目） 着地点`,
      `-${ashBranch}（2 本目） 停止 開いています`]);

    await tabUntil(user, `無誘発ルートと比べる（${ashBranch}（1 本目））`);
    await user.keyboard('{Enter}');
    const heading = screen.getByRole('heading', { name: `${ashBranch}（1 本目）と無誘発ルートの比較` });
    expect(heading).toHaveFocus();
    expect(getComparisonHeadings()).toEqual(['目標', '妨害の内訳', '手札', '後続', '違う領域',
      '相手に与えたドロー', '仮定', '同じ時点の同じ誘発への応手']);
    const comparison = heading.parentElement!;
    const texts = [...comparison.querySelectorAll('.GoalNotes-text')].map(row => row.textContent);
    expect(texts).toEqual([baselineText, ashText]);
    expect(comparison.querySelector(':scope > .GoalNotes-marked')).toHaveTextContent('マスカン候補');
    const replyBlock = within(comparison).getByRole('heading', { name: '同じ時点の同じ誘発への応手' })
      .parentElement!;
    const replies = [...replyBlock.querySelectorAll('li')].map(row => row.textContent);
    expect(replies).toEqual([`${ashBranch}（1 本目）: 着地点・妥協に届きました マスカン候補`,
      `${ashBranch}（2 本目）: 停止・この手順は停止。他の応手は未確認`]);
    await tabUntil(user, '比較を閉じる');
    await user.keyboard('{Enter}');
    expect(button(`無誘発ルートと比べる（${ashBranch}（1 本目））`)).toHaveFocus();
    const book = route.current.book!.editor.book;
    expect(Object.keys(book.heads)).toHaveLength(3);
  }, KEYBOARD_TEST_TIMEOUT);

it('reorders and removes tiers by keyboard, flags an empty tier and shows unmet conditions on request',
  async () => {
    const user = userEvent.setup();
    renderGoalScreen();
    await defineS21Goals(user);
    await tabUntil(user, '上へ（妥協）', true);
    await user.keyboard('{Enter}');
    // 一番上に着いたので、同じ段階の「下へ」にフォーカスを移す。
    expect(button('下へ（妥協）')).toHaveFocus();
    const names = () => [...document.querySelectorAll('.GoalEditor-tier')]
      .map(row => row.getAttribute('aria-label'));
    expect(names()).toEqual(['段階「妥協」', '段階「理想」']);
    expect(getTreeGoals()).toEqual(['無誘発ルート 妥協に届きました']);
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['段階「理想」', '段階「妥協」']);
    expect(button('上へ（妥協）')).toHaveFocus();

    await tabUntil(user, '段階を追加する');
    await user.keyboard('{Enter}');
    expect(document.activeElement).toHaveValue('段階 3');
    await user.clear(document.activeElement!);
    await user.keyboard('全部{Enter}');
    expect(names()).toEqual(['段階「理想」', '段階「妥協」', '段階「全部」']);
    expect(document.activeElement).toHaveValue('全部');
    expect(getGoalSection().getByText('この段階に条件を追加してください。')).toBeVisible();
    await tabUntil(user, '上へ（全部）');
    await user.keyboard('{Enter}');
    await tabUntil(user, '上へ（全部）');
    await user.keyboard('{Enter}');
    // 条件の無い段階は届いたことにならない。上の段階に届かなければ、足りない条件を開いて読める。
    const landing = within(screen.getByRole('heading', { name: '着地点' }).parentElement!);
    expect(landing.getByText('理想に届きました')).toBeVisible();
    // 折りたたみの見出しには Tab で届く。開閉はブラウザの details が行う（happy-dom は開かない）。
    await tabUntil(user, '足りない条件');
    const unmet = landing.getByText('足りない条件').closest('details')!;
    expect(unmet).not.toHaveAttribute('open');
    expect([...unmet.querySelectorAll('li')].map(row => row.firstChild?.textContent))
      .toEqual(['全部:', 'この段階に条件を追加してください。']);
    await tabUntil(user, 'この段階を外す（全部）');
    await user.keyboard('{Enter}');
    expect(names()).toEqual(['段階「理想」', '段階「妥協」']);
    expect(button('段階を追加する')).toHaveFocus();
  }, KEYBOARD_TEST_TIMEOUT);

it('compares a branch blocked by a correction without showing its old landing as current', async () => {
  const user = userEvent.setup();
  renderGoalScreen(makeSetBranch(), smallSources.authored, smallSources.cardDb, []);
  await tabUntil(user, 'この操作を直す（2 手目: 魔法をセットしました）');
  await user.keyboard('{Enter}');
  await tabUntil(user, '魔法・罠をセットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '罠');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('1 本の枝を直しました。');
  // 止まった枝は、着地点を書く欄の代わりに、止める操作だけを出す。
  expect(screen.queryByRole('textbox', { name: '妨害の内訳' })).toBeNull();
  // 目標は前の版の着地点より後に決める。前の版の着地点には、記録した目標の結果が無い。
  await tabUntil(user, '段階を追加する');
  await user.keyboard('{Enter}');
  await addCard(user, '条件を追加する（理想）', '下級', '下級');
  await tabUntil(user, '無誘発ルートと比べる（枝）');
  await user.keyboard('{Enter}');
  const comparison = screen.getByRole('heading', { name: '枝と無誘発ルートの比較' }).parentElement!;
  expect(within(comparison).getByText('この枝の今の版は確かめ直しが必要なため、着地点がありません。'))
    .toBeVisible();
  expect([...getBlock(comparison, '手札').querySelectorAll('.Comparison-unknown')].map(row => row.textContent))
    .toEqual(['分かりません（確かめ直しが必要）']);
  // 前の版の着地点は、今の着地点とは分けて、開いたときだけ見せる。
  const previous = within(comparison).getByText('前の版の着地点（今の着地点ではありません）')
    .closest('details')!;
  expect(previous).not.toHaveAttribute('open');
  expect(within(previous).getByRole('heading', { name: '着地点' })).toBeInTheDocument();
  expect(within(previous).getByText('前の版の着地点の目標（今の目標で判定）: 理想に届きました'))
    .toBeInTheDocument();
  // 止まった枝の仮定は、止まった手より前しか読めないため「なし」とは書かない。
  expect([...getBlock(comparison, '仮定').querySelectorAll('.Comparison-side')]
    .map(side => side.lastElementChild!.textContent)).toEqual(['なし', '分かりません（確かめ直しが必要）']);
}, KEYBOARD_TEST_TIMEOUT);

it('says that the no-hand-trap route changed after the branch landed', async () => {
  const user = userEvent.setup();
  const baseline = openLandedZoodiac();
  const reply = activateResponse(baseline, 'node:send', 12950);
  const landed = checkLanding(playBook(playBook(reply, { kind: 'resolution' }),
    { kind: 'resolution' }));
  const reopened = valueOf(openBookBranch(landed.book, BASELINE_BRANCH_ID, catalog,
    goalCardDb.getCard));
  renderGoalScreen(valueOf(undoBookAction(reopened)));
  await tabUntil(user, `無誘発ルートと比べる（${ashBranch}）`);
  await user.keyboard('{Enter}');
  const comparison = screen.getByRole('heading', { name: `${ashBranch}と無誘発ルートの比較` })
    .parentElement!;
  expect(within(comparison).getByText('この枝の着地点を記録した後に、無誘発ルートが変わりました。'
    + '比べているのは、着地点を記録したときの無誘発ルートです。')).toBeVisible();
  // 比べる相手は着地したときの無誘発ルートなので、取り消したサーチの後の手札も比べられる。
  expect(getBlock(comparison, '手札')).toHaveTextContent('絢嵐たるスエン（手札）');
  expect([...getBlock(comparison, '相手に与えたドロー').querySelectorAll('li')].map(row => row.textContent)).toEqual(['0 枚', '0 枚']);
}, KEYBOARD_TEST_TIMEOUT);

// 比較の「使用回数」の行。両側の文を、無誘発ルート・枝の順に読む。
function getUsageRows(comparison: HTMLElement) {
  const row = [...getBlock(comparison, '違う領域').querySelectorAll('.Comparison-row')]
    .find(item => item.querySelector('.Comparison-label')?.textContent === '使用回数')!;
  return [...row.querySelectorAll('.Comparison-side')].map(side =>
    [...side.querySelectorAll('li')].map(item => item.textContent));
}

async function readUsageRows(editor: BookEditor) {
  const user = userEvent.setup();
  renderGoalScreen(editor);
  await tabUntil(user, `無誘発ルートと比べる（${ashBranch}）`);
  await user.keyboard('{Enter}');
  const rows = getUsageRows(screen.getByRole('heading',
    { name: `${ashBranch}と無誘発ルートの比較` }).parentElement!);
  cleanup();
  return rows;
}

it('names both sides of the comparison from their own revisions, whichever branch is open', async () => {
  const reply = activateResponse(openLandedZoodiac(), 'node:send', 12950);
  const landed = checkLanding(playBook(playBook(reply, { kind: 'resolution' }),
    { kind: 'resolution' }));
  const baseline = valueOf(openBookBranch(landed.book, BASELINE_BRANCH_ID, catalog,
    goalCardDb.getCard));
  const fromBaseline = await readUsageRows(baseline);
  const fromBranch = await readUsageRows(landed);
  expect(fromBranch).toEqual(fromBaseline);
  // 召喚手順と付与された効果には番号が無い。ブルホーンの②は無誘発ルートの手順の記録から名前を付ける。
  expect(fromBaseline).toEqual([['十二獣ワイルドボウの効果: 1 回', '十二獣モルモラットの効果: 1 回',
    '十二獣ブルホーンの効果: 1 回', '十二獣ブルホーンの②の効果: 1 回'],
  ['灰流うららの①の効果（相手）: 1 回']]);
}, KEYBOARD_TEST_TIMEOUT);
