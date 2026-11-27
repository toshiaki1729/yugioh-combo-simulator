import {
  createInitialState, startOpening, type DeckReference, type DeckVersion, type HandUse,
  type Opening, type OpeningResult, type RandomSource,
} from '../core';
import type { CardLookup } from '../deck';
import {
  getAnonymousLabel, getNamedLabel, openingMessages, refuseOpening,
} from './openingMessages';

/** 別のデッキで版の番号が同じ場合も区別する。 */
export function isSameDeckVersion(left: DeckReference, right: DeckReference) {
  return left.deckId === right.deckId && left.revision === right.revision;
}

/** 抽選に使う乱数と記録の識別子は呼び出し元が用意する。 */
export function makeRandomOpening(deck: DeckVersion, id: string, random: RandomSource) {
  return startOpening(deck, { method: 'sampled', id, random });
}

/** 指定中も作成後も、選んだ位置の使用指定だけを切り替える。 */
export function toggleHandUse<Card>(
  hand: readonly { card: Card; use: HandUse }[], position: number,
): OpeningResult<readonly { card: Card; use: HandUse }[]> {
  const entry = hand[position];
  if (!entry) return refuseOpening('missing-hand-position', ['hand', position]);
  const updated = [...hand];
  updated[position] = { ...entry, use: entry.use === 'available' ? 'reserved' : 'available' };
  return { ok: true, value: updated };
}

/** 引いた個体を保ち、使用指定を変えた記録から盤面を作り直す。 */
export function toggleOpeningUse(opening: Opening, position: number) {
  const hand = toggleHandUse(opening.hand, position);
  if (!hand.ok) return hand;
  const updated = { ...opening, hand: hand.value };
  return { ok: true, value: { opening: updated, state: createInitialState(updated) } } as const;
}

/** 枚数と手札は記録から読み、現在の版は版の比較にだけ使う。 */
export function summarizeOpening(opening: Opening, current: DeckReference, getCard: CardLookup) {
  const { main, extra, side } = opening.remaining;
  const remaining = {
    main: main.length, named: 0, kindOnly: 0, other: 0, extra: extra.length, side: side.length,
  };
  for (const { identity } of main) {
    if (identity.kind === 'known') remaining.named++;
    else if (identity.kind === 'anonymous' && identity.attributes.kinds?.length) {
      remaining.kindOnly++;
    } else remaining.other++;
  }
  const hand = opening.hand.map(({ card: { identity }, use }) => {
    let label = openingMessages.other;
    if (identity.kind === 'known') label = getNamedLabel(identity.konamiId, getCard);
    if (identity.kind === 'anonymous') label = getAnonymousLabel(identity.attributes);
    return { label, use };
  });
  return {
    hand, remaining, method: openingMessages.methods[opening.method],
    isFromEarlierVersion: !isSameDeckVersion(opening.deck, current),
  };
}
