import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import { runMedius } from './fixtures/trials/medius';
import { runTerminus } from './fixtures/trials/terminus';
import { ash, droll, impermanence, ogre, veiler } from './fixtures/trials/trialBook';
import { runVidrium } from './fixtures/trials/vidrium';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getBoard, getLegend, getMoveSummaries,
  getRouteStatus, getZoneRows, tabToCandidates, tabToField, tabUntil,
} from './routeScreen';
import { getTreeRows } from './routeBranchScene';
import {
  acceptByMouse, answerByMouse, closeComparison, commitByMouse, getActionTexts,
  getComparisonNotes, getMarks, getPoint, openComparison, readComparisonBlock, renderTrial,
  writeBreakdown,
} from './trialScreenScene';

// T135: 試行 1〜3 を画面で通す。試行の正本は下書きから組み立てたフィクスチャ（T126 の case list の
// 手順）で、画面では印から分岐し、手順を入力し、元の枝を開き直して続け、比較の値を確かめる。

const TRIAL_TEST_TIMEOUT = 180_000;
const base1 = 'ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②';
const ogre1 = 'ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②（メディウスは除外）';
const set1 = 'なし（正体の分からない魔法・罠をセット）';
const mediusSummoned = '無垢なる者 メディウスの通常召喚後に';
const mediusActivated = '無垢なる者 メディウスの①の効果の発動に';
const ogreBranch = '幽鬼うさぎ（無垢なる者 メディウスの①の効果に）';

