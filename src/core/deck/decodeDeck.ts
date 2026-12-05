import { decodeRulesContext } from '../catalog/decodeEvidence';
import type { Decoder, RecordPath } from '../decoding/decoder';
import {
  array, byPresence, literals, object, optional, readCount, readPositive, readString, variants,
} from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { handUse } from '../decoding/vocabulary';
import { decodeCardAttributes, decodeCardInstance } from '../state/decodeCards';
import type { DeckReference, DeckRegistration, DeckVersion, Opening } from './deck';

import type { RulesContext } from '../catalog/evidence';
import { findRuleNameGroup, getCopyLimit } from './copyRules';
const sections = ['main', 'extra', 'side'] as const;

function deckSections<T>(decode: Decoder<T>) {
  const entries = array(decode);
  return object({ main: entries, extra: entries, side: entries });
}

const referenceFields = { deckId: readString, revision: readString };
/** 構築の識別子と改訂版を読む。 */
const decodeDeckReference: Decoder<DeckReference> = object(referenceFields);
const named = { konamiId: readPositive, copies: readPositive };
const certainty = literals('exact', 'minimum');
const partialEntry = byPresence('konamiId', object({ ...named, certainty }),
  object({ certainty, attributes: decodeCardAttributes, copies: readPositive }));
const registrations = {
  full: { entries: deckSections(object(named)) }, partial: { entries: deckSections(partialEntry) },
};

function checkEntries(
  registration: DeckRegistration, path: RecordPath, context?: RulesContext,
) {
  const totals = new Map<number, number>();
  for (const section of sections) {
    const seen = new Set<number>();
    for (const [index, entry] of registration.entries[section].entries()) {
      if (!('konamiId' in entry)) continue;
      const position = [...path, 'entries', section, index];
      if (seen.has(entry.konamiId)) {
        return fail('duplicate-id', [...position, 'konamiId'], String(entry.konamiId));
      }
      seen.add(entry.konamiId);
      const name = findRuleNameGroup(context, entry.konamiId)?.nameId ?? entry.konamiId;
      const sum = (totals.get(name) ?? 0) + entry.copies;
      totals.set(name, sum);
      const maximum = getCopyLimit(context, entry.konamiId);
      if (context && sum > maximum) {
        return fail('copy-limit-exceeded', [...position, 'copies'], String(maximum));
      }
    }
  }
}

/** 全部登録と部分登録を区別し、登録枚数の確かさを保つ。 */
const decodeDeckRegistration: Decoder<DeckRegistration> = (input, path = []) => {
  const result = variants('registration', {}, registrations)(input, path);
  return result.ok ? checkEntries(result.value, path) ?? result : result;
};

const version = variants('registration', {
  ...referenceFields, context: decodeRulesContext, mainTotal: readCount,
}, registrations);

/** 同じカードの登録枚数を全区分で合計し、この版の上限と照合する。 */
const decodeDeckVersion: Decoder<DeckVersion> = (input, path = []) => {
  const result = version(input, path);
  if (!result.ok) return result;
  const deck = result.value;
  const invalid = checkEntries(deck, path, deck.context);
  if (invalid) return invalid;
  const sum = deck.entries.main.reduce((total, entry) => total + entry.copies, 0);
  if (sum > deck.mainTotal || (deck.registration === 'full' && sum !== deck.mainTotal)) {
    return fail('main-total-mismatch', [...path, 'mainTotal'], String(sum));
  }
  return result;
};

const opening = object({
  id: readString, deck: decodeDeckReference, registeredDeck: decodeDeckRegistration,
  rulesContext: optional(decodeRulesContext),
  method: literals('specified', 'sampled'),
  hand: array(object({ card: decodeCardInstance, use: handUse })),
  remaining: deckSections(decodeCardInstance),
});

/** 保存された初手と残りのデッキで、個体の重複を調べる。 */
const decodeOpening: Decoder<Opening> = (input, path = []) => {
  const result = opening(input, path);
  if (!result.ok) return result;
  const { hand, remaining } = result.value;
  const instances = [
    ...hand.map(({ card }, i) => ({ card, path: [...path, 'hand', i, 'card'] })),
    ...sections.flatMap(section => remaining[section].map((card, i) =>
      ({ card, path: [...path, 'remaining', section, i] }))),
  ];
  const seen = new Set<string>();
  for (const entry of instances) {
    const id = entry.card.instanceId;
    if (seen.has(id)) return fail('duplicate-id', [...entry.path, 'instanceId'], id);
    seen.add(id);
  }
  return result;
};

export { decodeDeckReference, decodeDeckRegistration, decodeDeckVersion, decodeOpening };
