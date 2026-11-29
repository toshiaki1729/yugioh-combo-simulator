import { render } from '@testing-library/react';
import { useCallback, useMemo, useState } from 'react';
import { createCardDb } from '../src/carddb';
import { DeckWarnings } from '../src/ui/deck/DeckWarnings';
import { useDeckWarnings } from '../src/ui/deck/useDeckWarnings';
import {
  getDeckWarnings, initialWarningWorkspace, reduceWarnings, type WarningAction, type WarningWorkspace,
} from '../src/ui/deck/warningWorkspace';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteAction, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { BASELINE_BRANCH_ID, openBookBranch } from '../src/moves';
import { valueOf } from './core/helpers/branchRoute';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { activateResponse } from './moves/windowForkScene';
import { ash, cardDb as routeCardDb, createBookRoute, impermanence, openZoodiacBook, veiler }
  from './routeBranchScene';

// 警戒する誘発の設定（デッキの登録の欄）と、枝を持つ絢嵐十二獣の展開を、DeckWorkspace と同じ
// useDeckWarnings でつないで描く。

export const ogre = 11708;

/** 設定の欄の「誘発を追加する」で探す、誘発 4 枚だけのカードデータ。 */
export const warningCardDb = createCardDb({ version: 1, generatedAt: 'test', cards: [
  { konamiId: ash, kinds: ['monster'], name: '灰流うらら' },
  { konamiId: impermanence, kinds: ['trap'], name: '無限泡影' },
  { konamiId: veiler, kinds: ['monster'], name: 'エフェクト・ヴェーラー' },
  { konamiId: ogre, kinds: ['monster'], name: '幽鬼うさぎ' },
] });

function applyAll(workspace: WarningWorkspace, actions: readonly WarningAction[]) {
  return actions.reduce((current, action) => {
    const changed = reduceWarnings(current, action);
    if (!changed.ok) throw Error(changed.problem);
    return changed.value;
  }, workspace);
}

/** 「MD ランクマッチ」（うらら・泡影・ヴェーラー）を、このデッキと別のデッキで選んだ設定。 */
export function createRankedWarnings(deckId: string) {
  return applyAll(initialWarningWorkspace, [
    { type: 'createEnvironment', deckId, id: 'md', name: 'MD ランクマッチ' },
    ...[ash, impermanence, veiler].map(konamiId =>
      ({ type: 'setEnvironmentCard', id: 'md', konamiId, isWarned: true }) as const),
    { type: 'selectEnvironment', deckId: 'other-deck', id: 'md' },
  ]);
}

/** 無誘発ルートのモルモラットの①に、うららの枝を 1 本作ってから、無誘発ルートを開く。 */
export function openBookWithBranch() {
  const baseline = openZoodiacBook();
  const branched = activateResponse(baseline, 'node:send', ash);
  return valueOf(openBookBranch(branched.book, BASELINE_BRANCH_ID, catalog,
    routeCardDb.getCard));
}

/** 描いた後の設定と展開を、テストから読めるようにする。 */
export function renderWarningsAndRoute(editor = openBookWithBranch()) {
  const deckId = editor.book.deck.deckId;
  const initialWarnings = createRankedWarnings(deckId);
  const initialRoute: RouteWorkspace = createBookRoute(editor, getDeckWarnings(initialWarnings,
    deckId));
  const latest = { route: initialRoute, warnings: initialWarnings, deckId };
  function Harness() {
    const [warnings, setWarnings] = useState(initialWarnings);
    const [route, setRoute] = useState(initialRoute);
    latest.route = route;
    latest.warnings = warnings;
    const updateRoute = useCallback((action: RouteAction) =>
      setRoute(current => reduceRoute(current, action)), []);
    const binding = useMemo(() => ({ workspace: warnings, onChange: setWarnings,
      createEnvironmentId: () => 'created' }), [warnings]);
    const props = useDeckWarnings(binding, deckId, updateRoute)!;
    return (
      <>
        <DeckWarnings {...props} load={{ status: 'ready', cardDb: warningCardDb }}
          authored={{ ok: true, value: catalog }} />
        <RouteSection route={route} dispatch={updateRoute} />
      </>
    );
  }
  render(<Harness />);
  return latest;
}