describe('trial 1: メディウス', () => {
  let trial: ReturnType<typeof runMedius>;
  beforeAll(() => { trial = runMedius(); }, TRIAL_TEST_TIMEOUT);

  it('T1-S01, T1-W01/W02, T1-U01, T1-U03: forks 幽鬼うさぎ from its mark and enters ● by keyboard',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.baseline, [ash, impermanence, ogre]);
      // T1-S01: 通常召喚は「自動判定未対応」で、確かめた事実を添える。
      expect(getActionTexts(0)[0]).toEqual(['無垢なる者 メディウスを通常召喚しました。',
        '判定: 自動判定未対応', 'カードの所在、召喚先の空き、通常召喚の残り回数を確認しました。']);
      expect(getMarks(mediusSummoned)).toBe('この時点で撃てる誘発: 無限泡影');
      expect(getMarks(mediusActivated)).toBe('この時点で撃てる誘発: 灰流うらら・無限泡影・幽鬼うさぎ');
      await tabUntil(user, `相手の手札誘発を受ける枝を作る（${mediusActivated}）`);
      await user.keyboard('{Enter}');
      expect(getLegend()).toBe('相手が発動するカードを選んでください');
      await tabToCandidates(user);
      await answerWithKeyboard(user, '幽鬼うさぎ');
      await answerWithKeyboard(user, '幽鬼うさぎの①の効果');
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      expect(getRouteStatus()).toHaveTextContent('枝を作りました');
      expect(getTreeRows()).toEqual(['無誘発ルート 着地点', `-${ogreBranch} 入力中 開いています`]);
      expect(button('チェーンを解決する')).toHaveFocus();
      await user.keyboard('{Enter}');
      await tabToCandidates(user);
      await answerWithKeyboard(user, '無垢なる者 メディウス');
      // 観察 3: 行き先だけが違う選択肢は、行き先で見分けられる。
      expect(getLegend()).toBe('行う処理を選んでください');
      expect(screen.getAllByRole('radio').map(radio => radio.closest('label')!.textContent))
        .toEqual([
          'モンスターゾーン・エクストラモンスターゾーン・魔法＆罠ゾーン・フィールドゾーンから破壊する（墓地へ）',
          'モンスターゾーン・エクストラモンスターゾーン・魔法＆罠ゾーン・フィールドゾーンから破壊する（エクストラデッキへ）',
        ]);
      await answerWithKeyboard(user, label => label.endsWith('（墓地へ）'));
      await acceptWithKeyboard(user);
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      await acceptWithKeyboard(user);
      await tabToCandidates(user);
      await answerWithKeyboard(user, label => label === '獄神影獣－ネルヴェドデッキ');
      await answerWithKeyboard(user, 'デッキから特殊召喚する');
      await acceptWithKeyboard(user);
      await answerWithKeyboard(user, 'モンスターゾーン 1');
      await answerWithKeyboard(user, '表側攻撃表示');
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
      // T1-U03: うさぎの解決の条件は、記録した選択の行に 1 回だけ出す。
      const resolved = document.querySelectorAll('.MoveList-action')[getMoveCount() - 2];
      expect([...resolved.querySelectorAll('.ChoiceFork-description')].map(row => row.textContent))
        .toEqual(['選んだ処理: 処理時に、この効果の発動のきっかけとなったカードがフィールドから離れている場合、処理は何も行われません。']);
      await enterMaidenByKeyboard(user);
    }, TRIAL_TEST_TIMEOUT);

  it('T1-U04: shows why 乙女’s ① cannot be activated from the face-down Extra Deck', async () => {
    const user = userEvent.setup();
    renderTrial(trial.baseline, [ash, impermanence, ogre]);
    await user.click(button('効果を発動する'));
    await answerByMouse(user, /^神芸なる知恵の乙女/u);
    expect(getLegend()).toBe('発動する効果を選んでください');
    const effect = screen.getByRole('radio', { name: /^神芸なる知恵の乙女の①の効果/u });
    expect(effect.getAttribute('aria-label')).toMatch(/存在しないため/u);
  }, TRIAL_TEST_TIMEOUT);

  it('T1-C01–C03, T1-U05: enters both opening Sets, compares all three forks and extends the baseline',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.ogre, [ash, impermanence, ogre]);
      // T1-S49/S50 は手動処理。盤面と手順の一覧にその旨を出す。
      expect(within(getBoard().getByRole('heading', { name: '盤面' }).parentElement!)
        .getByText('手動処理を含む')).toBeVisible();
      await user.click(button('開く（無誘発ルート）'));
      await enterSetLine(user, '灰流うらら');
      await user.click(button('開く（無誘発ルート）'));
      await enterSetLine(user, '無限泡影', true);
      await openComparison(user, `無誘発ルートと比べる（${ogreBranch}）`);
      expect(getComparisonNotes()).toEqual(['比較対象の枝: 無誘発ルート（版 2）',
        `${ogreBranch}には、手動処理で記録した手が 2 手あります。`]);
      expect(readComparisonBlock('妨害の内訳').rows).toEqual([
        { label: undefined, before: [base1], after: [ogre1] }]);
      const zones = readComparisonBlock('違う領域').rows;
      expect(zones).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: '除外', after: ['無垢なる者 メディウス（除外）'] }),
        expect.objectContaining({ label: 'エクストラデッキ',
          after: ['獄神影獣－ネルヴェド（エクストラデッキ）'] }),
        expect.objectContaining({ label: '手動処理をした手', after: ['2 手'] }),
      ]));
      await closeComparison(user);
      for (const card of ['灰流うらら', '無限泡影']) {
        await openComparison(user, `無誘発ルートと比べる（${card}（${mediusActivated.replace('の発動に', '')}に））`);
        expect(readComparisonBlock('妨害の内訳').rows).toEqual([
          { label: undefined, before: [base1], after: [set1] }]);
        expect(readComparisonBlock('後続').rows[0].after).toEqual(expect.arrayContaining([
          '無垢なる者 メディウス（モンスターゾーン 1）', '魔法・罠（名前なし）（魔法＆罠ゾーン 1）']));
        await closeComparison(user);
      }
      // 元の枝（無誘発ルート）を開き直し、手順を続けられる。
      await user.click(button('開く（無誘発ルート）'));
      expect(getMoveSummaries().at(-1)).toBe('神芸学徒 ファインメルトの①の効果を解決しました。');
      await extendWithManualDraw(user);
    }, TRIAL_TEST_TIMEOUT);
});

// 誘発効果の順の問いで、名前が合うチェックボックスまで Tab で進み、Space で選ぶ。
async function checkWithKeyboard(user: ReturnType<typeof userEvent.setup>, name: string,
  shift = false) {
  for (let step = 0; step < 10; step++) {
    const focused = document.activeElement as HTMLInputElement;
    if (focused.type === 'checkbox' && focused.closest('label')!.textContent!.startsWith(name)) {
      await user.keyboard(' ');
      expect(focused).toBeChecked();
      return;
    }
    await user.tab({ shift });
  }
  throw new Error(`${name} のチェックボックスに Tab で届きません`);
}

