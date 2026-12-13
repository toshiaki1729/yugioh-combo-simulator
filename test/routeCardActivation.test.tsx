import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import artmage from '../data/catalog/artmage.json';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { createSeededRandom } from './core/helpers/openingDecks';
import {
  acceptWithKeyboard, answerWithKeyboard, button, chooseRadio, getChainRows, getLegend,
  getMoveSummaries, getProblem, getRoute, getRouteStatus, getZoneRows, tabToCandidates, tabUntil,
} from './routeScreen';

// アルトメギアの定義（data/catalog/artmage.json）と、名前と種類だけの小さなカードデータ。
const cards: CardData[] = [
  { konamiId: 21465, name: '神芸学都アルトメギア', kinds: ['spell'], property: 'field' },
  { konamiId: 21469, name: 'アルトメギア・バーニッシュ－改変－', kinds: ['spell'],
    property: 'normal' },
  { konamiId: 21419, name: '無垢なる者 メディウス', kinds: ['monster'], level: 4,
    monsterTypes: ['effect'] },
  { konamiId: 21422, name: '神芸学徒 リテラ', kinds: ['monster'], level: 3,
    monsterTypes: ['effect'] },
];
const loaded: CardDbLoadResult = { ok: true, value: { version: 1,
  generatedAt: '2026-11-28T00:00:00Z', specialSummonList: { checkedAt: '2026-11-28', count: 0 },
  cards } };
const loadCards = async () => loaded;
const authored = loadAuthoredCatalog({ 'artmage.json': artmage });
const loadAuthored = () => authored;
const academyName = '神芸学都アルトメギア';
const burnishName = 'アルトメギア・バーニッシュ－改変－';
const academyRefusal =
  '「神芸学都アルトメギア」がフィールドゾーンに表側表示で存在しないため、この効果は発動できません。';
const declaredRefusal = '発動条件を満たしていないため、「神芸学都アルトメギア」の効果は発動できません。';
const mediusRefusal = '「無垢なる者 メディウス」が墓地に存在しないため、この効果は発動できません。';
// Tab だけで展開を入力するため、既定の 5 秒では足りない。
const KEYBOARD_TEST_TIMEOUT = 60_000;

// 学都・バーニッシュ・メディウス・リテラを 1 枚ずつ登録した部分登録のデッキと、
// その 4 枚と「その他」1 枚の初手。
async function prepareOpening(extraAcademy = false, readCatalog = loadAuthored) {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={readCatalog}
    random={createSeededRandom(5)} />);
  const field = await screen.findByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(field).toBeEnabled());
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(field, 'アルトメギア');
  await user.click(button(`${academyName}をメインに追加`));
  if (extraAcademy) await user.click(button(`${academyName}をメインに追加`));
  await user.click(button(`${burnishName}をメインに追加`));
  await user.clear(field);
  await user.type(field, 'メディウス');
  await user.click(button('無垢なる者 メディウスをメインに追加'));
  await user.clear(field);
  await user.type(field, 'リテラ');
  await user.click(button('神芸学徒 リテラをメインに追加'));
  await user.click(button('手札を指定する'));
  await user.click(button(`${academyName}を手札に加える`));
  await user.click(button(`${burnishName}を手札に加える`));
  await user.click(button('無垢なる者 メディウスを手札に加える'));
  await user.click(button('神芸学徒 リテラを手札に加える'));
  await user.click(button('その他を手札に加える'));
  await user.click(button('この 5 枚で初手を作る'));
  return user;
}

function getOptionNames() {
  return [...document.querySelectorAll('.MoveForm-step .MoveForm-optionName')]
    .map(row => row.textContent);
}

function getOptionReason(name: string) {
  const option = [...document.querySelectorAll('.MoveForm-step .MoveForm-option')]
    .find(row => row.querySelector('.MoveForm-optionName')?.textContent === name);
  return option?.querySelector('.MoveForm-reason')?.textContent ?? '';
}

// 選んでいるラジオボタン（Tab で止まる候補）まで Shift+Tab で戻る。
async function tabBackToRadio(user: UserEvent) {
  for (let step = 0; step < 20; step++) {
    if ((document.activeElement as HTMLInputElement | null)?.type === 'radio') return;
    await user.tab({ shift: true });
  }
  throw new Error('候補のラジオボタンに戻れません');
}

async function chooseAcademyEffects(user: UserEvent) {
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('効果を発動するカードを選んでください');
  await answerWithKeyboard(user, academyName);
  expect(getLegend()).toBe('発動する効果を選んでください');
}

async function commitWithKeyboard(user: UserEvent) {
  await tabUntil(user, 'この内容で記録する');
  await user.keyboard('{Enter}');
  expect(getRouteStatus()).toHaveTextContent('手順を記録しました');
}

// 選んだ効果が発動条件を満たさないと、理由を出して効果の問いにとどまる。何も記録しない。
async function refuseFromHand(user: UserEvent) {
  const board = getBoardText();
  await chooseRadio(user, `${academyName}の②の効果`);
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe(academyRefusal);
  expect(getLegend()).toBe('発動する効果を選んでください');
  expect(getMoveSummaries()).toEqual([]);
  expect(getBoardText()).toBe(board);
  expect(getZoneRows('手札')).toContain(academyName);
}

