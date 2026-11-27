import { expect, it } from 'vitest';
import type { CardIdentity, CardInstance, DeckVersion } from '../../src/core';
import { makeRandomOpening } from '../../src/opening';
import { countKnown, createSeededRandom } from '../core/helpers/openingDecks';
import { convert, fullDraft, partialDraft, unwrap } from './fixtures';

// 登録の各枠から期待値を作り、抽選後も個体とその正体が組で保存されることを確かめる。
function expectedMainInstances(deck: DeckVersion) {
  const instances = new Map<string, CardIdentity>();
  for (const [index, entry] of deck.entries.main.entries()) {
    const label = 'konamiId' in entry ? `cid-${entry.konamiId}` : `entry-${index + 1}`;
    const identity: CardIdentity = 'konamiId' in entry
      ? { kind: 'known', konamiId: entry.konamiId } : { kind: 'anonymous', attributes: entry.attributes };
    for (let copy = 1; copy <= entry.copies; copy++) instances.set(`instance:main-${label}-${copy}`, identity);
  }
  const otherCount = deck.mainTotal - instances.size;
  for (let copy = 1; copy <= otherCount; copy++) {
    instances.set(`instance:main-unregistered-${copy}`, { kind: 'anonymous', attributes: {} });
  }
  return instances;
}

it.each([fullDraft, partialDraft])('conserves every main instance across 200 seeds for $registration registration', draft => {
  const deck = convert(draft);
  const expected = expectedMainInstances(deck);
  for (let seed = 1; seed <= 200; seed++) {
    const { opening } = unwrap(makeRandomOpening(deck, String(seed), createSeededRandom(seed)));
    const hand = opening.hand.map(entry => entry.card);
    const main = [...hand, ...opening.remaining.main];
    const all = [...main, ...opening.remaining.extra, ...opening.remaining.side];
    expect(hand).toHaveLength(5);
    expect(main).toHaveLength(deck.mainTotal);
    expect(new Set(all.map(card => card.instanceId)).size).toBe(all.length);
    expect(new Map(main.map(card => [card.instanceId, card.identity]))).toEqual(expected);
    for (const entry of deck.entries.main) {
      if ('konamiId' in entry) expect(countKnown(hand, entry.konamiId)).toBeLessThanOrEqual(entry.copies);
    }
    for (const section of ['extra', 'side'] as const) {
      const remaining: readonly CardInstance[] = opening.remaining[section];
      expect(remaining).toHaveLength(deck.entries[section].reduce((total, entry) => total + entry.copies, 0));
      for (const entry of deck.entries[section]) {
        if ('konamiId' in entry) expect(countKnown(remaining, entry.konamiId)).toBe(entry.copies);
      }
    }
  }
});