const terminusActivated = '絶解なる獄神門－テルミナスの発動に';
const afterChain = 'チェーンの処理後に';
const search2 = '墓地のメセナ②';
const saved2 = 'なし（メセナを温存）';
const vSearch = '別のサーチ先: 混絶獄神ヴィードリウム';
const vDroll = 'ドロール＆ロックバード（チェーンの処理後に）';
const drollLimits = ['ドロール＆ロックバードの効果による手札に加えることの制限（相手が受ける）',
  'ドロール＆ロックバードの効果による手札に加えることの制限（自分が受ける）'];

describe('trial 2: テルミナス', () => {
  let trial: ReturnType<typeof runTerminus>;
  beforeAll(() => { trial = runTerminus(); }, TRIAL_TEST_TIMEOUT);

  it('T2-W01/W02, T2-C02, T2-U01: forks 灰流うらら on the activation by keyboard and compares it',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.second.droll, [ash, droll]);
      await tabUntil(user, '開く（無誘発ルート）');
      await user.keyboard('{Enter}');
      expect(getMarks(terminusActivated)).toBe('この時点で撃てる誘発: 灰流うらら');
      expect(getMarks(afterChain)).toBe('この時点で撃てる誘発: ドロール＆ロックバード');
      // 2 つのサーチ先は、解決時の選択の分岐（解決時に別の選択をする枝を作る）で作る。
      expect(button('解決時に別の選択をする枝を作る（2 手目: 手札に加える）')).toBeVisible();
      // 解決時の選択（墓地へ送るカード・手札に加えるカード）より前に分岐できる。
      await tabUntil(user, `相手の手札誘発を受ける枝を作る（${terminusActivated}）`);
      await user.keyboard('{Enter}');
      await tabToCandidates(user);
      await answerWithKeyboard(user, '灰流うらら');
      await answerWithKeyboard(user, '灰流うららの①の効果');
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      expect(getRouteStatus()).toHaveTextContent('枝を作りました');
      await resolveChainByKeyboard(user);
      await tabUntil(user, '着地点を記録する');
      await user.keyboard('{Enter}');
      await tabToField(user, '妨害の内訳');
      await user.keyboard('なし');
      await tabUntil(user, '妨害の内訳を記録する');
      await user.keyboard('{Enter}');
      const label = findButtonLabel(/^無誘発ルートと比べる（灰流うらら/u);
      await tabUntil(user, label);
      await user.keyboard('{Enter}');
      expect(readComparisonBlock('妨害の内訳').rows).toEqual([
        { label: undefined, before: [search2], after: ['なし'] }]);
      expect(readComparisonBlock('手札').rows).toEqual([{ label: undefined,
        before: ['無垢なる者 メディウス（手札）', '神芸学徒 グラフレア（手札）', '神芸学徒 リテラ（手札）'],
        after: expect.arrayContaining(['神芸学都アルトメギア（手札）',
          'アルトメギア・メセナ－覚醒－（手札）', '神芸学徒 ファインメルト（手札）']) }]);
    }, TRIAL_TEST_TIMEOUT);

  it('T2-C04/C05, T2-U01, observations 6 and 7: compares Droll with its parent and the baseline',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.second.droll, [ash, droll]);
      // 観察 7: 制約で引けなかったドローの理由を手順の一覧に出す。
      expect(screen.getByText('行われなかった処理: 現在の制約により、デッキからカードを手札に加えられません。'))
        .toBeVisible();
      await openComparison(user, `分岐元の枝「${vSearch}」と比べる（${vDroll}）`);
      expect(screen.getByRole('heading', { name: `${vDroll}と分岐元の枝「${vSearch}」の比較` }))
        .toHaveFocus();
      expect(getComparisonNotes()[0]).toBe(`比較対象の枝: ${vSearch}（版 2）`);
      expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [search2],
        after: [saved2] });
      expect(readComparisonBlock('手札').rows).toEqual([{ label: undefined,
        before: ['神芸学徒 グラフレア（手札）', '神芸学徒 リテラ（手札）'],
        after: ['アルトメギア・メセナ－覚醒－（手札）'] }]);
      // 観察 6: ドロールの 2 つの制約は、制限を受ける側で見分けられる。
      expect(readComparisonBlock('違う領域').rows).toContainEqual({ label: '制約',
        before: ['神芸学都アルトメギアの効果による召喚制限（自分が受ける）'], after: drollLimits });
      await closeComparison(user);
      await openComparison(user, `無誘発ルートと比べる（${vDroll}）`);
      expect(getComparisonNotes()[0]).toBe('比較対象の枝: 無誘発ルート（版 2）');
      expect(readComparisonBlock('手札').rows[0]).toMatchObject({
        before: ['無垢なる者 メディウス（手札）', '神芸学徒 グラフレア（手札）', '神芸学徒 リテラ（手札）'],
        after: ['アルトメギア・メセナ－覚醒－（手札）', '混絶獄神ヴィードリウム（手札）'] });
      await closeComparison(user);
      await user.click(button('開く（無誘発ルート）'));
      await enterDrollAndRefuseAcademy(user);
      // 元の枝（無誘発ルート）を開き直し、メディウスを通常召喚して続けられる。
      await user.click(button('開く（無誘発ルート）'));
      await user.click(button('通常召喚・セットする'));
      await answerByMouse(user, '通常召喚する');
      await answerByMouse(user, /^無垢なる者 メディウス/u);
      await answerByMouse(user, 'モンスターゾーン 2');
      await acceptByMouse(user, '発動する誘発効果を順に選んでください');
      await commitByMouse(user);
      expect(getMoveSummaries().at(-1)).toBe('無垢なる者 メディウスを通常召喚しました。');
    }, TRIAL_TEST_TIMEOUT);
});

