import type { CardInstance } from '../state/cards';
import type { DeckVersion, HandUse, Opening } from './deck';
import type { DeckInstances } from './deckInstances';
import { createDeckInstances, snapshotRegistration, sumMainEntries } from './deckInstances';
import { failOpening } from './openingMessages';
import type {
  HandCardChoice, OpeningRequest, OpeningResult, SampledOpeningRequest, SpecifiedOpeningRequest,
} from './openingRequest';
import { OPENING_HAND_SIZE } from './openingRequest';

type Hand = Opening['hand'];
type Drawn = { hand: Hand; main: CardInstance[] };
type Pools = { byEntry: CardInstance[][]; unregistered: CardInstance[] };

function checkDeckSize(deck: DeckVersion) {
  const sum = sumMainEntries(deck);
  const isMismatch = deck.registration === 'full' ? sum !== deck.mainTotal : sum > deck.mainTotal;
  if (isMismatch) {
    return failOpening('main-total-mismatch', ['mainTotal'], { sum, total: deck.mainTotal });
  }
  if (deck.mainTotal < OPENING_HAND_SIZE) {
    const facts = { total: deck.mainTotal, handSize: OPENING_HAND_SIZE };
    return failOpening('deck-too-small', ['mainTotal'], facts);
  }
}

function findNamedEntry(deck: DeckVersion, section: 'main' | 'extra' | 'side', konamiId: number) {
  const entries: readonly object[] = deck.entries[section];
  return entries.findIndex(entry => 'konamiId' in entry && entry.konamiId === konamiId);
}

function failMissingCard(deck: DeckVersion, konamiId: number, position: number) {
  const path = ['hand', position - 1, 'card', 'konamiId'];
  const facts = { position, konamiId };
  const detail = String(konamiId);
  if (findNamedEntry(deck, 'extra', konamiId) >= 0) {
    return failOpening('card-in-extra-deck', path, facts, detail);
  }
  if (findNamedEntry(deck, 'side', konamiId) >= 0) {
    return failOpening('card-in-side-deck', path, facts, detail);
  }
  return failOpening('card-not-registered', path, facts, detail);
}

function takeFromEntry(
  deck: DeckVersion, pools: Pools, entryIndex: number, position: number,
): OpeningResult<CardInstance> {
  const card = pools.byEntry[entryIndex]?.shift();
  if (card) return { ok: true, value: card };
  const entry = deck.entries.main[entryIndex];
  const path = ['hand', position - 1, 'card'];
  if (!entry) {
    return failOpening('entry-not-found', [...path, 'entryIndex'], {
      position, entryNumber: entryIndex + 1 }, String(entryIndex));
  }
  if ('konamiId' in entry) {
    const facts = { position, konamiId: entry.konamiId, limit: entry.copies };
    return failOpening('card-copies-exceeded', path, facts, String(entry.konamiId));
  }
  const facts = { position, entryNumber: entryIndex + 1, limit: entry.copies };
  return failOpening('entry-copies-exceeded', path, facts, String(entryIndex));
}

function takeChoice(
  deck: DeckVersion, pools: Pools, choice: HandCardChoice, position: number,
  unregisteredCount: number,
): OpeningResult<CardInstance> {
  if (choice.kind === 'card') {
    const entryIndex = findNamedEntry(deck, 'main', choice.konamiId);
    if (entryIndex < 0) return failMissingCard(deck, choice.konamiId, position);
    return takeFromEntry(deck, pools, entryIndex, position);
  }
  if (choice.kind === 'entry') return takeFromEntry(deck, pools, choice.entryIndex, position);
  const card = pools.unregistered.shift();
  if (card) return { ok: true, value: card };
  const facts = { position, limit: unregisteredCount };
  return failOpening('unregistered-copies-exceeded', ['hand', position - 1, 'card'], facts);
}

function drawSpecified(
  deck: DeckVersion, instances: DeckInstances, request: SpecifiedOpeningRequest,
): OpeningResult<Drawn> {
  if (request.hand.length !== OPENING_HAND_SIZE) {
    const facts = { expected: OPENING_HAND_SIZE, actual: request.hand.length };
    return failOpening('hand-size-mismatch', ['hand'], facts, String(request.hand.length));
  }
  const pools: Pools = {
    byEntry: instances.main.byEntry.map(cards => [...cards]),
    unregistered: [...instances.main.unregistered],
  };
  const hand: { card: CardInstance; use: HandUse }[] = [];
  for (const [index, { card: choice, use }] of request.hand.entries()) {
    const unregisteredCount = instances.main.unregistered.length;
    const taken = takeChoice(deck, pools, choice, index + 1, unregisteredCount);
    if (!taken.ok) return taken;
    hand.push({ card: taken.value, use });
  }
  return { ok: true, value: { hand, main: [...pools.byEntry.flat(), ...pools.unregistered] } };
}

function checkReservedIndexes(indexes: readonly number[]) {
  for (const [index, handIndex] of indexes.entries()) {
    if (Number.isInteger(handIndex) && handIndex >= 0 && handIndex < OPENING_HAND_SIZE) continue;
    const facts = { position: handIndex + 1, handSize: OPENING_HAND_SIZE };
    return failOpening('reserved-index-out-of-range', ['reservedHandIndexes', index], facts,
      String(handIndex));
  }
}

function drawSampled(
  instances: DeckInstances, request: SampledOpeningRequest,
): OpeningResult<Drawn> {
  const reservedIndexes = request.reservedHandIndexes ?? [];
  const invalid = checkReservedIndexes(reservedIndexes);
  if (invalid) return invalid;
  const main = [...instances.main.byEntry.flat(), ...instances.main.unregistered];
  const hand: { card: CardInstance; use: HandUse }[] = [];
  while (hand.length < OPENING_HAND_SIZE) {
    const exclusiveMax = main.length;
    const value = request.random(exclusiveMax);
    if (!Number.isInteger(value) || value < 0 || value >= exclusiveMax) {
      const facts = { value, exclusiveMax };
      return failOpening('invalid-random-value', ['random'], facts, String(value));
    }
    const [card] = main.splice(value, 1) as [CardInstance];
    const use = reservedIndexes.includes(hand.length) ? 'reserved' : 'available';
    hand.push({ card, use });
  }
  return { ok: true, value: { hand, main } };
}

/** 構築の版の全個体を作り、指定または無作為の初手と残りのデッキを保存用の記録にする。 */
export function createOpening(deck: DeckVersion, request: OpeningRequest): OpeningResult<Opening> {
  const invalidDeck = checkDeckSize(deck);
  if (invalidDeck) return invalidDeck;
  const instances = createDeckInstances(deck);
  const drawn = request.method === 'specified'
    ? drawSpecified(deck, instances, request) : drawSampled(instances, request);
  if (!drawn.ok) return drawn;
  return { ok: true, value: {
    id: request.id, deck: { deckId: deck.deckId, revision: deck.revision },
    ...((deck.context.copyLimits || deck.context.ruleNameGroups) && { rulesContext: deck.context }),
    registeredDeck: snapshotRegistration(deck), method: request.method, hand: drawn.value.hand,
    remaining: { main: drawn.value.main, extra: [...instances.extra], side: [...instances.side] },
  } };
}
