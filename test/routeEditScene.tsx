import { render } from '@testing-library/react';
import { useState } from 'react';
import type { CardDb } from '../src/ui/cards/useCardDb';
import { startOpening, type Catalog, type DeckVersion } from '../src/core';
import {
  BASELINE_BRANCH_ID, createRouteBook, openBookBranch, prepareActionEdit, publishActionEdit,
  recordBookLanding, startActionEdit, startBookFork, type BookEditor, type RouteBook,
} from '../src/moves';
import { updateBookSession } from '../src/moves/bookEditor';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import { idleForm } from '../src/ui/route/moveFormState';
import { RouteSection } from '../src/ui/route/RouteSection';
import { reduceRoute, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from './fixtures/routes/zoodiacSuen';
import { catalog as fixtureCatalog, deck, ram, rat } from './fixtures/routes/zoodiacScenario';
import { catalog as artmageCatalog } from './core/helpers/artmageScene';
import { academy, burnish, medius } from './fixtures/routes/artmageScenario';
import { clause, definition } from './moves/draftScene';
import { reproduceZoodiac } from './moves/reproduceZoodiac';
import { instance, play } from './moves/routeChoices';
import { db, scene } from './moves/scene';
import { activateResponse, playBook } from './moves/windowForkScene';
import { cardDb as branchCardDb } from './routeBranchScene';

// 訂正・挿入・版・確かめ直しの画面テストで共有する盤面。S20 の絢嵐十二獣のデッキに、モルモラットの①で
// 墓地へ送れる 2 枚目の十二獣と、手札の魔法・罠を足す（actionEditS20.test.ts と同じ形）。

export const synthetic = 91001;
export const spell = 90002;
export const trap = 90003;

/** S20 のデッキで使う定義。検証用の十二獣はラムと同じ定義で名前だけ違う。 */
export const s20Catalog: Catalog = { ...fixtureCatalog, cards: [...fixtureCatalog.cards,
  { ...fixtureCatalog.cards.find(row => row.konamiId === ram)!, konamiId: synthetic,
    name: '検証用の十二獣' },
  ...scene().catalog.cards.filter(row => [spell, trap].includes(row.konamiId))] };

if (deck.registration !== 'partial') throw Error('Expected the partial Zoodiac fixture deck');
const s20Deck: DeckVersion = { ...deck, entries: { ...deck.entries,
  main: [...deck.entries.main, ...[synthetic, spell, trap].map(konamiId =>
    ({ konamiId, copies: 1, certainty: 'exact' as const }))] } };
const { opening } = valueOf(startOpening(s20Deck, { id: 's20', method: 'specified', hand: [
  ...[rat, spell, trap].map(konamiId =>
    ({ card: { kind: 'card' as const, konamiId }, use: 'available' as const })),
  ...Array.from({ length: 2 }, () =>
    ({ card: { kind: 'unregistered' as const }, use: 'reserved' as const }))] }));

const set = { kind: 'procedure', procedure: 'spellTrapSet' } as const;
const resolution = { kind: 'resolution' } as const;

function openS20(book: RouteBook, id = BASELINE_BRANCH_ID) {
  return valueOf(openBookBranch(book, id, s20Catalog, () => undefined));
}

/** S12 の無誘発ルートを着地点まで記録した正本。 */
export function makeS20Baseline() {
  const empty = openS20(valueOf(createRouteBook(s20Deck, opening, s20Catalog)));
  const route = reproduceZoodiac({ ...buildZoodiacSuenRoute(), decks: [s20Deck],
    openings: [opening] }, 2, s20Catalog);
  return valueOf(recordBookLanding(updateBookSession(empty, route)));
}

// ブルホーンの②にうららで応え、チェーンを解決し、手札の罠をセットした枝。
function replyAtBroadbull(book: RouteBook, baseline: BookEditor) {
  const window = baseline.session.actions[7].nodeIds.at(-1)!;
  let editor = activateResponse(openS20(book), window, 12950);
  editor = playBook(playBook(editor, resolution), resolution);
  return playBook(editor, set, { source: instance(editor.session, trap), slot: 1 });
}

/** S20: ブルホーンの②の時点から、うららで応えた枝を 2 本作った正本。無誘発ルートを開く。 */
export function makeS20Book() {
  const baseline = makeS20Baseline();
  const first = replyAtBroadbull(baseline.book, baseline);
  const second = replyAtBroadbull(first.book, baseline);
  return openS20(second.book);
}

/** 正本を持つ展開の入力を描く。描いた後の状態をテストから読めるようにする。 */
export function renderEdit(editor: BookEditor, authored: Catalog = s20Catalog,
  cardDb: CardDb = branchCardDb) {
  const book = createBookWorkspace(editor, { cardDb, authored, warned: [] });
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
    return <RouteSection route={route} dispatch={dispatch} />;
  }
  render(<Harness />);
  return latest;
}

