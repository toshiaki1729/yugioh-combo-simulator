import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import App from '../../src/App';
import { readLibrary, recordKey } from '../../src/library';
import { getBookRevision, readBookOutcome, recordBookLanding, startBookFork } from '../../src/moves';
import { editorMessages } from '../../src/ui/editorMessages';
import { viewerMessages as words } from '../../src/ui/viewer/viewerMessages';
import { valueOf } from '../core/helpers/branchRoute';
import { ash, ogre } from '../fixtures/trials/trialBook';
import { makeAnnotatedMedius } from '../library/medius';
import { makeSheratanRoute } from '../library/sheratanRoute';
import { scene } from '../moves/scene';
import { complete, fromSession, manual, pay } from '../moves/selectionScene';
import { tabUntil } from '../routeScreen';
import { getComparisonNotes } from '../trialScreenScene';
import {
  encodeRoute, expectHeading, mountApp, press, readMoveTexts, seedGuest, watchStore,
} from './viewerScene';

const incomplete = '記録の一部を読み取れないため、読み取れた内容だけを表示しています。';
const ogreBranch = '枝（3 本目）';

async function openBranch(user: ReturnType<typeof userEvent.setup>, name: string) {
  await press(user, words.openDeckLabel('試験用'));
  await expectHeading('試験用');
  await press(user, 'ルートを開く（展開）');
  await expectHeading('展開');
  await press(user, `開く（${name}）`);
  await expectHeading(name);
}