function getBoardText() {
  return getRoute().getByRole('heading', { name: '盤面' }).parentElement!.textContent;
}

it('labels card activations apart from effects and refuses an unmet condition before costs', async () => {
  const user = await prepareOpening();
  await chooseAcademyEffects(user);
  expect(getOptionNames()).toEqual([`${academyName}を発動する`, `${academyName}の②の効果`]);
  expect(getOptionReason(`${academyName}の②の効果`)).toBe(academyRefusal);
  expect(getOptionReason(`${academyName}を発動する`)).toBe('');
  await refuseFromHand(user);
  // 同じ問いのまま、カードの発動を選び直せる。
  await tabBackToRadio(user);
  await chooseRadio(user, `${academyName}を発動する`);
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe('');
  // 置ける場所がフィールドゾーンだけなので、尋ねずに置き、そのことを記録する内容の上に示す。
  expect(getRoute().getByText(`置ける場所が 1 か所しかないため、${academyName}を「フィールドゾーン」に置きます。`))
    .toBeVisible();
  await commitWithKeyboard(user);
  expect(getMoveSummaries()).toEqual([`${academyName}を発動しました。`]);
  expect(getChainRows()).toHaveLength(1);
  expect(getZoneRows('フィールドゾーン')).toEqual([`${academyName}表側`]);
  expect(button('チェーンを解決する')).toHaveFocus();
  await user.keyboard('{Enter}');
  await commitWithKeyboard(user);
  expect(getMoveSummaries()).toEqual([`${academyName}を発動しました。`,
    `${academyName}の発動を処理しました。`]);
  expect(getChainRows()).toEqual([]);
  expect(getZoneRows('フィールドゾーン')).toEqual([`${academyName}表側`]);
  await activateSecondEffect(user);
}, KEYBOARD_TEST_TIMEOUT);

// 学都がフィールドゾーンにあれば②を発動でき、コストの候補に学都自身は出ない。
async function activateSecondEffect(user: UserEvent) {
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, academyName);
  await answerWithKeyboard(user, `${academyName}の②の効果`);
  expect(getProblem()).toBe('');
  expect(getLegend()).toBe('コストとして手札から捨てるカードを選んでください');
  // 条件に合わない候補（閉じたまとまりの中）も含めて、学都は出ない。
  const names = getOptionNames();
  expect(names).toContain('無垢なる者 メディウス');
  expect(names).not.toContain(academyName);
  await answerWithKeyboard(user, burnishName);
  expect(getProblem()).toBe('');
  expect(getLegend()).toBe('宣言するカード名を選んでください');
}

it('goes back to the source choice or cancels after a refused effect', async () => {
  const user = await prepareOpening();
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, burnishName);
  expect(getOptionNames()).toContain(`${burnishName}を発動する（①の効果）`);
  await tabUntil(user, '戻る');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('効果を発動するカードを選んでください');
  await tabBackToRadio(user);
  await answerWithKeyboard(user, academyName);
  await refuseFromHand(user);
  await tabUntil(user, '戻る');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('効果を発動するカードを選んでください');
  expect(getProblem()).toBe('');
  await tabBackToRadio(user);
  await answerWithKeyboard(user, academyName);
  await refuseFromHand(user);
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('');
  expect(button('通常召喚・セットする')).toHaveFocus();
  expect(getMoveSummaries()).toEqual([]);
}, KEYBOARD_TEST_TIMEOUT);

async function normalSummon(user: UserEvent, name: string) {
  await tabUntil(user, '通常召喚・セットする');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '通常召喚する');
  await answerWithKeyboard(user, name);
  await answerWithKeyboard(user, 'モンスターゾーン 1');
  if (getLegend() === '発動する誘発効果を順に選んでください') await acceptWithKeyboard(user);
  await commitWithKeyboard(user);
}

it('refuses a monster effect whose source must be in the graveyard while it is on the field', async () => {
  const user = await prepareOpening();
  await normalSummon(user, '無垢なる者 メディウス');
  const board = getBoardText();
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '無垢なる者 メディウス');
  expect(getOptionReason('無垢なる者 メディウスの②の効果')).toBe(mediusRefusal);
  await chooseRadio(user, '無垢なる者 メディウスの②の効果');
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe(mediusRefusal);
  expect(getLegend()).toBe('発動する効果を選んでください');
  expect(getMoveSummaries()).toEqual(['無垢なる者 メディウスを通常召喚しました。']);
  expect(getBoardText()).toBe(board);
}, KEYBOARD_TEST_TIMEOUT);

async function activateAndResolveAcademy(user: UserEvent) {
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, academyName);
  await answerWithKeyboard(user, `${academyName}を発動する`);
  await commitWithKeyboard(user);
  await user.keyboard('{Enter}');
  await commitWithKeyboard(user);
}