const maidenActivated = '神芸なる知恵の乙女の①の効果の発動に';
const hand3 = 'ノンフィニート②、墓地のメセナ②';
const field3 = 'ノンフィニート②、墓地のメセナ②（グラフレアあり）';
const noSet3 = 'ノンフィニート②、墓地のメセナ②（セットなし）';
const noG3 = 'ノンフィニート②、墓地のメセナ②（グラフレアなし）';
const fieldLine = '混絶獄神ヴィードリウムを発動しました';
const reversed = '誘発効果の発動順: 獄神影獣－ネルヴェド → 神芸なる知恵の乙女';
const earlyAsh = '灰流うらら（混絶獄神ヴィードリウムの①の効果に）';
const nervedoAsh = '灰流うらら（獄神影獣－ネルヴェドの②の効果に）';

describe('trial 3: ヴィードリウムとネルヴェド', () => {
  let trial: ReturnType<typeof runVidrium>;
  beforeAll(() => { trial = runVidrium(); }, TRIAL_TEST_TIMEOUT);

  it('T3-R01, T3-W02, T3-C04, T3-U01: starts the field line at the author’s own decision and forks Veiler by keyboard',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.hand, [ash, impermanence, veiler]);
      expect(getActionTexts(0)[0].slice(0, 2)).toEqual(['神芸なる知恵の乙女を特殊召喚しました。',
        '判定: 合法']);
      expect(getMarks(maidenActivated)).toBe('この時点で撃てる誘発: 無限泡影・エフェクト・ヴェーラー');
      // T3-R01: 最初の操作の代わりに、ヴィードリウムをペンデュラムゾーンに発動する枝を作る。
      // やめると、押したボタンへフォーカスが戻る。
      const decision = '自分が別の操作をする枝を作る（1 手目: 神芸なる知恵の乙女を特殊召喚しました）';
      await tabUntil(user, decision);
      await user.keyboard('{Enter}');
      await tabUntil(user, 'やめる');
      await user.keyboard('{Enter}');
      expect(button(decision)).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('group', {
        name: '分岐する時点: 1 手目「神芸なる知恵の乙女を特殊召喚しました」（代わりの操作を入力）' })).toBeVisible();
      expect(button('通常召喚・セットする')).toHaveFocus();
      await tabUntil(user, '効果を発動する');
      await user.keyboard('{Enter}');
      await tabToCandidates(user);
      await answerWithKeyboard(user, '混絶獄神ヴィードリウム');
      await answerWithKeyboard(user, '混絶獄神ヴィードリウムを発動する');
      await answerWithKeyboard(user, label => label.startsWith('魔法＆罠ゾーン 1'));
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      expect(getRouteStatus()).toHaveTextContent('枝を作りました');
      expect(getTreeRows()).toEqual(['無誘発ルート 着地点', `-${fieldLine} 入力中 開いています`]);
      await tabUntil(user, '開く（無誘発ルート）');
      await user.keyboard('{Enter}');
      await tabUntil(user, `相手の手札誘発を受ける枝を作る（${maidenActivated}）`);
      await user.keyboard('{Enter}');
      await tabToCandidates(user);
      await answerWithKeyboard(user, 'エフェクト・ヴェーラー');
      await answerWithKeyboard(user, 'エフェクト・ヴェーラーの①の効果');
      await tabToCandidates(user);
      await answerWithKeyboard(user, '神芸なる知恵の乙女');
      await tabUntil(user, 'この内容で記録する');
      await user.keyboard('{Enter}');
      await resolveChainByKeyboard(user);
      await tabUntil(user, '着地点を記録する');
      await user.keyboard('{Enter}');
      await tabToField(user, '妨害の内訳');
      await user.keyboard(noSet3);
      await tabUntil(user, '妨害の内訳を記録する');
      await user.keyboard('{Enter}');
      await tabUntil(user, findButtonLabel(/^無誘発ルートと比べる（エフェクト・ヴェーラー/u));
      await user.keyboard('{Enter}');
      expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [hand3],
        after: [noSet3] });
      expect(readComparisonBlock('違う領域').rows).toContainEqual({ label: '魔法＆罠ゾーン',
        before: ['アルトメギア・バーニッシュ－改変－（魔法＆罠ゾーン 1）'], after: ['なし'] });
      // 元の枝（無誘発ルート）を開き直し、ヴィードリウムをペンデュラムゾーンに発動して続けられる。
      await user.click(button('比較を閉じる'));
      await user.click(button('開く（無誘発ルート）'));
      await user.click(button('効果を発動する'));
      await answerByMouse(user, /^混絶獄神ヴィードリウム/u);
      await answerByMouse(user, '混絶獄神ヴィードリウムを発動する');
      // 無誘発ルートでは魔法＆罠ゾーン 1 にセットしたカードがあるため、置ける場所は 1 か所になる。
      expect(screen.getByText(/^置ける場所が 1 か所しかないため/u)).toBeVisible();
      await commitByMouse(user);
      expect(getMoveSummaries().at(-1)).toMatch(/^混絶獄神ヴィードリウムを発動しました/u);
    }, TRIAL_TEST_TIMEOUT);

  it('T3-R02, T3-C01/C02/C05/C06/C08: reorders the triggers by keyboard and compares with parent and baseline',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.ash, [ash, impermanence, veiler]);
      await user.click(button(`開く（${fieldLine}）`));
      await tabUntil(user, findRouteLabel(/^誘発効果の発動順を変えた枝を作る（/u));
      await user.keyboard('{Enter}');
      const heading = screen.getByRole('heading', { name: /手目の後に発動する誘発効果の順序$/u });
      expect(heading).toHaveFocus();
      const links = () => [...heading.parentElement!.querySelectorAll('.MoveList-orderLink > span')]
        .map(row => row.textContent);
      expect(links()).toEqual(['チェーン 1: 神芸なる知恵の乙女の①の効果',
        'チェーン 2: 獄神影獣－ネルヴェドの②の効果']);
      await tabUntil(user, '神芸なる知恵の乙女の①の効果を後へ');
      await user.keyboard('{Enter}');
      expect(links()).toEqual(['チェーン 1: 獄神影獣－ネルヴェドの②の効果',
        'チェーン 2: 神芸なる知恵の乙女の①の効果']);
      expect(button('神芸なる知恵の乙女の①の効果を前へ')).toHaveFocus();
      await tabUntil(user, 'この順で枝を作る');
      await user.keyboard('{Enter}');
      expect(getRouteStatus()).toHaveTextContent('枝を作りました');
      expect(screen.getByRole('heading', { level: 3, name: `${reversed}（2 本目）` })).toBeVisible();
      expect(button('効果を発動する')).toHaveFocus();
      await compareTrial3(user);
    }, TRIAL_TEST_TIMEOUT);

  it('T1-U02: refuses the face-down ディアクトロス for ネルヴェド’s ② before the step is recorded',
    async () => {
      const user = userEvent.setup();
      renderTrial(trial.field, [ash, impermanence, veiler]);
      // 着地点から、ネルヴェドの②を解決する前まで戻す。
      while (!getMoveSummaries().at(-1)!.startsWith('獄神影獣－ネルヴェドの②の効果を発動しました')) {
        await user.click(button('最後の操作を取り消す'));
      }
      await user.click(button('チェーンを解決する'));
      await acceptByMouse(user, 'この処理の結果を選んでください');
      await answerByMouse(user, /^神芸獄徒 ディアクトロス/u);
      await answerByMouse(user, 'エクストラデッキから特殊召喚する');
      await user.click(button('次へ'));
      expect(document.querySelector('.MoveForm-step .MoveForm-problem')).toHaveTextContent(
        '「神芸獄徒 ディアクトロス」は効果で指定された選択条件を満たしません。');
      expect(screen.queryByRole('button', { name: 'この内容で記録する' })).toBeNull();
    }, TRIAL_TEST_TIMEOUT);

  it('T3-C03: compares the 無限泡影 branch with the hand line', async () => {
    const user = userEvent.setup();
    renderTrial(trial.impermanence, [ash, impermanence, veiler]);
    await compareImpermanence(user);
  }, TRIAL_TEST_TIMEOUT);
});

