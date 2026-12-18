import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import type { Catalog, DecodeResult } from '../src/core';
import { createSeededRandom } from './core/helpers/openingDecks';
import { tabToField, tabUntil } from './routeScreen';

// S19 の「警戒する誘発」を、ページの初めからキーボードだけで操作する。誘発は効果の定義を持たない
// 小さなカードデータで、名前と ID だけを使う。
const KEYBOARD_TEST_TIMEOUT = 120_000;
const cards: CardData[] = [
  { konamiId: 90001, name: '試験の下級', kinds: ['monster'], level: 4, monsterTypes: ['effect'] },
  { konamiId: 90011, name: '試験のうらら', kinds: ['monster'], level: 3, monsterTypes: ['effect'] },
  { konamiId: 90012, name: '試験の泡影', kinds: ['trap'], property: 'normal' },
  { konamiId: 90013, name: '試験のヴェーラー', kinds: ['monster'], level: 1,
    monsterTypes: ['effect'] },
  { konamiId: 90014, name: '試験のうさぎ', kinds: ['monster'], level: 3, monsterTypes: ['effect'] },
];
const loaded: CardDbLoadResult = { ok: true, value: { version: 1,
  generatedAt: '2026-11-29T00:00:00Z', specialSummonList: { checkedAt: '2026-11-29', count: 0 },
  cards } };
const loadCards = async () => loaded;
const emptyAuthored: DecodeResult<Catalog> = { ok: true, value: { cards: [], evidence: [] } };
const loadAuthored = () => emptyAuthored;

async function renderApp() {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={loadAuthored} random={createSeededRandom(3)} />);
  const field = await screen.findByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(field).toBeEnabled());
  return user;
}

function getWarnings() {
  return within(screen.getByRole('group', { name: '警戒する誘発' }));
}

function getEnvironment() {
  return getWarnings().getByRole('combobox', { name: '環境' }) as HTMLSelectElement;
}

function getStatus() {
  return document.querySelector('.DeckWarnings > [role="status"]')?.textContent;
}

function getRows() {
  return [...document.querySelectorAll('.DeckWarnings .DeckRow')].map(row =>
    [...row.querySelectorAll('.DeckRow-name, .DeckWarnings-mark')].map(cell => cell.textContent)
      .join(' '));
}

function getSearchField() {
  return within(screen.getByRole('group', { name: '誘発を追加する' }))
    .getByRole('searchbox', { name: 'カード名で検索' });
}

// 「誘発を追加する」の検索欄に名前を入れ直し、結果の追加ボタンを押す。
async function addWarning(user: UserEvent, query: string, buttonName: string) {
  const isAbove = document.activeElement!.compareDocumentPosition(getSearchField())
    & Node.DOCUMENT_POSITION_PRECEDING;
  await tabToField(user, 'カード名で検索', isAbove > 0);
  expect(getSearchField()).toHaveFocus();
  await user.keyboard('{Control>}a{/Control}{Backspace}');
  await user.keyboard(query);
  await tabUntil(user, buttonName);
  await user.keyboard('{Enter}');
}

async function createRanked(user: UserEvent) {
  await tabUntil(user, '環境を作る');
  await user.keyboard('{Enter}');
  expect(getWarnings().getByRole('textbox', { name: '環境の名前' })).toHaveFocus();
  await user.keyboard('MD ランクマッチ{Enter}');
  expect(getStatus()).toBe('環境「MD ランクマッチ」を作りました');
  expect(getEnvironment()).toHaveFocus();
  expect(getEnvironment().selectedOptions[0].textContent).toBe('MD ランクマッチ');
  await tabUntil(user, '誘発を追加する');
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: '誘発を追加する' }))
    .toHaveAttribute('aria-expanded', 'true');
  expect(getSearchField()).toHaveFocus();
  await user.keyboard('うらら');
  await tabUntil(user, '環境に追加する（試験のうらら）');
  await user.keyboard('{Enter}');
  expect(getStatus()).toBe('試験のうららを環境「MD ランクマッチ」に追加しました');
  await addWarning(user, '泡影', '環境に追加する（試験の泡影）');
  await addWarning(user, 'ヴェーラー', '環境に追加する（試験のヴェーラー）');
}

it('creates an environment, changes this deck only and undoes each change with the keyboard', async () => {
  const user = await renderApp();
  expect(getEnvironment().selectedOptions[0].textContent).toBe('環境なし');
  expect(getWarnings().getByText('警戒する誘発はありません')).toBeVisible();
  await createRanked(user);
  expect(getRows()).toEqual(['試験のうらら', '試験の泡影', '試験のヴェーラー']);

  await tabUntil(user, 'このデッキでは外す（試験の泡影）', true);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: '外すのをやめる（試験の泡影）' })).toHaveFocus();
  await addWarning(user, 'うさぎ', 'このデッキだけに追加する（試験のうさぎ）');
  expect(getStatus()).toBe('試験のうさぎをこのデッキで警戒します');
  expect(getRows()).toEqual(['試験のうらら', '試験の泡影 このデッキでは外す', '試験のヴェーラー',
    '試験のうさぎ このデッキだけ追加']);

  await tabUntil(user, '外すのをやめる（試験の泡影）', true);
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'このデッキでは外す（試験の泡影）' })).toHaveFocus();
  await tabUntil(user, '追加をやめる（試験のうさぎ）');
  await user.keyboard('{Enter}');
  expect(getStatus()).toBe('試験のうさぎの追加をやめました');
  expect(getRows()).toEqual(['試験のうらら', '試験の泡影', '試験のヴェーラー']);
  // 行が消えたら、前の行のボタンへ移る。
  expect(screen.getByRole('button', { name: 'このデッキでは外す（試験のヴェーラー）' })).toHaveFocus();

  await tabUntil(user, '環境から外す（試験のうらら）', true);
  await user.keyboard('{Enter}');
  expect(getStatus()).toBe('試験のうららを環境「MD ランクマッチ」から外しました');
  expect(getRows()).toEqual(['試験の泡影', '試験のヴェーラー']);
  expect(screen.getByRole('button', { name: 'このデッキでは外す（試験の泡影）' })).toHaveFocus();
}, KEYBOARD_TEST_TIMEOUT);

