import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { startOpening, type DeckVersion } from '../src/core';
import { startRouteSession, type DraftQuestion, type RouteSession } from '../src/moves';
import { QuestionOptions } from '../src/ui/route/QuestionOptions';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { clause, definition, deck as fromDeck, withEffects } from './moves/draftScene';
import { catalog, db, scene } from './moves/scene';
import {
  acceptWithKeyboard, answerWithKeyboard, button, getChainRows, getLegend, getMoveSummaries,
  getPreviewAdded, getPreviewSummaries, getProblem, getRoute, getRouteStatus, getZoneRows,
  tabUntil,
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

// 下級の①は 1 枚ドローし、②は①にチェーンして 500 LP を払う。
const draw = definition([clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })]);
const pay = definition([clause('pay', { kind: 'payLifePoints', amount: 500 },
  { phase: 'resolution' })], { effectKey: 'answer', printedLabel: '②',
  timing: { phases: ['main1'], opportunity: 'linkResponse' } });

it('chains a second own effect and resolves the links newest first by keyboard', async () => {
  const user = userEvent.setup();
  render(<Harness session={withEffects(scene(), draw, pay)} />);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('効果を発動するカードを選んでください');
  await answerWithKeyboard(user, label => label === '下級手札・1 枚目');
  await answerWithKeyboard(user, '下級の①の効果');
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual(['チェーン 1: 下級の①の効果']);
  expect(button('チェーンを解決する')).toHaveFocus();
  await tabUntil(user, 'チェーンして発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, label => label === '下級手札・2 枚目');
  await answerWithKeyboard(user, '下級の②の効果');
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual(['チェーン 1: 下級の①の効果', 'チェーン 2: 下級の②の効果']);

  await user.keyboard('{Enter}');
  expect(getRoute().getByText('チェーン 2: 下級の②の効果を解決します')).toBeVisible();
  expect(getLegend()).toBe('この処理の結果を選んでください');
  expect(getRoute().getByText('500 LP を払う')).toBeVisible();
  await acceptWithKeyboard(user);
  expect(getPreviewSummaries()).toEqual(['下級の②の効果を解決しました。']);
  expect(getPreviewAdded()).toEqual(['両者とも応答しませんでした。']);
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
  expect(getChainRows()).toEqual(['チェーン 1: 下級の①の効果', 'チェーン 2: 下級の②の効果解決済み']);
  expect(getRoute().getByText('チェーン 1: 下級の①の効果を解決します')).toBeVisible();
  expect(getRoute().getByRole('radio', { name: '適用した' })).toHaveFocus();

  await acceptWithKeyboard(user);
  expect(getLegend()).toBe('引いたカードの記録方法を選んでください');
  await answerWithKeyboard(user, '不明のままにする');
  expect(getPreviewAdded()).toEqual(['チェーンの処理が終わりました。']);
  await user.keyboard('{Enter}');
  expect(getChainRows()).toEqual([]);
  expect(button('通常召喚・セットする')).toHaveFocus();
  expect(getZoneRows('手札')).toContain('不明なカード');
  expect(getMoveSummaries()).toEqual(['下級の①の効果を発動しました。', '下級の②の効果を発動しました。',
    '下級の②の効果を解決しました。', '下級の①の効果を解決しました。']);
});

// メイン 40 枚のうち、下級 3 枚と魔法 1 枚だけを登録した部分登録のデッキ。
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

it('stops a search for an unregistered card with the reason and keeps the activation', async () => {
  const user = userEvent.setup();
  render(<Harness session={withEffects(partialScene(), search)} />);
  await user.click(button('効果を発動する'));
  await user.click(screen.getByRole('radio', { name: /^下級/u }));
  await user.click(button('次へ'));
  await user.click(screen.getByRole('radio', { name: '下級の①の効果' }));
  await user.click(button('次へ'));
  await user.click(button('この内容で記録する'));
  await user.click(button('チェーンを解決する'));
  await user.click(button('次へ'));
  expect(getLegend()).toBe('デッキから手札に加えるカードを選んでください');
  await user.type(getRoute().getByRole('searchbox', { name: 'カード名で探す' }), '上級');
  await user.click(screen.getByRole('radio', { name: '上級' }));
  await user.click(button('次へ'));
  // 情報が足りずに止めたことを、判定の語「情報不足」で先に示し、理由と登録の案内を続ける。
  expect(getProblem()).toContain('情報不足: 「上級」がデッキに何枚残っているか分かりません。');
  expect(getProblem()).toContain('「その他」');
  expect(getProblem()).toContain('名前を指定すると判定できます。');
  expect(getProblem()).toContain('サーチでデッキの「その他」の名前を仮定できる場合があります。');
  expect(getProblem()).not.toContain('instance:');
  expect(getProblem()).toContain('このカードをデッキに登録すると、サーチできます。');
  expect(screen.getByRole('radio', { name: '上級' })).toBeChecked();
  expect(getMoveSummaries()).toEqual(['下級の①の効果を発動しました。']);
  expect(getChainRows()).toEqual(['チェーン 1: 下級の①の効果']);

  await user.click(screen.getByRole('radio', { name: /^魔法/u }));
  await user.click(button('次へ'));
  expect(getPreviewSummaries()).toEqual(['魔法を手札に加えました。']);
  await user.click(button('この内容で記録する'));
  expect(getZoneRows('手札')).toContain('魔法');
});

it('lists the trigger effects in the order the user checks them', async () => {
  const user = userEvent.setup();
  const trigger = definition([], { timing: { phases: ['main1'], opportunity: 'trigger' } });
  render(<Harness session={withEffects(scene(), trigger, { ...trigger, konamiId: 90002 })} />);
  await user.click(button('通常召喚・セットする'));
  await user.click(screen.getByRole('radio', { name: '通常召喚する' }));
  await user.click(button('次へ'));
  await user.click(screen.getAllByRole('radio', { name: /^下級/u })[0]);
  await user.click(button('次へ'));
  await user.click(screen.getByRole('radio', { name: 'モンスターゾーン 1' }));
  await user.click(button('次へ'));
  expect(getLegend()).toBe('発動する誘発効果を順に選んでください');
  expect(getRoute().getByText('何も選ばなければ、誘発効果は発動しません。')).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: /^魔法/u })).toBeNull();
  await user.click(screen.getByRole('checkbox', { name: 'ほかのカードの誘発効果も選ぶ' }));
  await user.click(button('次へ'));
  const boxes = screen.getAllByRole('checkbox');
  const summoned = boxes[0];
  const spell = boxes.find(box => box.closest('label')!.textContent!.startsWith('魔法'))!;
  expect(summoned.closest('label')).toHaveTextContent('下級の①の効果モンスターゾーン 1');
  await user.click(spell);
  await user.click(summoned);
  expect(spell.closest('label')).toHaveTextContent('1 番目');
  expect(summoned.closest('label')).toHaveTextContent('2 番目');
  await user.click(spell);
  await user.click(spell);
  expect(summoned.closest('label')).toHaveTextContent('1 番目');
  expect(spell.closest('label')).toHaveTextContent('2 番目');
  await user.click(button('次へ'));
  await user.click(button('この内容で記録する'));
  const triggers = getRoute().getByRole('heading', { name: '発動を待っている誘発効果' })
    .nextElementSibling!;
  expect([...triggers.querySelectorAll('li')].map(row => row.textContent))
    .toEqual(['下級の①の効果', '魔法の①の効果']);
  expect(getRoute().queryByRole('button', { name: '通常召喚・セットする' })).toBeNull();
  await user.click(button('効果を発動する'));
  await user.click(button('この内容で記録する'));
  expect(getChainRows()).toEqual(['チェーン 1: 下級の①の効果', '魔法の①の効果']);
});

