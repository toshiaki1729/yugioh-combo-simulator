import { describe, expect, it } from 'vitest';
import { convertCards } from '../../scripts/convertCards.mjs';
import { decodeCardDb } from '../../src/carddb';

const generatedAt = '2026-11-23T00:00:00.000Z';
function monster(konamiId: number, facts: Record<string, unknown> = {}) {
  return {
    konami_id: konamiId, name: { ja: '<ruby>星<rt>ほし</rt></ruby>ドラゴン' },
    card_type: 'Monster', monster_type_line: 'Dragon / Normal', attribute: 'LIGHT', level: 4,
    ...facts,
  };
}

describe('convertCards', () => {
  it('appends the official type after merging printings and reports unused CIDs', () => {
    const rows = [
      monster(1, { monster_type_line: 'Dragon / Tuner / Effect' }),
      monster(1, { monster_type_line: 'Dragon / Effect / Tuner' }),
      monster(2), monster(3, { monster_type_line: undefined }),
      { konami_id: 4, card_type: 'Spell', property: 'Field', name: { ja: '魔法' } },
    ];
    const without = convertCards(rows, generatedAt).file;
    const { file, stats } = convertCards(rows, generatedAt, { checkedAt: generatedAt, cids: [1, 3, 4, 5] });
    expect(without.specialSummonList).toBeNull();
    expect(without.cards[0]).toMatchObject({ monsterTypes: ['tuner', 'effect'], hasCompleteMonsterTypes: false });
    expect(file.specialSummonList).toEqual({ checkedAt: generatedAt, count: 4 });
    expect(file.cards).toEqual([
      { ...without.cards[0], monsterTypes: ['tuner', 'effect', 'special'], hasCompleteMonsterTypes: true },
      { ...without.cards[1], hasCompleteMonsterTypes: true }, without.cards[2], without.cards[3],
    ]);
    expect(file.cards[2]).not.toHaveProperty('monsterTypes');
    expect(file.cards[2]).not.toHaveProperty('hasCompleteMonsterTypes');
    expect(stats.ignoredSpecialSummonCids).toEqual({ missingRows: [5], nonMonsters: [4] });
    expect(decodeCardDb(file)).toEqual({ ok: true, value: file });
  });

  it('keeps ruby names, readings and only the requested monster facts', () => {
    const { file, stats } = convertCards([
      monster(5, { monster_type_line: 'Dragon / Pendulum / Effect', pendulum_scale: 8 }),
      monster(2, { monster_type_line: 'Zombie / Tuner / Effect' }),
      monster(1, { atk: 100, def: 250, text: { ja: '本文' }, series: ['Stars'] }),
      monster(3, { monster_type_line: 'Dragon / Xyz / Effect', level: undefined, rank: 4 }),
      monster(4, {
        monster_type_line: 'Cyberse / Link / Effect', level: undefined,
        link_arrows: ['↙', '⬆', '↘'],
      }),
    ], generatedAt);
    expect(file.cards.map(card => card.konamiId)).toEqual([1, 2, 3, 4, 5]);
    const common = {
      name: '星ドラゴン', kana: 'ほしドラゴン', kinds: ['monster'],
      race: 'ドラゴン族', attribute: 'light', hasCompleteMonsterTypes: false,
    };
    expect(file.cards).toEqual([
      { ...common, konamiId: 1, monsterTypes: ['normal'], level: 4 },
      { ...common, konamiId: 2, race: 'アンデット族', monsterTypes: ['tuner', 'effect'], level: 4 },
      { ...common, konamiId: 3, monsterTypes: ['xyz', 'effect'], rank: 4 },
      { ...common, konamiId: 4, race: 'サイバース族', monsterTypes: ['link', 'effect'],
        linkArrows: ['bottomLeft', 'top', 'bottomRight'] },
      { ...common, konamiId: 5, monsterTypes: ['pendulum', 'effect'], level: 4 },
    ]);
    expect(stats.warningCounts).toEqual({});
    expect(decodeCardDb(file)).toEqual({ ok: true, value: file });
  });

  it('translates spell and trap properties without adding monster facts', () => {
    const cases = [
      ['Spell', 'Quick-Play', 'quickPlay'], ['Spell', 'Field', 'field'], ['Trap', 'Counter', 'counter'],
      ['Trap', 'Continuous', 'continuous'], ['Spell', 'Equip', 'equip'], ['Spell', 'Ritual', 'ritual'],
      ['Trap', 'Normal', 'normal'],
    ];
    const { file, stats } = convertCards(cases.map(([card_type, property], index) => ({
      card_type, property, konami_id: index + 1, name: { ja: 'テスト' },
    })), generatedAt);
    expect(file.cards).toEqual(cases.map(([kind, , property], index) => ({
      konamiId: index + 1, kinds: [kind.toLowerCase()], property, name: 'テスト',
    })));
    expect(stats.warningCounts).toEqual({});
    expect(decodeCardDb(file).ok).toBe(true);
  });

  it('omits unreadable facts, counts each category and retains independent facts', () => {
    const { file, stats } = convertCards([
      monster(1, { monster_type_line: 'Unknown / Tuner / Effect' }),
      monster(2, {
        monster_type_line: 'Dragon / Link / Effect', level: undefined, link_arrows: ['↙', '??'],
      }),
      monster(3, { monster_type_line: 42 }),
      monster(4, { monster_type_line: 'Dragon / Effect / Unknown', level: '4', attribute: '???' }),
      monster(5, { monster_type_line: 'Dragon' }),
      { konami_id: 6, card_type: 'Spell', property: 'Unknown', name: { ja: '魔法' } },
    ], generatedAt);
    const [unknownRace, link, unreadableLine, unreadableType, raceOnly, spell] = file.cards;
    expect(unknownRace).not.toHaveProperty('race');
    expect(unknownRace).toMatchObject({ monsterTypes: ['tuner', 'effect'], level: 4 });
    expect(link).not.toHaveProperty('linkArrows');
    expect(link.monsterTypes).toEqual(['link', 'effect']);
    for (const card of [unreadableLine, unreadableType, raceOnly]) {
      expect(card).not.toHaveProperty('monsterTypes');
      expect(card).not.toHaveProperty('hasCompleteMonsterTypes');
    }
    expect(unreadableLine).toMatchObject({ level: 4, attribute: 'light' });
    expect(unreadableType).not.toHaveProperty('level');
    expect(unreadableType).not.toHaveProperty('attribute');
    expect(raceOnly.race).toBe('ドラゴン族');
    expect(spell).not.toHaveProperty('property');
    expect(stats.warningCounts).toEqual({
      'unknown-race': 1, 'unreadable-link-arrows': 1, 'unreadable-monster-type-line': 1,
      'unreadable-monster-types': 2, 'unreadable-level': 1, 'unknown-attribute': 1,
      'unknown-property': 1,
    });
    expect(decodeCardDb(file).ok).toBe(true);
  });

  it('merges agreeing printings, drops a conflicting fact and preserves same-name CIDs', () => {
    const { file, stats } = convertCards([
      monster(2), monster(1), monster(1, { level: 7 }), monster(2), monster(1),
    ], generatedAt);
    expect(file.cards.map(card => [card.konamiId, card.name])).toEqual([[1, '星ドラゴン'], [2, '星ドラゴン']]);
    expect(file.cards[0]).not.toHaveProperty('level');
    expect(file.cards[1].level).toBe(4);
    expect(file.cards[0]).toMatchObject({ race: 'ドラゴン族', attribute: 'light', monsterTypes: ['normal'] });
    expect(stats.warningCounts).toEqual({ 'conflicting-level': 1 });
  });

  it('counts skips by Japanese name first, then CID, and reports other skips', () => {
    const { file, stats } = convertCards([
      { name: {} }, { konami_id: 12, name: { ja: '  ' } }, { name: { ja: '名前' } },
      monster(2, { card_type: 'Unknown' }), null, monster(1),
    ], generatedAt);
    expect(file.cards.map(card => card.konamiId)).toEqual([1]);
    expect(stats).toEqual({
      converted: 1, skippedWithoutJapaneseName: 2, skippedWithoutCid: 1,
      otherSkips: 2, warningCounts: { 'unknown-card-type': 1 },
    });
  });
});