it('walks deck list → deck → route → branch by keyboard and shows the recorded branch', async () => {
  const { book, catalog, children } = makeAnnotatedMedius();
  const broken = recordKey('deck', 'broken');
  const records = { ...encodeRoute(book, catalog, [ash, ogre]), [broken]: '{' };
  const { store, calls } = watchStore();
  await seedGuest(store, records);
  calls.mockClear();
  const user = userEvent.setup();
  mountApp({ store, catalog });
  expect(await screen.findByText(editorMessages.localOnly)).toBeVisible();
  expect(screen.getByRole('heading', { level: 2, name: words.deckListHeading })).toBeVisible();
  // 読めないデッキの記録は理由を出し、ほかのデッキは開ける。
  expect(screen.getByText(readLibrary(records).problems[0].reason)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();

  await press(user, words.openDeckLabel('試験用'));
  await expectHeading('試験用');
  expect(screen.getByText(/^初手: /u)).toBeVisible();
  expect(screen.getByText('無誘発ルート: どの段階にも届きませんでした')).toBeVisible();
  await press(user, 'ルートを開く（展開）');
  await expectHeading('展開');
  const tree = screen.getByRole('heading', { level: 3, name: '枝' }).parentElement!;
  const ogreRow = within(tree).getByText(ogreBranch).parentElement!;
  expect(ogreRow).toHaveTextContent('着地点');
  expect(ogreRow).toHaveTextContent('マスカン候補');
  expect(within(tree).getByText(`${'枝（1 本目）'}`).parentElement).toHaveTextContent('妥協に届きました');

  await press(user, `開く（${ogreBranch}）`);
  await expectHeading(ogreBranch);
  expect(screen.getByText(words.status('着地点'))).toBeVisible();
  const moves = document.querySelector('.MoveList-actions')!;
  expect(moves.tagName).toBe('OL');
  const texts = readMoveTexts();
  expect(texts.at(-1)).toContain('手動処理・仮定:「その他」の 1 枚が灰流うらら・手動処理を含む');
  expect(texts.some(text => text?.includes('判定: 合法'))).toBe(true);
  expect(document.querySelector('.ResponsePoint-able')).toHaveTextContent(/^この時点で撃てる誘発: /u);
  expect(screen.getByText(`マスカン候補: ${ogreBranch}`)).toBeVisible();
  const outcome = readBookOutcome(book, valueOf(getBookRevision(book, children[2].id)));
  const breakdown = [...document.querySelectorAll('.GoalNotes-text')]
    .find(row => row.textContent === outcome.breakdown);
  expect(breakdown).toBeDefined();
  const draws = screen.getByRole('heading', { name: '相手に与えたドロー' }).parentElement!;
  expect(draws).toHaveTextContent('1 枚');
  expect(screen.getAllByText('どの段階にも届きませんでした').length).toBeGreaterThan(0);

  await press(user, `無誘発ルートと比べる（${ogreBranch}）`);
  expect(screen.getByRole('heading', { level: 4, name: `${ogreBranch}と無誘発ルートの比較` }))
    .toHaveFocus();
  expect(getComparisonNotes()).toContain('比較対象の枝: 無誘発ルート（版 1）');
  expect(getComparisonNotes()).not.toContain(incomplete);
  await press(user, '比較を閉じる');
  expect(screen.getByRole('button', { name: `無誘発ルートと比べる（${ogreBranch}）` })).toHaveFocus();

  await press(user, words.rejudge);
  const result = screen.getByRole('heading', { name: words.rejudgeHeading }).parentElement!;
  expect(within(result).getByRole('list').parentElement).toHaveFocus();
  expect(within(result).getAllByRole('listitem').map(row => row.textContent)).toEqual([words.noChanges]);
  expect(readMoveTexts()).toEqual(texts);

  await press(user, words.toBranches);
  await expectHeading('展開');
  await press(user, words.toRoutes);
  await expectHeading('試験用');
  await press(user, words.toDecks);
  await expectHeading(words.deckListHeading);
  expect(calls).not.toHaveBeenCalled();
}, 30_000);

it('shows only the no-changes result when rejudging the saved Sheratan route by keyboard', async () => {
  const { book, session: { catalog } } = makeSheratanRoute();
  const { store, calls } = watchStore();
  await seedGuest(store, encodeRoute(book, catalog));
  calls.mockClear();
  const user = userEvent.setup();
  mountApp({ store, catalog });
  await openBranch(user, '無誘発ルート');
  const moves = readMoveTexts();
  expect(moves[2]).toContain('セイクリッド・シェラタンを手札に加えました。');
  await press(user, words.rejudge);
  const result = screen.getByRole('region', { name: words.rejudgeHeading });
  expect(within(result).getAllByRole('listitem').map(row => row.textContent))
    .toEqual(['今の判定で変わる手はありません']);
  expect(within(result).getByRole('list').parentElement).toHaveFocus();
  expect(readMoveTexts()).toEqual(moves);
  expect(calls).not.toHaveBeenCalled();
});

it('shows recorded moves and the landing of a branch that cannot replay on a damaged route',
  async () => {
    const { book, catalog, children } = makeAnnotatedMedius();
    const records = encodeRoute(book, catalog, [ash]);
    const row = valueOf(getBookRevision(book, children[2].id));
    const key = recordKey('node', 'route', row.branch.tip!);
    const node = JSON.parse(records[key]);
    node.value.executable = null;
    const { store, calls } = watchStore();
    await seedGuest(store, { ...records, [key]: JSON.stringify(node) });
    calls.mockClear();
    const user = userEvent.setup();
    mountApp({ store, catalog });
    await press(user, words.openDeckLabel('試験用'));
    expect(await screen.findByText('読み取り専用（記録の一部を読み取れません）')).toBeVisible();
    await press(user, 'ルートを開く（展開）');
    await expectHeading('展開');
    expect(document.querySelector('.Viewer-level > .MoveForm-problem')).not.toBeNull();

    await press(user, `開く（${ogreBranch}）`);
    await expectHeading(ogreBranch);
    expect(screen.getByText('この枝は再生できないため、記録した手順だけを表示しています。'))
      .toBeVisible();
    expect(readMoveTexts().at(-1)).toContain('灰流うららを手札に加えました。');
    // 再生できない枝でも、記録した印は残り、撃てるとは示さない。
    expect(screen.getByText(`マスカン候補: ${ogreBranch}`)).toBeVisible();
    expect(document.querySelector('.ResponsePoint-able')).toBeNull();
    expect(screen.getByRole('heading', { name: '着地点' })).toBeVisible();
    await press(user, `無誘発ルートと比べる（${ogreBranch}）`);
    expect(getComparisonNotes()).toContain(incomplete);
    expect(getComparisonNotes()).toContain('比較対象の枝: 無誘発ルート（版 1）');

    await press(user, words.toBranches);
    await press(user, '開く（枝（1 本目））');
    await expectHeading('枝（1 本目）');
    expect(screen.queryByText('この枝は再生できないため、記録した手順だけを表示しています。'))
      .toBeNull();
    expect(document.querySelector('.ResponsePoint-able')).toHaveTextContent('灰流うらら');
    await press(user, '無誘発ルートと比べる（枝（1 本目））');
    expect(getComparisonNotes()).toContain(incomplete);
    expect(calls).not.toHaveBeenCalled();
  }, 30_000);

it('compares a fork made from another branch with that branch at its recorded revision',
  async () => {
    const session = scene();
    const paid = complete(fromSession(session), manual(session, [pay]));
    const baseline = valueOf(recordBookLanding(paid));
    const point = { kind: 'window' as const, nodeId: paid.session.nodes[0].executable.id,
      windowId: paid.session.state.window!.id };
    const { catalog, getCard } = session;
    const parent = valueOf(startBookFork(baseline.book, baseline.ref.id, point, catalog, getCard));
    const child = valueOf(startBookFork(parent.book, parent.ref.id, point, catalog, getCard));
    const landed = valueOf(recordBookLanding(child));
    const { store } = watchStore();
    await seedGuest(store, encodeRoute(landed.book, catalog));
    const user = userEvent.setup();
    mountApp({ store, catalog });
    await openBranch(user, '枝（2 本目）');
    const parentButton = '分岐元の枝「枝（1 本目）」と比べる（枝（2 本目））';
    expect(screen.getByRole('button', { name: '無誘発ルートと比べる（枝（2 本目））' })).toBeVisible();
    await press(user, parentButton);
    // 見出しの分岐元の名前は、着地点を記録したときに固定した版の名前。
    expect(screen.getByRole('heading', { level: 4,
      name: /^枝（2 本目）と分岐元の枝「.+」の比較$/u })).toHaveFocus();
    expect(getComparisonNotes())
      .toContain('比較元の枝に着地点が記録されていないため、差分を表示できません。');
    await press(user, '比較を閉じる');
    await press(user, '無誘発ルートと比べる（枝（2 本目））');
    expect(screen.getByRole('heading', { level: 4, name: '枝（2 本目）と無誘発ルートの比較' }))
      .toHaveFocus();
    expect(getComparisonNotes().some(note => note?.startsWith('比較対象の枝: 無誘発ルート'))).toBe(true);
  }, 30_000);

it.each([[375, words.deckListHeading], [1280, 'ライブラリ']])(
  'opens by default at %i px in the matching mode and switches from the header', async (width, heading) => {
    vi.stubGlobal('innerWidth', width);
    try {
      const user = userEvent.setup();
      const loadCards = async () => ({ ok: true as const,
        value: { version: 1, generatedAt: 'test', cards: [] } });
      render(<App store={watchStore().store} clientId="tab" loadCards={loadCards}
        loadAuthored={() => ({ ok: true, value: { cards: [], evidence: [] } })} />);
      expect(await screen.findByRole('heading', { level: 2, name: heading })).toBeVisible();
      const next = width < 768 ? words.openEditor : words.openViewer;
      await tabUntil(user, next);
      await user.keyboard('{Enter}');
      const other = width < 768 ? 'ライブラリ' : words.deckListHeading;
      expect(await screen.findByRole('heading', { level: 2, name: other })).toBeVisible();
      expect(screen.getByRole('button', { name: width < 768 ? words.openViewer : words.openEditor }))
        .toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

it('does not switch modes while a narrow-screen sign-in is being prepared', async () => {
  const state = { kind: 'guest', owner: null, redirect: 'preparing' } as const;
  const auth = { getSnapshot: () => state, subscribe: () => () => undefined,
    signIn: vi.fn(), signOut: vi.fn() };
  mountApp({ store: watchStore().store, auth, mode: 'editor' });
  expect(await screen.findByRole('button', { name: words.openViewer })).toBeDisabled();
});

it('closes only the viewer with an error and a reload button when a viewer child throws',
  async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { store } = watchStore();
      render(<App store={store} clientId="tab" initialMode="viewer"
        loadCards={async () => ({ ok: true, value: { version: 1, generatedAt: 'test', cards: [] } })}
        loadAuthored={() => { throw new Error('boom'); }} />);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('エラーが起きました。');
      expect(alert).toHaveFocus();
      expect(screen.getByRole('button', { name: editorMessages.reload })).toBeEnabled();
      // ヘッダーの切り替えは残り、キーボードで届く。
      const user = userEvent.setup();
      await tabUntil(user, words.openEditor, true);
      expect(screen.getByRole('button', { name: words.openEditor })).toBeEnabled();
    } finally {
      error.mockRestore();
    }
  });
