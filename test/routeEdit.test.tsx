import { screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import {
  openBookBranch, prepareActionEdit, startActionEdit, type BookEditor,
} from '../src/moves';
import { nameEditBranches, namePreviewBranches } from '../src/ui/route/actionEditWorkspace';
import { suen } from './fixtures/routes/zoodiacScenario';
import { instance, play } from './moves/routeChoices';
import {
  countReviewMarks, getEditPreview, getEditResult, makeBlockedBeforeFork, makeS20Book,
  makeSetBranch, renderEdit, s20Catalog, smallSources,
} from './routeEditScene';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getLegend, getMoveSummaries, getRoute, getRouteStatus,
  getZoneRows, tabToCandidates, tabUntil,
} from './routeScreen';
import { valueOf } from './core/helpers/branchRoute';

// S20 を、絢嵐十二獣の無誘発ルートと、ブルホーンの②にうららで応えた 2 本の枝からキーボードだけで通す。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const ash = '灰流うらら（十二獣ブルホーンの②の効果に）';
const ratResolution = '十二獣モルモラットの①の効果を解決しました';

// 確かめ直しが必要な手順（読むだけの続き）を除いた、入力を続けられる手順。
function getEditableSummaries() {
  return [...document.querySelectorAll('.MoveList > .MoveList-actions .MoveNodes-summary')]
    .map(row => row.textContent);
}

function getReviewRows() {
  return [...document.querySelectorAll('.BranchTree-row')].filter(row =>
    row.querySelector('.BranchTree-review')).map(row => row.querySelector('.BranchTree-name')!
    .textContent);
}

function getRevisionRows() {
  return [...document.querySelectorAll('.RevisionHistory-row')].map(row => row.textContent);
}

// 日時は描いたときの時計で決まるため、版の呼び名から始まる「見る」のボタンの名前を読む。
function findViewButton(revision: string) {
  const found = [...document.querySelectorAll('.RevisionHistory-row button')].find(row =>
    row.getAttribute('aria-label')?.startsWith(`見る（${revision}:`));
  return found!.getAttribute('aria-label')!;
}

function openBranch(editor: BookEditor, index: number) {
  const id = Object.keys(editor.book.heads)[index] as BookEditor['ref']['id'];
  return valueOf(openBookBranch(editor.book, id, s20Catalog, () => undefined));
}

// 3 手目（モルモラットの①の解決）を、墓地へ送る十二獣を検証用の十二獣に変えて直す。
async function correctRatResolution(user: UserEvent) {
  await tabUntil(user, `この操作を直す（3 手目: ${ratResolution}）`);
  await user.keyboard('{Enter}');
  // 訂正位置の盤面で、直す操作を名前にしたボタンの組の最初のボタンへ移る。
  expect(getRoute().getByRole('group', { name: `直す操作: 3 手目「${ratResolution}」` }))
    .toBeVisible();
  expect(button('チェーンを解決する')).toHaveFocus();
  expect(getRoute().getByText('この操作を直しています')).toBeVisible();
  expect(getZoneRows('墓地')).toEqual([]);
  await user.keyboard('{Enter}');
  await acceptWithKeyboard(user);
  await tabToCandidates(user);
  await answerWithKeyboard(user, '検証用の十二獣デッキ');
  // 記録する前に、この操作を共有する枝を、見分けられる名前で並べる。
  expect(getEditPreview()).toEqual([['直す枝（3 本）', '無誘発ルート', `${ash}（1 本目）`,
    `${ash}（2 本目）`]]);
  expect(document.activeElement).toHaveTextContent('この内容で記録する');
  await user.keyboard('{Enter}');
}