/** 手順の一覧で「確かめ直しが必要」を付けた操作の数。 */
export function countReviewMarks() {
  return document.querySelectorAll('.MoveList .MoveList-review').length;
}

/** 記録する前に出す、直す枝・残す枝の一覧（見出しと名前）。 */
export function getEditPreview() {
  return [...document.querySelectorAll('.MoveForm-step .EditBranchLists-group')]
    .map(group => [...group.querySelectorAll('h4, li')].map(row => row.textContent));
}

/** 確定した後に出す、直した枝の一覧（見出しと名前）。 */
export function getEditResult() {
  const result = document.querySelector('.EditBranchLists-result');
  return result ? [...result.querySelectorAll('p, h4, li')].map(row => row.textContent) : [];
}


const small = scene();
const [smallMonster,, smallSpell, smallTrap] = small.opening.hand.map(row => row.card.instanceId);
const normal = { kind: 'procedure', procedure: 'normal' } as const;

function openSmall(book: RouteBook, id = BASELINE_BRANCH_ID) {
  return valueOf(openBookBranch(book, id, small.catalog, small.getCard));
}

function forkAtTip(editor: BookEditor) {
  const { state, nodes } = editor.session;
  return valueOf(startBookFork(editor.book, editor.ref.id, { kind: 'window',
    nodeId: nodes.at(-1)!.executable.id, windowId: state.window!.id }, small.catalog,
    small.getCard));
}

/** 小さなデッキの無誘発ルート（下級を通常召喚）と、その後に魔法・罠を順にセットした枝。枝を開く。 */
export function makeSetBranch() {
  const empty = openSmall(valueOf(createRouteBook(small.deck, small.opening, small.catalog)));
  const baseline = valueOf(recordBookLanding(playBook(empty, normal,
    { source: smallMonster, slot: 0 })));
  const first = playBook(forkAtTip(baseline), set, { source: smallSpell, slot: 0 });
  return valueOf(recordBookLanding(playBook(first, set, { source: smallTrap, slot: 1 })));
}

/**
 * 分岐点までの手が止まった枝。無誘発ルートは下級の通常召喚と魔法のセット、枝はその後の罠のセット。
 * 最初の操作を魔法のセットに直したため、2 手目（枝が分かれた操作）が成り立たない。枝を開く。
 */
export function makeBlockedBeforeFork() {
  const empty = openSmall(valueOf(createRouteBook(small.deck, small.opening, small.catalog)));
  const summoned = playBook(empty, normal, { source: smallMonster, slot: 0 });
  const baseline = playBook(summoned, set, { source: smallSpell, slot: 0 });
  const child = playBook(forkAtTip(baseline), set, { source: smallTrap, slot: 1 });
  const edit = valueOf(startActionEdit(openSmall(child.book), 0, 'replace'));
  const preview = valueOf(prepareActionEdit(edit, play(edit.session, set,
    { source: smallSpell, slot: 0 })));
  return openSmall(valueOf(publishActionEdit(child.book, preview)), child.ref.id);
}

/** 小さなデッキの画面テストに使う定義とカードデータ。 */
export const smallSources = { authored: small.catalog, cardDb: db };

/** フィールド魔法の置き換えの画面テストに使う、学都 2 枚の初手と、相手が発動を無効にする下級。 */
export function makeFieldSpellRoute() {
  const base = scene([academy, academy, burnish, medius, 90001]);
  const negation = definition([clause('negate', { kind: 'negateActivation', link: 'respondedLink' },
    { phase: 'resolution', evidenceId: artmageCatalog.evidence[0].id })],
  { timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const catalog: Catalog = { ...artmageCatalog, cards: [...artmageCatalog.cards,
    { ...base.catalog.cards.find(card => card.konamiId === 90001)!, effects: [negation] }] };
  const book = valueOf(createRouteBook(base.deck, base.opening, catalog));
  const editor = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, base.getCard));
  return { editor, catalog };
}

/** 学都を発動して処理する。source は何枚目の学都か。 */
export function activateAcademy(editor: BookEditor, copy: number) {
  const source = instance(editor.session, academy, copy);
  const active = playBook(editor, { kind: 'activation', source }, {
    effect: 'activate-field-spell', cards: { 'check-face-up-activation': source } });
  return { active, opener: active.session.nodes.at(-1)!.executable.id };
}

export { academy };
