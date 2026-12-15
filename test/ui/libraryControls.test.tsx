import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../../src/App';
import { createMemoryStore, readLibrary, recordKey } from '../../src/library';
import { BASELINE_BRANCH_ID, recordBookLanding, saveRouteGoals } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { roundTrip } from '../library/roundTrip';
import { db, scene } from '../moves/scene';
import { fromSession } from '../moves/selectionScene';
import { playBook } from '../moves/windowForkScene';
import { button, tabUntil } from '../routeScreen';

const session = scene(undefined, undefined, [1]);
const { opening, catalog, getCard } = session;
const loadCards = async () => ({ ok: true as const, value: {
  version: 1, generatedAt: db.generatedAt, specialSummonList: db.specialSummonList,
  cards: catalog.cards.map(card => getCard(card.konamiId)!),
} });
const loadAuthored = () => ({ ok: true as const, value: { cards: [], evidence: [] } });
const action = playBook(fromSession(session), { kind: 'procedure', procedure: 'normal' },
  { source: opening.hand[0].card.instanceId, slot: 0 });
const book = valueOf(saveRouteGoals(valueOf(recordBookLanding(action)).book, [{
  name: '理想', conditions: [{ alternatives: [{
    konamiId: 90001, cardName: '下級', zone: 'field', count: 1,
  }] }],
}]));
const { records, id } = roundTrip(book, catalog);

async function setup(isDamaged = false) {
  const store = createMemoryStore();
  const empty = await store.read(null, 'tab');
  const selection = { deckId: book.deck.deckId, branchId: null, routeId: null };
  const key = recordKey('node', id, action.session.nodes[0].executable.id);
  const seed = isDamaged ? { ...records, [key]: ' {' } : records;
  await store.commit(null, 'tab', empty, seed, selection, 'initial');
  const user = userEvent.setup();
  const app = <App store={store} clientId="tab" loadCards={loadCards} loadAuthored={loadAuthored} />;
  const page = render(app);
  const library = within(await screen.findByRole('region', { name: 'ライブラリ' }));
  async function activate(name: string, shift = false) {
    await tabUntil(user, name, shift);
    expect(button(name)).toHaveFocus();
    await user.keyboard('{Enter}');
  }
  return { activate, app, library, page, user, seed, read: () => store.read(null, 'tab') };
}

it('opens the listed hand and goal, renames the deck and route, and reopens both names', async () => {
  const { user, app, page, library, activate, read } = await setup();
  expect(await library.findByText('初手: 下級・下級（使わない）・魔法・罠・フィールド魔法')).toBeVisible();
  expect(library.getByText('無誘発ルート: 理想に届きました')).toBeVisible();
  await activate('ルートを開く（展開）');
  expect(library.getByRole('combobox', { name: 'ルート' })).toHaveFocus();
  expect((await read()).selection).toMatchObject({ routeId: id, branchId: BASELINE_BRANCH_ID });
  await activate('ルートの名前を変える');
  expect(library.getByRole('textbox', { name: 'ルートの名前' })).toHaveFocus();
  await user.keyboard('先攻{Enter}');
  expect(await screen.findByText('ルートの名前を変えました')).toBeVisible();
  const renamed = readLibrary((await read()).records);
  expect(renamed.routes[0].title).toBe('先攻');
  expect(renamed.routes[0].book.heads).toEqual(book.heads);
  await activate('デッキの名前を変える');
  expect(library.getByRole('textbox', { name: 'デッキの名前' })).toHaveFocus();
  await user.keyboard('キャンセル{Tab}{Tab}{Enter}');
  expect(button('デッキの名前を変える')).toHaveFocus();
  expect(readLibrary((await read()).records).decks[0].name).toBe('試験用');
  await user.keyboard('{Enter}大会用{Tab}{Enter}');
  expect(await screen.findByText('デッキの名前を変えました')).toBeVisible();
  const saved = readLibrary((await read()).records);
  expect(saved.decks[0].name).toBe('大会用');
  expect(saved.routes[0]).toEqual(renamed.routes[0]);
  page.unmount();
  render(app);
  expect(await screen.findByRole('combobox', { name: 'デッキ' })).toHaveDisplayValue('大会用');
  expect(await screen.findByRole('combobox', { name: 'ルート' })).toHaveDisplayValue('先攻');
  expect(screen.queryByText('デッキの名前を変えました')).toBeNull();
});

it('creates a second deck, reaches its opening and deletes it only on confirmation', async () => {
  const { user, library, activate, read } = await setup();
  await activate('新しいデッキを作る');
  expect(await screen.findByText('新しいデッキを作りました')).toBeVisible();
  const second = await read();
  expect(second.records).toMatchObject(records);
  expect(readLibrary(second.records).decks).toHaveLength(2);
  expect(library.queryByRole('combobox', { name: 'ルート' })).toBeNull();
  await activate('新しいルートを作る');
  expect(screen.getByRole('heading', { name: '初手' })).toHaveFocus();
  expect(await read()).toEqual(second);
  const remove = 'このデッキとデッキ内のすべてのルートを削除する';
  await activate(remove, true);
  expect(library.getByText('削除すると元に戻せません。')).toBeVisible();
  expect(button('やめる')).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(button(remove)).toHaveFocus();
  expect(await read()).toEqual(second);
  await user.keyboard('{Enter}{Tab}{Enter}');
  expect(await screen.findByText('削除しました')).toBeVisible();
  expect((await read()).records).toEqual(records);
  expect(library.getByRole('combobox', { name: 'デッキ' })).toHaveDisplayValue('試験用');
});

it('marks damaged routes before opening and explains why only rename is disabled', async () => {
  const { library, activate, seed, read } = await setup(true);
  const reason = '読み取り専用（記録の一部を読み取れません）';
  expect(await library.findByText(reason)).toBeVisible();
  await activate('ルートを開く（展開）');
  expect(button('ルートの名前を変える')).toBeDisabled();
  expect(button('ルートの名前を変える')).toHaveAccessibleDescription(reason);
  expect(button('このルートを削除する')).toBeEnabled();
  expect((await read()).records).toEqual(seed);
});