it('corrects Ratpier’s resolution across two branches, then views and restores the old revision (S20)',
  async () => {
    const user = userEvent.setup();
    renderEdit(makeS20Book());
    await correctRatResolution(user);
    expect(getRouteStatus()).toHaveTextContent('3 本の枝を直しました。');
    expect(getEditResult()).toEqual(['3 本の枝を直しました。', '直した枝', '無誘発ルート',
      `${ash}（1 本目）`, `${ash}（2 本目）`]);
    expect(document.activeElement).toBe(document.querySelector('.EditBranchLists-result'));
    expect(getZoneRows('墓地')).toContain('検証用の十二獣');
    expect(getZoneRows('墓地')).not.toContain('十二獣ラム');
    expect(countReviewMarks()).toBe(0);

    await tabUntil(user, '前の版を見る');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { name: '無誘発ルートの版一覧' })).toHaveFocus();
    expect(getRevisionRows()).toEqual([
      expect.stringMatching(/^版 2: 3 番目の操作を訂正（.+）現在の版見る$/u),
      expect.stringMatching(/^版 1: ルートを作成、操作を 9 件追加（.+）見る$/u)]);
    // 版を読んでいる間は、編集の欄（盤面・入力欄・手順）を出さない。
    expect(getRoute().queryByRole('heading', { name: '盤面' })).toBeNull();
    await tabUntil(user, findViewButton('版 1'));
    await user.keyboard('{Enter}');
    const viewed = screen.getByRole('region', { name: /^見ている版: 版 1:/u });
    expect(screen.getByRole('heading', { name: /^見ている版: 版 1:/u })).toHaveFocus();
    // 前の版の着地点では、墓地へ送った十二獣はラムのまま。
    expect(viewed).toHaveTextContent('十二獣ラム');
    expect(viewed).not.toHaveTextContent('検証用の十二獣');
    await tabUntil(user, 'この版に戻す（版 1）');
    await user.keyboard('{Enter}');
    expect(getRouteStatus()).toHaveTextContent('版 1 に戻しました');
    expect(document.querySelector('.RouteSection-branch')).toHaveFocus();
    expect(getZoneRows('墓地')).toContain('十二獣ラム');
    // 戻した版は新しい版になり、置き換えた版も一覧に残る。
    await tabUntil(user, '前の版を見る');
    await user.keyboard('{Enter}');
    expect(getRevisionRows()).toEqual([expect.stringMatching(/^版 3: 版 1 を復元（.+）現在の版見る$/u),
      expect.stringMatching(/^版 2: /u), expect.stringMatching(/^版 1: /u)]);
    await tabUntil(user, '前の版を閉じる');
    await user.keyboard('{Enter}');
    expect(button('前の版を見る')).toHaveFocus();
    expect(getMoveSummaries()).toHaveLength(9);
  }, KEYBOARD_TEST_TIMEOUT);

it('inserts a Spell/Trap Set before a branch-local action on one branch only', async () => {
  const user = userEvent.setup();
  renderEdit(openBranch(makeS20Book(), 1));
  const before = getMoveSummaries();
  await tabUntil(user, 'この前に操作を入れる（12 手目: 罠をセットしました）');
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('group', { name: '操作を入れる位置: 12 手目「罠をセットしました」の前' }))
    .toBeVisible();
  expect(getRoute().getByText('この前に操作を入れています')).toBeVisible();
  await tabUntil(user, '魔法・罠をセットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '魔法');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  expect(getEditPreview()).toEqual([['直す枝（1 本）', `${ash}（1 本目）`]]);
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('1 本の枝を直しました。');
  expect(getMoveSummaries()).toEqual([...before.slice(0, -1), '魔法をセットしました。',
    before.at(-1)]);
  expect(getZoneRows('魔法＆罠ゾーン')).toEqual(['魔法ゾーン 1・裏側', '罠ゾーン 2・裏側']);
  // 挿入した操作を共有しない無誘発ルートともう 1 本の枝は変わらない。
  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  expect(getMoveSummaries()).toHaveLength(9);
}, KEYBOARD_TEST_TIMEOUT);