// T3-C03: 無限泡影で乙女の①を無効にした枝。比較は見出しだけでなく、妨害の内訳と領域の値を出す。
async function compareImpermanence(user: ReturnType<typeof userEvent.setup>) {
  await openComparison(user, findButtonLabel(/^無誘発ルートと比べる（無限泡影/u));
  expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [hand3],
    after: [noSet3] });
  expect(readComparisonBlock('違う領域').rows).toContainEqual(expect.objectContaining({
    label: '墓地', after: expect.arrayContaining(['無限泡影（相手の墓地）']) }));
}

// 試行 3 の比較。分岐元の枝との比較と、無誘発ルートとの比較の両方を開ける。
async function compareTrial3(user: ReturnType<typeof userEvent.setup>) {
  await openComparison(user, `無誘発ルートと比べる（${fieldLine}）`);
  expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [hand3], after: [field3] });
  expect(readComparisonBlock('手札').rows[0]).toMatchObject({
    before: ['混絶獄神ヴィードリウム（手札）'], after: ['絶解なる獄神門－テルミナス（手札）'] });
  expect(readComparisonBlock('違う領域').rows).toContainEqual({ label: 'エクストラデッキ',
    before: ['なし'], after: ['混絶獄神ヴィードリウム（エクストラデッキ）',
      '獄神影獣－ネルヴェド（エクストラデッキ）'] });
  await closeComparison(user);
  await openComparison(user, `分岐元の枝「${fieldLine}」と比べる（${reversed}（1 本目））`);
  expect(getComparisonNotes()[0]).toBe(`比較対象の枝: ${fieldLine}（版 2）`);
  expect(readComparisonBlock('手札')).toEqual({ note: '違いはありません', rows: [] });
  await closeComparison(user);
  await openComparison(user, `分岐元の枝「${fieldLine}」と比べる（${earlyAsh}）`);
  expect(readComparisonBlock('手札').rows[0]).toMatchObject({
    before: ['絶解なる獄神門－テルミナス（手札）'], after: ['なし'] });
  expect(readComparisonBlock('違う領域').rows).toContainEqual(expect.objectContaining({
    label: '墓地', after: ['灰流うらら（相手の墓地）'] }));
  await closeComparison(user);
  await openComparison(user, `分岐元の枝「${fieldLine}」と比べる（${nervedoAsh}）`);
  expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [field3], after: [noG3] });
  await closeComparison(user);
  await openComparison(user, `無誘発ルートと比べる（${nervedoAsh}）`);
  expect(readComparisonBlock('妨害の内訳').rows[0]).toMatchObject({ before: [hand3], after: [noG3] });
  expect(readComparisonBlock('手札').rows[0]).toMatchObject({
    before: ['混絶獄神ヴィードリウム（手札）'], after: ['絶解なる獄神門－テルミナス（手札）'] });
}