// 宣言した名前に関わる発動条件は、名前を選んだ後、記録する内容を組み立てるときに断る。
it('refuses Academy ② at commit when the declared name is on the field', async () => {
  const user = await prepareOpening();
  await normalSummon(user, '神芸学徒 リテラ');
  await activateAndResolveAcademy(user);
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, academyName);
  await answerWithKeyboard(user, `${academyName}の②の効果`);
  await answerWithKeyboard(user, burnishName);
  expect(getLegend()).toBe('宣言するカード名を選んでください');
  const board = getBoardText();
  const summaries = getMoveSummaries();
  await tabToCandidates(user);
  await answerWithKeyboard(user, '神芸学徒 リテラ');
  // 記録する内容の代わりに理由を出し、「この内容で記録する」は出さない。
  expect(getProblem()).toBe(declaredRefusal);
  expect(getRoute().queryByRole('button', { name: 'この内容で記録する' })).toBeNull();
  expect(getMoveSummaries()).toEqual(summaries);
  expect(getBoardText()).toBe(board);
  await tabUntil(user, '戻る');
  await user.keyboard('{Enter}');
  expect(getLegend()).toBe('宣言するカード名を選んでください');
}, KEYBOARD_TEST_TIMEOUT);

const faceUpRefusal = '「神芸学都アルトメギア」はすでに場に表側表示で存在するため、発動できません。';

// カードの発動はチェーンでも「…の発動」と書き、解決するときは「…の発動を処理します」と書く。
// 場に表側表示で残った学都は、カードとしてもう一度は発動できない。
it('names a card activation in the chain and refuses activating a face-up Academy again', async () => {
  const user = await prepareOpening();
  await chooseAcademyEffects(user);
  await answerWithKeyboard(user, `${academyName}を発動する`);
  await commitWithKeyboard(user);
  expect(getChainRows()).toEqual([`チェーン 1: ${academyName}の発動`]);
  await user.keyboard('{Enter}');
  expect(getRoute().getByText(`チェーン 1: ${academyName}の発動を処理します`)).toBeVisible();
  await commitWithKeyboard(user);
  const board = getBoardText();
  const summaries = getMoveSummaries();
  await chooseAcademyEffects(user);
  expect(getOptionReason(`${academyName}を発動する`)).toBe(faceUpRefusal);
  await chooseRadio(user, `${academyName}を発動する`);
  await tabUntil(user, '次へ');
  await user.keyboard('{Enter}');
  expect(getProblem()).toBe(faceUpRefusal);
  expect(getLegend()).toBe('発動する効果を選んでください');
  expect(getMoveSummaries()).toEqual(summaries);
  expect(getBoardText()).toBe(board);
  // 同じ問いのまま、②の効果を選び直せる。
  await tabBackToRadio(user);
  await answerWithKeyboard(user, `${academyName}の②の効果`);
  expect(getProblem()).toBe('');
  expect(getLegend()).toBe('コストとして手札から捨てるカードを選んでください');
}, KEYBOARD_TEST_TIMEOUT);

// チェーン表示のテストでは、リテラ③の当時の版を使う。
it('lists a card activation with its label beside an effect link in the chain', async () => {
  const data = { ...artmage, cards: artmage.cards.map(card => {
    if (card.konamiId !== 21422) return card;
    const pinned = card.previousEffects!.find(effect => effect.effectKey === 'summon-and-return'
      && effect.revision === '1')!;
    return { ...card, effects: card.effects.map(effect => effect.effectKey === pinned.effectKey
      ? pinned : effect), previousEffects: card.previousEffects!.filter(effect => effect !== pinned) };
  }) };
  const user = await prepareOpening(true, () => loadAuthoredCatalog({ 'artmage.json': data }));
  await normalSummon(user, '神芸学徒 リテラ');
  await tabUntil(user, '効果を発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, burnishName);
  await answerWithKeyboard(user, `${burnishName}を発動する（①の効果）`);
  expect(getLegend()).toBe(`${burnishName}を置く場所を選んでください`);
  await answerWithKeyboard(user, '魔法＆罠ゾーン 1');
  await commitWithKeyboard(user);
  const burnishLink = `チェーン 1: ${burnishName}の発動（①の効果）`;
  expect(getChainRows()).toEqual([burnishLink]);
  expect(button('チェーンを解決する')).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getRoute().getByText(`${burnishLink}を処理します`)).toBeVisible();
  await tabUntil(user, 'やめる');
  await user.keyboard('{Enter}');
  await tabUntil(user, 'チェーンして発動する');
  await user.keyboard('{Enter}');
  await answerWithKeyboard(user, '神芸学徒 リテラ');
  await answerWithKeyboard(user, '神芸学徒 リテラの③の効果');
  await commitWithKeyboard(user);
  expect(getChainRows()).toEqual([burnishLink, 'チェーン 2: 神芸学徒 リテラの③の効果']);
  expect(getMoveSummaries().slice(-2)).toEqual([`${burnishName}を発動しました（①の効果）。`,
    '神芸学徒 リテラの③の効果を発動しました。']);
  expect(button('チェーンを解決する')).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(getRoute().getByText('チェーン 2: 神芸学徒 リテラの③の効果を解決します')).toBeVisible();
}, KEYBOARD_TEST_TIMEOUT);
