import { render, screen } from '@testing-library/react';
import { useState } from 'react';
import { createCardDb } from '../src/carddb';
import { idleForm } from '../src/ui/route/moveFormState';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { branchKey } from '../src/core';
import { BASELINE_BRANCH_ID, openBookBranch, type BookEditor } from '../src/moves';
import { valueOf } from './core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from './fixtures/routes/zoodiacSuen';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { openFixtureBook } from './moves/windowForkScene';

// 枝の画面テストで共有する、S12 の絢嵐十二獣の無誘発ルートと小さなカードデータ。

export const ash = 12950;
export const impermanence = 13631;
export const veiler = 8933;
/** 増殖するＧの代わりに使う、効果の定義がないテスト用のモンスター。 */
export const maxx = 90021;

export const cardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [
  { konamiId: veiler, kinds: ['monster'], name: 'エフェクト・ヴェーラー' },
  { konamiId: maxx, kinds: ['monster'], name: '増殖するＧ' },
] });

/** 警戒する誘発の設定の画面（T57）の代わりに、うらら・泡影・ヴェーラーを警戒する。 */
export const warned = [ash, impermanence, veiler];

// 取り込んだ着地点の比較元は、フィクスチャの元の枝の ID を指す。正本の無誘発ルートを指すように直す。
export function openZoodiacBook(): BookEditor {
  const { book } = openFixtureBook(buildZoodiacSuenRoute(), catalog, cardDb.getCard);
  const key = branchKey({ id: BASELINE_BRANCH_ID, revision: book.heads[BASELINE_BRANCH_ID] });
  const revision = book.revisions[key];
  const landing = revision.landing && { ...revision.landing,
    baseline: { ...revision.landing.baseline!, id: BASELINE_BRANCH_ID } };
  const fixed = { ...book, revisions: { ...book.revisions, [key]: { ...revision, landing } } };
  return valueOf(openBookBranch(fixed, BASELINE_BRANCH_ID, catalog, cardDb.getCard));
}

/** 正本を持つ展開の入力だけを描く。 */
export function createBookRoute(editor = openZoodiacBook(), warnedCardIds = warned):
  RouteWorkspace {
  const book = createBookWorkspace(editor, { cardDb, authored: catalog, warned: warnedCardIds });
  return { session: book.editor.session, startProblem: '', form: idleForm, notice: '',
    landingProblem: '', focus: undefined, serial: 0, searchCards: cardDb.search, book };
}

/** 描いた後の状態をテストから読めるようにする。 */
export function renderBookRoute(initial = createBookRoute()) {
  const latest = { current: initial };
  function Harness() {
    const [route, setRoute] = useState(initial);
    latest.current = route;
    function dispatch(action: Parameters<typeof reduceRoute>[1]) {
      setRoute(current => reduceRoute(current, action));
    }
    return <RouteSection route={route} dispatch={dispatch} />;
  }
  render(<Harness />);
  return latest;
}

/** 枝の一覧の行の文字列（名前・状態）。字下げの段は先頭の「-」の数で表す。 */
export function getTreeRows() {
  const list = screen.getByRole('heading', { name: '枝', level: 3 }).nextElementSibling!;
  return [...list.querySelectorAll('.BranchTree-row')].map(row => {
    let depth = 0;
    for (let parent = row.closest('ul'); parent && parent !== list; ) {
      depth++;
      parent = parent.parentElement!.closest('ul');
    }
    const texts = [...row.querySelectorAll('.BranchTree-name, .BranchTree-status')]
      .map(span => span.textContent);
    return '-'.repeat(depth) + texts.join(' ');
  });
}