it('keeps the open branch when its fork window disappears and says that it needs review', async () => {
  const user = userEvent.setup();
  renderEdit(openBranch(makeS20Book(), 1));
  await tabUntil(user, 'この操作を直す（8 手目: 十二獣ブルホーンの②の効果を発動しました）');
  await user.keyboard('{Enter}');
  await tabUntil(user, '魔法・罠をセットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '魔法');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  expect(getEditPreview()).toEqual([['直す枝（1 本）', '無誘発ルート'],
    ['直さずに残す枝（2 本）', `${ash}（1 本目）`, `${ash}（2 本目）`]]);
  const notice = `開いている枝「${ash}（1 本目）」は直されず、今の版のまま残ります。確かめ直しが必要です。`;
  expect(getRoute().getByText(notice)).toBeVisible();
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('1 本の枝を直しました。');
  expect(getEditResult()).toEqual(['1 本の枝を直しました。', '直した枝', '無誘発ルート',
    '直さずに残した枝', `${ash}（1 本目）`, `${ash}（2 本目）`, notice]);
  // 直した無誘発ルートは、後の手（スエンのサーチ）が成り立たなくなり、確かめ直しが必要になる。
  expect(getReviewRows()).toEqual(['無誘発ルート', `${ash}（1 本目）`, `${ash}（2 本目）`]);
  expect(getRoute().getByText('分岐元の枝を直したため、この枝が分かれた時点はなくなりました。'
    + 'この枝は前の内容のまま残しています。')).toBeVisible();
  expect(getMoveSummaries()).toHaveLength(12);
  // 無誘発ルートでは、先の手を待って保留した手の判定と理由を、最初の保留した手の前に 1 回だけ出す。
  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  const suffix = document.querySelector<HTMLElement>('.RepairSuffix')!;
  const held = '先の手順の結果が確定するまで、この手順の再確認を保留します。';
  expect(within(suffix).getAllByText(held)).toHaveLength(1);
  expect(within(suffix).getAllByText('判定: 情報不足')).toHaveLength(1);
  expect(within(suffix).getByText('判定: ルール上不可能')).toBeVisible();
  expect(suffix.querySelectorAll('.MoveNodes-summary').length).toBeGreaterThan(2);
  // 止まった手の文と判定・理由の後に、保留の判定と理由が 1 回続き、その後に最初の保留した手が来る。
  expect([...suffix.querySelectorAll('p')].map(row => row.textContent)).toEqual([
    '確かめ直しが必要', '両者とも応答しませんでした。', '判定: ルール上不可能',
    'この手順で指定した応答の機会が現在の盤面と合いません。', '判定: 情報不足', held,
    '絢嵐たるスエンを手札に加えました。', 'チェーンの処理が終わりました。']);
}, KEYBOARD_TEST_TIMEOUT);

