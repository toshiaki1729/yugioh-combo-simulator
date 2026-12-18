import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import artmage from '../data/catalog/artmage.json';
import zoodiac from '../data/catalog/zoodiac.json';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { createSeededRandom } from './core/helpers/openingDecks';
import { button, tabToField, tabUntil } from './routeScreen';

// 手順の無いうちに目標を決め、初手を作り直したり引き直したりしても、目標を黙って失わない。
const cards: CardData[] = [
  { konamiId: 12749, name: '十二獣モルモラット', kinds: ['monster'], level: 4,
    monsterTypes: ['effect'] },
  { konamiId: 12786, name: '十二獣ブルホーン', kinds: ['monster'], rank: 4,
    monsterTypes: ['xyz', 'effect'] },
];
const loaded: CardDbLoadResult = { ok: true, value: { version: 1,
  generatedAt: '2026-11-28T00:00:00Z', specialSummonList: { checkedAt: '2026-11-28', count: 0 },
  cards } };
const authored = loadAuthoredCatalog({ 'zoodiac.json': zoodiac, 'artmage.json': artmage });
const KEYBOARD_TEST_TIMEOUT = 60_000;

function getGoalTiers() {
  const section = screen.getByRole('region', { name: '目標と比較' });
  return [...section.querySelectorAll('.GoalEditor-tier')].map(tier =>
    [tier.getAttribute('aria-label'), ...[...tier.querySelectorAll('.GoalEditor-alternative > span')]
      .map(row => row.textContent)]);
}

async function defineGoal(user: UserEvent) {
  await tabUntil(user, '段階を追加する');
  await user.keyboard('{Enter}');
  await tabUntil(user, '条件を追加する（理想）');
  await user.keyboard('{Enter}');
  await tabToField(user, 'カード名で検索');
  await user.keyboard('ブルホーン');
  await tabUntil(user, '追加する（十二獣ブルホーン）');
  await user.keyboard('{Enter}');
}

it('keeps the goals when a new opening is made before any move', async () => {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={async () => loaded} loadAuthored={() => authored}
    random={createSeededRandom(3)} />);
  const field = await screen.findByRole('searchbox', { name: 'カード名で検索' });
  await waitFor(() => expect(field).toBeEnabled());
  await user.click(screen.getByRole('radio', { name: '一部のカードだけ登録する' }));
  await user.type(field, '十二獣');
  for (let count = 0; count < 3; count++) await user.click(button('十二獣モルモラットをメインに追加'));
  await user.click(button('十二獣ブルホーンを EX に追加'));
  await user.click(button('ランダムに 5 枚引く'));
  await defineGoal(user);
  const expected = [['段階「理想」', '十二獣ブルホーン（場）']];
  expect(getGoalTiers()).toEqual(expected);
  // 手順が無いので確認なしに引き直せる。新しい初手の展開にも、同じ目標が残る。
  await tabUntil(user, '引き直す', true);
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('group', { name: '今のルートを残して、新しいルートを作ります。' })).toBeNull();
  expect(getGoalTiers()).toEqual(expected);
  await tabUntil(user, '手札を指定する', true);
  await user.keyboard('{Enter}');
  await user.click(button('十二獣モルモラットを手札に加える'));
  for (let count = 0; count < 4; count++) await user.click(button('その他を手札に加える'));
  await user.click(button('この 5 枚で初手を作る'));
  const opening = within(screen.getByRole('region', { name: '初手' }));
  expect(opening.getByText('初手を作りました')).toBeInTheDocument();
  expect(getGoalTiers()).toEqual(expected);
}, KEYBOARD_TEST_TIMEOUT);