it('renames and deletes an environment, cancelling the delete first with Enter', async () => {
  const user = await renderApp();
  await createRanked(user);
  await tabUntil(user, 'このデッキでは外す（試験の泡影）', true);
  await user.keyboard('{Enter}');

  await tabUntil(user, '環境の名前を変える（MD ランクマッチ）', true);
  await user.keyboard('{Enter}');
  const field = getWarnings().getByRole('textbox', { name: '環境の名前' });
  expect(field).toHaveFocus();
  await user.keyboard('{Backspace}{Enter}');
  expect(getWarnings().getByText('環境の名前を入力してください。')).toBeVisible();
  expect(field).toHaveAttribute('aria-invalid', 'true');
  await user.keyboard('大会{Enter}');
  expect(getStatus()).toBe('環境の名前を「大会」に変えました');
  expect(screen.getByRole('button', { name: '環境の名前を変える（大会）' })).toHaveFocus();

  await tabUntil(user, '環境を削除する（大会）');
  await user.keyboard('{Enter}');
  const message = '環境「大会」を削除します。この環境を選んでいるデッキは「環境なし」になります。'
    + '元に戻せません。';
  const confirm = within(getWarnings().getByRole('group', { name: message }));
  expect(confirm.getByRole('button', { name: 'やめる' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: '環境を削除する（大会）' })).toHaveFocus();
  expect(getEnvironment().selectedOptions[0].textContent).toBe('大会');

  await user.keyboard('{Enter}');
  await user.tab();
  expect(screen.getByRole('button', { name: '削除する' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getStatus()).toBe('環境「大会」を削除しました');
  expect(getEnvironment()).toHaveFocus();
  expect([...getEnvironment().options].map(option => option.textContent)).toEqual(['環境なし']);
  // 選んでいる環境に無い解除も、取り消せるように残る。
  expect(getRows()).toEqual(['試験の泡影 このデッキでは外す']);
  expect(screen.getByRole('button', { name: '外すのをやめる（試験の泡影）' })).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);

function getRoute() {
  return within(screen.getByRole('region', { name: '展開の入力' }));
}

async function clickAnswer(user: UserEvent, text: string) {
  const option = getRoute().getAllByRole('radio').find(radio =>
    radio.closest('label')!.textContent!.startsWith(text));
  await user.click(option!);
  await user.click(screen.getByRole('button', { name: '次へ' }));
}

// 試験の下級だけを登録した部分登録のデッキで初手を作り、通常召喚を 1 つ記録する。
async function enterSummon(user: UserEvent) {
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  const deckSearch = screen.getAllByRole('searchbox', { name: 'カード名で検索' })[0];
  await user.type(deckSearch, '試験の下級');
  for (let count = 0; count < 3; count++) {
    await user.click(screen.getByRole('button', { name: '試験の下級をメインに追加' }));
  }
  await user.click(screen.getByRole('button', { name: '手札を指定する' }));
  for (const name of ['試験の下級', 'その他', 'その他', 'その他', 'その他']) {
    await user.click(screen.getByRole('button', { name: `${name}を手札に加える` }));
  }
  await user.click(screen.getByRole('button', { name: 'この 5 枚で初手を作る' }));
  await user.click(screen.getByRole('button', { name: '通常召喚・セットする' }));
  await clickAnswer(user, '通常召喚する');
  await clickAnswer(user, '試験の下級');
  await clickAnswer(user, 'モンスターゾーン 1');
  await user.click(screen.getByRole('button', { name: 'この内容で記録する' }));
}

function getWarnedCandidates() {
  const heading = [...document.querySelectorAll('.MoveForm-step .MoveForm-groupHeading')]
    .find(row => row.textContent === '警戒している誘発');
  return [...heading?.parentElement?.querySelectorAll('.MoveForm-optionName') ?? []]
    .map(row => row.textContent);
}

async function openFirstFork(user: UserEvent) {
  await user.click(getRoute().getAllByRole('button', { name: /^相手の手札誘発を受ける枝を作る（/u })[0]);
  expect(document.querySelector('.MoveForm-step legend'))
    .toHaveTextContent('相手が発動するカードを選んでください');
}

it('passes this deck’s warnings to the route the page made, and updates the open route', async () => {
  const user = await renderApp();
  await createRanked(user);
  await enterSummon(user);
  expect(getRoute().getByText('試験の下級を通常召喚しました。')).toBeVisible();
  await openFirstFork(user);
  expect(getWarnedCandidates()).toEqual(['試験のうらら', '試験の泡影', '試験のヴェーラー']);
  await user.click(getRoute().getByRole('button', { name: 'やめる' }));

  await user.click(screen.getByRole('button', { name: 'このデッキでは外す（試験の泡影）' }));
  await openFirstFork(user);
  expect(getWarnedCandidates()).toEqual(['試験のうらら', '試験のヴェーラー']);
  expect(getRoute().getByText('試験の下級を通常召喚しました。')).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);