it('repairs a branch blocked by a correction from its last valid action', async () => {
  const user = userEvent.setup();
  renderEdit(makeSetBranch(), smallSources.authored, smallSources.cardDb);
  await tabUntil(user, 'この操作を直す（2 手目: 魔法をセットしました）');
  await user.keyboard('{Enter}');
  await tabUntil(user, '魔法・罠をセットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '罠');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  expect(getEditPreview()).toEqual([['直す枝（1 本）', '枝']]);
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('1 本の枝を直しました。');
  // 3 手目（罠のセット）は、罠をもうセットしたため成り立たない。2 手目の後から入力を続ける。
  expect(getRoute().getByText('3 手目以降の手順は、確かめ直しが必要です。その前から入力を続けられます。'))
    .toBeVisible();
  expect(getEditableSummaries()).toEqual(['下級を通常召喚しました。', '罠をセットしました。']);
  const suffix = within(document.querySelector<HTMLElement>('.RepairSuffix')!);
  expect(suffix.getByText('確かめ直しが必要')).toBeVisible();
  expect(suffix.getByText('罠をセットしました。')).toBeVisible();
  // 止まった手の判定と理由を、その手の下に一度だけ出す。
  expect(suffix.getByText('判定: ルール上不可能')).toBeVisible();
  expect(suffix.getAllByText('指定した移動元に「罠」がありません。')).toHaveLength(1);
  expect(countReviewMarks()).toBe(1);
  expect(getReviewRows()).toEqual(['枝']);

  await tabUntil(user, '魔法・罠をセットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '魔法');
  await answerWithKeyboard(user, '魔法＆罠ゾーン 2');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
  expect(document.querySelector('.RepairSuffix')).toBeNull();
  expect(document.querySelector('.BranchReviewNotice')).toBeNull();
  expect(getReviewRows()).toEqual([]);
  expect(getMoveSummaries()).toEqual(['下級を通常召喚しました。', '罠をセットしました。',
    '魔法をセットしました。']);
  // 確かめ直しが必要だった手順は、枝の前の版に残る。
  await tabUntil(user, '前の版を見る');
  await user.keyboard('{Enter}');
  await tabUntil(user, findViewButton('版 2'));
  await user.keyboard('{Enter}');
  const viewed = within(screen.getByRole('region', { name: /^見ている版: 版 2:/u }));
  expect(viewed.getByText('確かめ直しが必要')).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);

it('offers both ways out of a branch blocked before its fork point', async () => {
  const user = userEvent.setup();
  renderEdit(makeBlockedBeforeFork(), smallSources.authored, smallSources.cardDb);
  const notice = within(document.querySelector<HTMLElement>('.BranchReviewNotice')!);
  // 新しい操作を受け付けないため、「その前から入力を続けられます。」とは書かない。
  expect(notice.getByText('2 手目以降の手順は、確かめ直しが必要です。')).toBeVisible();
  expect(notice.getByText('分岐点までの操作に確かめ直しが必要です。分岐元の操作を直すか、'
    + 'この枝を前の版に戻してください。')).toBeVisible();
  expect(notice.getByText(/「この操作を直す」で分岐元の操作を直すか/u)).toBeVisible();
  // 新しい操作は受け付けないため、操作を選ぶボタンは出さない。訂正と前の版は使える。
  expect(getRoute().queryByRole('button', { name: '通常召喚・セットする' })).toBeNull();
  expect(button('この操作を直す（1 手目: 魔法をセットしました）')).toBeVisible();
  // 取り消しを断る文も、上の案内と同じ抜け方を示す。
  await tabUntil(user, '最後の操作を取り消す');
  await user.keyboard('{Enter}');
  expect(getRoute().getByText('分岐点までの操作は、この枝では取り消せません。'
    + 'この枝の手順にある「この操作を直す」で分岐元の操作を直すか、'
    + '「前の版を見る」から前の版に戻してください。')).toBeVisible();
  await tabUntil(user, '前の版を見る');
  await user.keyboard('{Enter}');
  await tabUntil(user, findViewButton('版 1'));
  await user.keyboard('{Enter}');
  await tabUntil(user, 'この版に戻す（版 1）');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('版 1 に戻しました');
  expect(document.querySelector('.BranchReviewNotice')).toBeNull();
  expect(getMoveSummaries()).toEqual(['下級を通常召喚しました。', '魔法をセットしました。',
    '罠をセットしました。']);
  expect(button('通常召喚・セットする')).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);

it('shows the fork draft of a branch blocked before its fork point and cancels it', async () => {
  const user = userEvent.setup();
  renderEdit(makeBlockedBeforeFork(), smallSources.authored, smallSources.cardDb);
  const fork = [...document.querySelectorAll('.ResponsePoint button')][0];
  const name = fork.getAttribute('aria-label')!;
  await tabUntil(user, name);
  await user.keyboard('{Enter}');
  // 分岐の下書きは分岐する時点の盤面で入力するため、止まった枝でも最初の問いを出してフォーカスを移す。
  expect(getLegend()).toBe('相手が発動するカードを選んでください');
  expect(document.activeElement?.closest('.MoveForm-step')).not.toBeNull();
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(button(name)).toHaveFocus();
  expect(getRoute().queryByRole('button', { name: '通常召喚・セットする' })).toBeNull();
}, KEYBOARD_TEST_TIMEOUT);

it('names the branches in the preview as the tree does, with the name after the edit', () => {
  const editor = openBranch(makeS20Book(), 1);
  const edit = valueOf(startActionEdit(editor, 8, 'replace'));
  const changed = play(edit.session, { kind: 'resolution' },
    { cards: { add: instance(edit.session, suen) } });
  const preview = valueOf(prepareActionEdit(edit, changed));
  // 応手が無くなり、分岐したときの名前が外れる。もう 1 本の枝は番号が要らなくなる。
  expect(namePreviewBranches(preview, editor.ref.id).revised)
    .toEqual([`${ash}（1 本目）（直した後: 枝）`]);
  expect(nameEditBranches(preview, editor.ref.id).revised).toEqual(['枝']);
});