it('offers 選ばない for an optional auxiliary check and shows what the check covers', async () => {
  const user = userEvent.setup();
  const actions: unknown[] = [];
  const notice = '召喚するカードの条件を確認する場合は、使う定義を選んでください';
  const card = { instanceId: 'instance:fusion', location: { zone: 'extra', player: 'self',
    face: 'down' } } as const;
  const question: DraftQuestion = { kind: 'auxiliaryEffect', minimum: 0, maximum: 1, notice,
    candidates: [{ id: 'check', card, label: '融合体', effect: { konamiId: 90103,
      effectKey: 'materials', revision: '1', printedLabel: null, domain: 'procedure' },
    description: [{ action: 'manual', sourceText: '「A」＋「B」' }] }] };
  render(<QuestionOptions question={question} selection={[]} searchText=""
    context={{ phase: 'resolution', clause: undefined, getName: () => undefined, canGroup: false }}
    dispatch={action => actions.push(action)} />);
  const group = screen.getByRole('group', { name: notice });
  expect(screen.getAllByText(notice)).toHaveLength(1);
  expect(within(group).getByRole('radio', { name: '選ばない' })).toBeChecked();
  const check = within(group).getByRole('radio', { name: /^融合体の効果/u });
  expect(check.closest('label')).toHaveTextContent('エクストラデッキ・裏側・「A」＋「B」');
  await user.click(check);
  expect(actions).toEqual([{ type: 'select', ids: ['check'] }]);
});