// 展開の入力の欄で、名前が合うボタンの読み上げる名前を探す。
function findRouteLabel(name: RegExp) {
  return within(screen.getByRole('region', { name: '展開の入力' })).getByRole('button', { name })
    .getAttribute('aria-label')!;
}

// メディウスを加えた後にドロールで分岐し、学都を発動してから②を選ぶと、手札に加えられない制約を
// 添えて断る（T2-S23、観察 7）。
async function enterDrollAndRefuseAcademy(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(getPoint(afterChain)).getByRole('button', { name: /相手の手札誘発を受ける枝を作る/u }));
  await answerByMouse(user, 'ドロール＆ロックバード');
  await answerByMouse(user, /^ドロール＆ロックバードの①の効果/u);
  await commitByMouse(user, '枝を作りました');
  await resolveChainByMouse(user);
  await user.click(button('効果を発動する'));
  await answerByMouse(user, /^神芸学都アルトメギア/u);
  await answerByMouse(user, '神芸学都アルトメギアを発動する');
  while (!screen.queryByRole('button', { name: 'この内容で記録する' })) {
    await user.click(button('次へ'));
  }
  await commitByMouse(user);
  await resolveChainByMouse(user);
  await user.click(button('効果を発動する'));
  await answerByMouse(user, /^神芸学都アルトメギア/u);
  await answerByMouse(user, /^神芸学都アルトメギアの②の効果/u);
  expect(document.querySelector('.MoveForm-step .MoveForm-problem')).toHaveTextContent(
    `「神芸学都アルトメギア」の発動に必要な処理を行えません。この時点で適用されている制約: ${
      drollLimits.join('、')}。`);
  await user.click(button('やめる'));
}

