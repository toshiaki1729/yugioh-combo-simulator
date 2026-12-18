import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { createCardDb } from '../src/carddb';
import { BASELINE_BRANCH_ID, openBookBranch, startRouteSession } from '../src/moves';
import { createBookWorkspace } from '../src/ui/route/bookWorkspace';
import { idleForm } from '../src/ui/route/moveFormState';
import { createRouteWorkspace, hasRouteMoves } from '../src/ui/route/routeWorkspace';
import { valueOf } from './core/helpers/branchRoute';
import { buildMediusBaselineRoute } from './fixtures/routes/mediusBaseline';
import { buildZoodiacSuenRoute } from './fixtures/routes/zoodiacSuen';
import { catalog } from './fixtures/routes/zoodiacScenario';
import { fixtureCatalog } from './moves/bookMedius';
import { activateResponse, openFixtureBook } from './moves/windowForkScene';
import { ash, cardDb, createBookRoute, getTreeRows, openZoodiacBook, renderBookRoute, warned }
  from './routeBranchScene';
import { getMoveSummaries, getRoute, getRouteStatus, tabToField, tabUntil } from './routeScreen';

const ashBranch = '灰流うらら（十二獣モルモラットの①の効果に）';

it('starts an empty route book from a made opening and locks the opening once any branch has moves', () => {
  const fixture = buildZoodiacSuenRoute();
  const [deck] = fixture.decks;
  const [opening] = fixture.openings;
  const { state } = valueOf(startRouteSession(deck, opening, catalog, cardDb.getCard));
  const route = createRouteWorkspace({ deck, opening, state }, cardDb, { ok: true, value: catalog },
    warned);
  expect(route.book?.editor.ref.id).toBe(BASELINE_BRANCH_ID);
  expect(route.session).toBe(route.book?.editor.session);
  expect(route.book?.points).toEqual([]);
  expect(hasRouteMoves(route)).toBe(false);
  expect(hasRouteMoves(createBookRoute())).toBe(true);
});

it('renames a branch from its row and restores the derived name from a blank field', async () => {
  const user = userEvent.setup();
  renderBookRoute(createBookRoute(activateResponse(openZoodiacBook(), 'node:send', ash)));
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch} 入力中 開いています`]);
  await tabUntil(user, `名前を変える（${ashBranch}）`);
  await user.keyboard('{Enter}');
  const field = screen.getByRole('textbox', { name: '枝の名前' });
  expect(field).toHaveFocus();
  expect(field).toHaveValue(ashBranch);
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: `名前を変える（${ashBranch}）` })).toHaveFocus();

  await user.keyboard('{Enter}');
  await user.clear(screen.getByRole('textbox', { name: '枝の名前' }));
  await user.keyboard('別の応手{Enter}');
  expect(getRouteStatus()).toHaveTextContent('枝の名前を変えました');
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', '-別の応手 入力中 開いています']);
  expect(document.querySelector('.RouteSection-branch')).toHaveTextContent('別の応手');
  expect(screen.getByRole('button', { name: '名前を変える（別の応手）' })).toHaveFocus();

  await user.keyboard('{Enter}');
  await tabToField(user, '枝の名前');
  await user.clear(screen.getByRole('textbox', { name: '枝の名前' }));
  await user.keyboard('{Enter}');
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch} 入力中 開いています`]);
});

it('opens a branch that cannot be replayed as its recorded moves with the reason', async () => {
  const user = userEvent.setup();
  const branch = activateResponse(openZoodiacBook(), 'node:send', ash);
  const id = branch.session.nodes.at(-1)!.executable.id;
  const node = branch.book.nodes[id];
  const broken = { ...branch.book, nodes: { ...branch.book.nodes,
    [id]: { ...node, executable: { ...node.executable, lifecycle: { kind: 'broken' } } } } };
  const editor = valueOf(openBookBranch(broken as typeof branch.book, BASELINE_BRANCH_ID, catalog,
    cardDb.getCard));
  renderBookRoute(createBookRoute(editor));
  await tabUntil(user, `開く（${ashBranch}）`);
  await user.keyboard('{Enter}');
  const heading = document.querySelector('.RouteSection-branch');
  expect(heading).toHaveFocus();
  expect(heading).toHaveTextContent(ashBranch);
  expect(getRoute().getByText('この枝は再生できないため、記録した手順だけを表示しています。'))
    .toBeVisible();
  expect(getMoveSummaries().slice(-1)).toEqual(['灰流うららの①の効果を発動しました。']);
  expect(getRoute().queryByRole('heading', { name: '盤面' })).toBeNull();
  expect(getRoute().queryByRole('button', { name: /^相手の手札誘発を受ける枝を作る/ })).toBeNull();
  expect(getTreeRows()).toEqual(['無誘発ルート 停止', `-${ashBranch} 入力中 開いています`]);
  await tabUntil(user, '開く（無誘発ルート）');
  await user.keyboard('{Enter}');
  expect(getRoute().getByRole('heading', { name: '盤面' })).toBeVisible();
});

it('lists an undecidable warned hand trap with its reason in a disclosure and never as able', async () => {
  const user = userEvent.setup();
  const editor = openFixtureBook(buildMediusBaselineRoute(), fixtureCatalog);
  const empty = createCardDb({ version: 1, generatedAt: 'test', cards: [] });
  const book = createBookWorkspace(editor, { cardDb: empty, authored: fixtureCatalog,
    warned: [ash] });
  const setSpell = book.points.find(point => point.windowId === 'window:set-spell')!;
  expect(setSpell.cards[0].kind).toBe('undecidable');
  renderBookRoute({ session: book.editor.session, startProblem: '', form: idleForm, notice: '',
    landingProblem: '', focus: undefined, serial: 0, book });
  const rows = [...document.querySelectorAll('.ResponsePoint')];
  const row = rows[book.points.indexOf(setSpell)] as HTMLElement;
  expect(row).not.toHaveTextContent('この時点で撃てる誘発');
  const summary = within(row).getByText('確かめられない誘発');
  expect(summary.closest('details')).not.toHaveAttribute('open');
  expect(within(row).getByRole('button', { name: /^相手の手札誘発を受ける枝を作る（/ })).toBeVisible();
  // 折りたたみの見出しには Tab で届く。開閉はブラウザの details が行う（happy-dom は開かない）。
  await tabUntil(user, '確かめられない誘発');
  expect(summary).toHaveFocus();
  const reason = setSpell.cards[0].effects[0].reason;
  expect(within(row).getByText(`灰流うらら: ${reason}`, { exact: false })).toBeInTheDocument();
  // 効果の理由に含まれる、欠けた事実の同じ文は繰り返さない。
  expect(row.querySelector('.ResponsePoint-reasons li')!.textContent).toBe(`灰流うらら: ${reason}`);
  const marked = book.points.filter(point => point.marked).length;
  expect(rows.filter(item => item.textContent?.includes('この時点で撃てる誘発: 灰流うらら')))
    .toHaveLength(marked);
}, 10000);
