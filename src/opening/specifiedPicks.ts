import {
  OPENING_HAND_SIZE, startOpening, type DeckReference, type DeckVersion, type HandCardChoice,
  type HandUse, type OpeningResult, type SpecifiedOpeningRequest,
} from '../core';
import type { CardLookup } from '../deck';
import {
  getAnonymousLabel, getNamedLabel, openingMessages, refuseOpening,
} from './openingMessages';
import { isSameDeckVersion, toggleHandUse } from './recordedOpening';

/** 種類だけの枠の位置が変わっても、選択を別の版に引き継がない。 */
export interface SpecifiedPicks {
  readonly deck: DeckReference;
  readonly hand: SpecifiedOpeningRequest['hand'];
}

/** 選べる残り枚数が 0 になった候補も表示に残す。 */
export interface OpeningCandidate {
  card: HandCardChoice;
  label: string;
  available: number;
}

/** 現在の版で初手の指定を始める。 */
export function createSpecifiedPicks({ deckId, revision }: DeckReference): SpecifiedPicks {
  return { deck: { deckId, revision }, hand: [] };
}

function isSameChoice(left: HandCardChoice, right: HandCardChoice) {
  if (left.kind === 'card') return right.kind === 'card' && left.konamiId === right.konamiId;
  if (left.kind === 'entry') return right.kind === 'entry' && left.entryIndex === right.entryIndex;
  return right.kind === 'unregistered';
}

/** 変換後のメインデッキの登録順を使い、同じ種類の枠も別の候補として返す。 */
export function listOpeningCandidates(
  deck: DeckVersion, picks: SpecifiedPicks, getCard: CardLookup,
): OpeningResult<OpeningCandidate[]> {
  if (!isSameDeckVersion(deck, picks.deck)) {
    return refuseOpening('different-deck-version', ['deck']);
  }
  const candidates: OpeningCandidate[] = [];
  let unregistered = deck.mainTotal;
  function addCandidate(card: HandCardChoice, label: string, copies: number) {
    const picked = picks.hand.filter(entry => isSameChoice(entry.card, card)).length;
    candidates.push({ card, label, available: copies - picked });
  }
  for (const [entryIndex, entry] of deck.entries.main.entries()) {
    unregistered -= entry.copies;
    if ('konamiId' in entry) {
      const { konamiId } = entry;
      addCandidate({ kind: 'card', konamiId }, getNamedLabel(konamiId, getCard), entry.copies);
    } else {
      const label = getAnonymousLabel(entry.attributes);
      addCandidate({ kind: 'entry', entryIndex }, label, entry.copies);
    }
  }
  if (deck.registration === 'partial' && unregistered > 0) {
    addCandidate({ kind: 'unregistered' }, openingMessages.other, unregistered);
  }
  return { ok: true, value: candidates };
}

/** 選べる枚数と版を再確認して手札の末尾に加える。 */
export function pickOpeningCard(
  deck: DeckVersion, picks: SpecifiedPicks, card: HandCardChoice,
  getCard: CardLookup, use: HandUse = 'available',
): OpeningResult<SpecifiedPicks> {
  const candidates = listOpeningCandidates(deck, picks, getCard);
  if (!candidates.ok) return candidates;
  if (picks.hand.length >= OPENING_HAND_SIZE) return refuseOpening('hand-already-full', ['hand']);
  const candidate = candidates.value.find(item => isSameChoice(item.card, card));
  if (!candidate) return refuseOpening('not-main-candidate', ['hand', picks.hand.length]);
  if (candidate.available <= 0) {
    return refuseOpening('no-copies-left', ['hand', picks.hand.length], candidate.label);
  }
  return { ok: true, value: { ...picks, hand: [...picks.hand, { card, use }] } };
}

/** 選択順の位置（0 始まり）で 1 枚だけ外す。 */
export function unpickOpeningCard(
  picks: SpecifiedPicks, position: number,
): OpeningResult<SpecifiedPicks> {
  if (!picks.hand[position]) return refuseOpening('missing-hand-position', ['hand', position]);
  return { ok: true, value: { ...picks, hand: picks.hand.filter((_, i) => i !== position) } };
}

/** 指定途中の手札の使用指定を切り替える。 */
export function togglePickedUse(picks: SpecifiedPicks, position: number) {
  const hand = toggleHandUse(picks.hand, position);
  if (!hand.ok) return hand;
  return { ok: true, value: { ...picks, hand: hand.value } } as const;
}

/** 選択順と使用指定をそのままコアに渡し、作成結果または診断を返す。 */
export function makeSpecifiedOpening(deck: DeckVersion, picks: SpecifiedPicks, id: string) {
  if (!isSameDeckVersion(deck, picks.deck)) {
    return refuseOpening('different-deck-version', ['deck']);
  }
  return startOpening(deck, { method: 'specified', hand: picks.hand, id });
}