// 目標と比較の欄で、名前が合う比較のボタンの読み上げる名前を探す。
function findButtonLabel(name: RegExp) {
  return within(screen.getByRole('region', { name: '目標と比較' })).getByRole('button', { name })
    .getAttribute('aria-label')!;
}

// チェーンをキーボードで解決する。最初から選んである答えのまま進め、リンクごとに記録する。
async function resolveChainByKeyboard(user: ReturnType<typeof userEvent.setup>) {
  await tabUntil(user, 'チェーンを解決する');
  await user.keyboard('{Enter}');
  for (let step = 0; step < 20; step++) {
    if (!document.querySelector('.MoveForm-step')) return;
    const isSummary = screen.queryByRole('button', { name: 'この内容で記録する' }) !== null;
    await tabUntil(user, isSummary ? 'この内容で記録する' : '次へ');
    await user.keyboard('{Enter}');
  }
  throw new Error('チェーンを解決しきれません');
}

function getMoveCount() {
  return document.querySelectorAll('.MoveList-action').length;
}

// T1-U01: 乙女の ● を「カードに書かれた方法で特殊召喚する」から入れる。捨てる・リリースに、
// コストか効果かの問いは出ない。誘発効果の順の問いには、選んだ順のチェーンを出す。
async function enterMaidenByKeyboard(user: ReturnType<typeof userEvent.setup>) {
  await tabUntil(user, 'カードに書かれた方法で特殊召喚する');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('特殊召喚するモンスターを選んでください');
  await answerWithKeyboard(user, '神芸なる知恵の乙女');
  expect(getLegend()).toBe('手札から捨てるカードを選んでください');
  await tabToCandidates(user);
  await answerWithKeyboard(user, '魔法・罠（名前なし）');
  expect(getLegend()).toBe('素材にするモンスターを選んでください');
  await tabToCandidates(user);
  await answerWithKeyboard(user, '獄神影獣－ネルヴェド');
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  await answerWithKeyboard(user, '表側攻撃表示');
  expect(getLegend()).toBe('発動する誘発効果を順に選んでください');
  await tabToCandidates(user);
  await checkWithKeyboard(user, '神芸なる知恵の乙女の①の効果');
  await checkWithKeyboard(user, '獄神影獣－ネルヴェドの②の効果', true);
  expect(screen.getByText(/^この順で発動したときのチェーン:/u)).toHaveTextContent(
    'この順で発動したときのチェーン: チェーン 1: 神芸なる知恵の乙女の①の効果、チェーン 2: 獄神影獣－ネルヴェドの②の効果');
  expect(screen.getAllByRole('checkbox').map(box => box.getAttribute('aria-label'))).toEqual([
    '獄神影獣－ネルヴェドの②の効果、エクストラデッキ・2 番目',
    '神芸なる知恵の乙女の①の効果、モンスターゾーン 1・1 番目']);
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
  expect(getActionTexts(getMoveCount() - 1)[0].slice(0, 2)).toEqual([
    '神芸なる知恵の乙女を特殊召喚しました。', '判定: 合法']);
  expect(getZoneRows('エクストラデッキ')).toContain('獄神影獣－ネルヴェド表側');
}

