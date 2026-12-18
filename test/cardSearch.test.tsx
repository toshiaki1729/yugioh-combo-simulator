import { createMemoryStore } from '../src/library/store';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import App from '../src/App';
import type { CardData } from '../src/carddb';
import type { CardDbLoadResult } from '../src/carddb/loadCardDb';
import { loadAuthoredCatalog } from '../src/catalog/loadAuthoredCatalog';
import { tabToField } from './routeScreen';

const cards: CardData[] = [
  { konamiId: 12749, name: '十二獣モルモラット', kinds: ['monster'] },
  { konamiId: 12753, name: '十二獣ラム', kinds: ['monster'] },
  { konamiId: 9455, name: '増殖するＧ', kinds: ['monster'] },
  { konamiId: 50, name: '試験用の魔法', kinds: ['spell'] },
  { konamiId: 51, name: '試験用の罠', kinds: ['trap'] },
];
const loaded: CardDbLoadResult = {
  ok: true, value: { version: 1, generatedAt: '2026-11-23T00:00:00Z', cards },
};
const loadCards = async () => loaded;
const failureReason = 'cards.ja.json を読み込めませんでした（HTTP 404）。';
const loadFailing = async (): Promise<CardDbLoadResult> =>
  ({ ok: false, code: 'card-db-http-error', reason: failureReason });

function getField() {
  return screen.getByRole('searchbox', { name: 'カード名で検索' });
}

// 登録の操作やデッキの一覧と並ぶため、状態の表示と一覧はカード検索の中から探す。
function getSearch() {
  return within(getField().closest('section')!);
}

function getResult(name: string) {
  return within(screen.getByText(name).closest('li')!);
}

async function waitForCardData() {
  await waitFor(() => expect(getSearch().getByRole('status')).toBeEmptyDOMElement());
}

async function searchFor(query: string) {
  const user = userEvent.setup();
  render(<App store={createMemoryStore()} loadCards={loadCards} />);
  await waitForCardData();
  await user.type(getField(), query);
  return user;
}

describe('カード検索', () => {
  it('shows the loading message until the card data arrives', async () => {
    render(<App store={createMemoryStore()} loadCards={() => new Promise(() => {})} />);
    await screen.findByRole('searchbox');
    expect(getSearch().getByRole('status')).toHaveTextContent('カードデータを読み込んでいます');
  });

  it('is reached and used with the keyboard alone, then Tab reaches its add button', async () => {
    const user = userEvent.setup();
    render(<App store={createMemoryStore()} loadCards={loadCards} />);
    await screen.findByRole('searchbox');
    // 検索欄の前には、ルールと登録方法の選択がある。
    await tabToField(user, 'マスターデュエル');
    expect(screen.getByRole('radio', { name: 'マスターデュエル' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('radio', { name: 'すべてのカードを登録する' })).toHaveFocus();
    await user.tab();
    expect(getField()).toHaveFocus();
    await user.keyboard('モルモラット');
    expect(await screen.findByText('1 件見つかりました')).toHaveAttribute('role', 'status');
    expect(getResult('十二獣モルモラット').getByText('モンスター')).toBeVisible();
    expect(getResult('十二獣モルモラット').getByText('効果の定義あり')).toBeVisible();
    expect(getField()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '十二獣モルモラットをメインに追加' })).toHaveFocus();
  });

  it('labels an authored card without current effects as manual', async () => {
    await searchFor('十二獣ラム');
    expect(getResult('十二獣ラム').getByText('効果の定義なし（手動処理）')).toBeVisible();
  });

  it('finds a card outside the catalog by a half-width name and labels it manual', async () => {
    await searchFor('増殖するG');
    expect(getResult('増殖するＧ').getByText('効果の定義なし（手動処理）')).toBeVisible();
    expect(getSearch().getByRole('status')).toHaveTextContent('1 件見つかりました');
  });

  it('lists spell and trap kinds and counts every result', async () => {
    await searchFor('試験用');
    expect(getResult('試験用の魔法').getByText('魔法')).toBeVisible();
    expect(getResult('試験用の罠').getByText('罠')).toBeVisible();
    expect(getSearch().getByRole('status')).toHaveTextContent('2 件見つかりました');
  });

  it('says when nothing matches', async () => {
    await searchFor('存在しないカード');
    expect(getSearch().getByRole('status')).toHaveTextContent('該当するカードが見つかりません');
    expect(getSearch().queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows the loader reason and disables the field when the card data fails to load', async () => {
    render(<App store={createMemoryStore()} loadCards={loadFailing} />);
    expect(await screen.findByText(failureReason)).toHaveAttribute('role', 'status');
    expect(getField()).toBeDisabled();
    expect(getSearch().queryByRole('list')).not.toBeInTheDocument();
  });

  it('shows the authored catalog reason instead of labelling every card as manual', async () => {
    const broken = loadAuthoredCatalog({ '/data/catalog/broken.json': { version: 0 } });
    if (broken.ok) throw new Error('the broken catalog must fail');
    const user = userEvent.setup();
    render(<App store={createMemoryStore()} loadCards={loadCards} loadAuthored={() => broken} />);
    expect(await screen.findByText(broken.diagnostic.reason)).toBeVisible();
    await waitForCardData();
    await user.type(getField(), '十二獣');
    expect(await screen.findByText('2 件見つかりました')).toBeVisible();
    expect(screen.queryByText('効果の定義なし（手動処理）')).not.toBeInTheDocument();
    expect(screen.queryByText('効果の定義あり')).not.toBeInTheDocument();
  });
});
