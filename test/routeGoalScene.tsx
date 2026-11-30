import { render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { createCardDb } from '../src/carddb';
import { branchKey, type Catalog } from '../src/core';
import { BASELINE_BRANCH_ID, openBookBranch, recordBookLanding, type BookEditor }
  from '../src/moves';
import type { CardDb } from '../src/ui/cards/useCardDb';
import { GoalSection } from '../src/ui/goals/GoalSection';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { maxx, openZoodiacBook, veiler, warned } from './routeBranchScene';

// 目標と比較の画面テストで共有する盤面。S12 の絢嵐十二獣の無誘発ルートを、取り込んだときの停止の
// 注記を除いて着地点まで記録し直し、目標の候補を名前で探せるように十二獣のカードもカードデータに入れる。

/** 十二獣のカードと、警戒する誘発のカードを名前で探せるカードデータ。 */
export const goalCardDb: CardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [
  ...catalog.cards.map(card => ({ konamiId: card.konamiId, name: card.name,
    kinds: [card.attributes.kinds?.[0] ?? 'monster'] as ['monster'] })),
  { konamiId: veiler, kinds: ['monster'], name: 'エフェクト・ヴェーラー' },
  { konamiId: maxx, kinds: ['monster'], name: '増殖するＧ' },
] });

/** 取り込んだ例の停止の理由を除き、無誘発ルートの着地点を記録し直した正本。無誘発ルートを開く。 */
export function openLandedZoodiac(): BookEditor {
  const { book } = openZoodiacBook();
  const key = branchKey({ id: BASELINE_BRANCH_ID, revision: book.heads[BASELINE_BRANCH_ID] });
  const revision = book.revisions[key];
  const notes = revision.branch.notes && { unresolved: revision.branch.notes.unresolved,
    interruptionDetails: revision.branch.notes.interruptionDetails };
  const cleaned = { ...book, revisions: { ...book.revisions, [key]: { ...revision,
    branch: { ...revision.branch, notes }, landing: undefined } } };
  const opened = valueOf(openBookBranch(cleaned, BASELINE_BRANCH_ID, catalog, goalCardDb.getCard));
  return valueOf(recordBookLanding(opened));
}

/** 正本を持つ展開の入力と、目標と比較の欄を、同じ状態で描く。描いた後の状態を読めるようにする。 */
export function renderGoalScreen(editor: BookEditor = openLandedZoodiac(),
  authored: Catalog = catalog, cardDb: CardDb = goalCardDb, warnedCards = warned) {
  const book = createBookWorkspace(editor, { cardDb, authored, warned: warnedCards });
  const initial: RouteWorkspace = { session: book.editor.session, startProblem: '',
    form: idleForm, notice: '', landingProblem: '', focus: undefined, serial: 0,
    searchCards: cardDb.search, book };
  const latest = { current: initial };
  function Harness() {
    const [route, setRoute] = useState(initial);
    latest.current = route;
    function dispatch(action: Parameters<typeof reduceRoute>[1]) {
      setRoute(current => reduceRoute(current, action));
    }
    return (
      <>
        <RouteSection route={route} dispatch={dispatch} />
        <GoalSection route={route} dispatch={dispatch} />
      </>
    );
  }
  render(<Harness />);
  return latest;
}

/** 目標と比較の欄。 */
export function getGoalSection() {
  return within(screen.getByRole('region', { name: '目標と比較' }));
}

/** 枝の一覧の行の、目標の結果と印。 */
export function getTreeGoals() {
  return [...document.querySelectorAll('.BranchTree-row')].map(row =>
    [...row.querySelectorAll('.BranchTree-name, .BranchTree-goal, .BranchTree-mark')]
      .map(span => span.textContent).join(' '));
}

/** 比較の見出しの順。 */
export function getComparisonHeadings() {
  return [...document.querySelectorAll('.Comparison-block > h5')].map(row => row.textContent);
}
