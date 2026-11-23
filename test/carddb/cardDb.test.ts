import { describe, expect, it } from 'vitest';
import { CARD_SEARCH_LIMIT, createCardDb, decodeCardDb } from '../../src/carddb';
import type { CardData } from '../../src/carddb';

const header = { version: 1, generatedAt: '2026-11-23T00:00:00.000Z' };
function card(konamiId: number, name: string, kana?: string): CardData {
  return { konamiId, name, kinds: ['monster'], ...(kana && { kana }) };
}

describe('decodeCardDb', () => {
  it('rejects malformed file headers and identifies the file in Japanese', () => {
    for (const value of [null, [], { ...header, cards: {} }, { ...header, version: 2, cards: [] },
      { ...header, generatedAt: 1, cards: [] }]) {
      expect(decodeCardDb(value)).toEqual({
        ok: false, code: 'invalid-card-file', reason: 'cards.ja.json のファイル形式が正しくありません。',
      });
    }
  });

  it('identifies an invalid CID by its one-based position and rejects duplicate CIDs', () => {
    const first = card(27, '同名');
    const result = (second: unknown) => decodeCardDb({ ...header, cards: [first, second] });
    expect(result({ ...first, konamiId: '27' })).toEqual({
      ok: false, code: 'invalid-card-id', reason: 'cards.ja.json の 2 件目のカードから CID を読み取れません。',
    });
    expect(result(first)).toEqual({
      ok: false, code: 'duplicate-card-id', reason: 'cards.ja.json で CID 27 が重複しています。',
    });
  });

  it('identifies malformed card facts by CID and field, including a string level', () => {
    for (const [field, value] of Object.entries({
      level: '4', rank: -1, attribute: 'LIGHT', race: 'unknown', kana: 1,
      kinds: ['monster', 'spell'], name: '', linkArrows: ['top', 'unknown'],
      property: 'field', hasCompleteMonsterTypes: true,
    })) {
      const result = decodeCardDb({ ...header, cards: [{ ...card(15, 'カード'), [field]: value }] });
      expect(result).toEqual({
        ok: false, code: 'invalid-card-field',
        reason: `cards.ja.json のカード（CID 15）から「${field}」を読み取れません。`,
      });
    }
  });

  it('rejects an unmarked or invalid monster type list', () => {
    for (const facts of [
      { monsterTypes: ['effect'] }, { monsterTypes: ['effect'], hasCompleteMonsterTypes: true },
      { monsterTypes: ['unknown'], hasCompleteMonsterTypes: false },
      { monsterTypes: [], hasCompleteMonsterTypes: false },
    ]) {
      expect(decodeCardDb({ ...header, cards: [{ ...card(1, 'テスト'), ...facts }] }).ok).toBe(false);
    }
  });
});

describe('createCardDb', () => {
  it('finds by CID and returns all exact official names in CID order', () => {
    const cards = [card(9, 'カオス・ソルジャー'), card(7, 'カオス・ソルジャー'), card(2, 'カオス')];
    const decoded = decodeCardDb({ ...header, cards });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.reason);
    const db = createCardDb(decoded.value);
    expect(db.generatedAt).toBe(header.generatedAt);
    expect(db.getCard(7)).toEqual(cards[1]);
    expect(db.getCard(99)).toBeUndefined();
    expect(db.findByExactName('カオス・ソルジャー')).toEqual([cards[1], cards[0]]);
    expect(db.findByExactName('ソルジャー')).toEqual([]);
  });

  it('searches names and readings by width and kana, ranking exact, prefix and substring', () => {
    const cards = [
      card(8, '増殖するＧ'), card(7, '灰流うらら', 'はるうらら'), card(6, 'ハル'),
      card(4, '春風', 'はるかぜ'), card(1, '小春', 'こはる'), card(5, '春', 'はる'),
      card(2, '夜のハル'), card(3, 'ハルの歌'),
    ];
    const db = createCardDb({ ...header, cards });
    expect(db.search('増殖するG')).toEqual([cards[0]]);
    expect(db.search('ﾊﾙ').map(row => row.konamiId)).toEqual([5, 6, 3, 4, 7, 1, 2]);
    expect(db.search('ウララ')).toEqual([cards[1]]);
    expect(db.search('　')).toEqual([]);
    expect(db.search('存在しない')).toEqual([]);
  });

  it('applies the result limit after ranking all matches', () => {
    const cards = Array.from({ length: CARD_SEARCH_LIMIT + 2 }, (_, index) => card(index + 1, '春の歌'));
    const exact = card(cards.length + 1, '春');
    const matches = createCardDb({ ...header, cards: [...cards, exact] }).search('春');
    expect(matches).toEqual([exact, ...cards.slice(0, CARD_SEARCH_LIMIT - 1)]);
  });
});