// 応答できる時点から相手の誘発で分岐し、チェーンを解決して、初手の魔法・罠をセットして着地する。
async function enterSetLine(user: ReturnType<typeof userEvent.setup>, card: string,
  hasTarget = false) {
  await user.click(within(getPoint(mediusActivated)).getByRole('button', { name: /相手の手札誘発を受ける枝を作る/u }));
  await answerByMouse(user, card);
  await answerByMouse(user, new RegExp(`^${card}(の①の効果|を発動する)`, 'u'));
  if (hasTarget) {
    await answerByMouse(user, '魔法＆罠ゾーン 1');
    await answerByMouse(user, /^無垢なる者 メディウス/u);
  }
  await commitByMouse(user, '枝を作りました');
  await resolveChainByMouse(user);
  await user.click(button('魔法・罠をセットする'));
  await answerByMouse(user, /^魔法・罠（名前なし）/u);
  if (getLegend() !== '') await answerByMouse(user, '魔法＆罠ゾーン 1');
  await commitByMouse(user);
  // T1-S41/S42: 初手の魔法・罠のセットは、確かめた事実を添えて「自動判定未対応」と出す。
  expect(getActionTexts(getMoveCount() - 1)[0][1]).toBe('判定: 自動判定未対応');
  await user.click(button('着地点を記録する'));
  await writeBreakdown(user, set1);
}

// チェーンを解決する。最初から選んである答え（「適用した」）のまま進め、リンクごとに記録する。
async function resolveChainByMouse(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button('チェーンを解決する'));
  for (let step = 0; step < 20; step++) {
    const commit = screen.queryByRole('button', { name: 'この内容で記録する' });
    if (commit) {
      await commitByMouse(user);
      if (!document.querySelector('.MoveForm-step')) return;
      continue;
    }
    await user.click(button('次へ'));
  }
  throw new Error('チェーンを解決しきれません');
}

// 元の枝の最後に、手動処理で 1 枚ドローする手を足す。
async function extendWithManualDraw(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button('手動処理で記録する'));
  await answerByMouse(user, 'チェーンを作らない手順として記録する');
  await answerByMouse(user, /^神芸獄徒 ディアクトロス/u);
  await answerByMouse(user, '自分がドローする');
  await answerByMouse(user, '不明のままにする');
  await user.click(button('操作の入力を終える'));
  await user.type(screen.getByRole('textbox', { name: '何をしたか' }), '1 枚ドローしました。');
  await user.type(screen.getByRole('textbox', { name: '根拠' }), '試行の続きです。');
  await user.click(button('次へ'));
  // 引いた後に誘発効果の順を尋ねる。発動しない（選ばない）まま進める。
  await acceptByMouse(user, '発動する誘発効果を順に選んでください');
  await commitByMouse(user);
  expect(getMoveSummaries().at(-1)).toBe('1 枚ドローしました。');
}
