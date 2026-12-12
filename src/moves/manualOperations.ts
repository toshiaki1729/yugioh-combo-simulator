import { findPendingDisposal, getDepartureBanishment, type ClauseOutcome, type GameState,
  type Location, type Player, type Selector } from '../core';
import { buildReveal, pickPlayer } from './draftActions';
import { pickDeckResult } from './draftDeckTop';
import { pickDestination, pickFace, pickHost, pickPlacement } from './draftPlacement';
import { cardCandidate, draftProblem, locate, pick, pickCardName, pickOperand, stopDraft }
  from './draftQuestions';
import { listSearchOptions, pickDeckCards } from './draftSearch';
import type { DraftFrame, Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';
import { manualMessages as messages } from './manualMessages';

type Card = GameState['cards'][number];
type Operation = ClauseOutcome['operations'][number];
type Kind = keyof typeof messages.kinds;

/** 手動操作に必要な盤面と手順内の採番。効果定義の有無には依存しない。 */
export type ManualFrame = DraftFrame & Pick<EffectFrame, 'actor' | 'step' | 'phase' | 'source'>;

/** 語彙表の値を表示し、回答には対応するキーを残す。 */
export function listVocabulary<K extends string>(labels: Record<K, string>) {
  return (Object.keys(labels) as K[]).map(id => ({ id, label: labels[id] }));
}

function* pickZone(frame: ManualFrame, zones: readonly Location['zone'][]) {
  const rows = zones.map(id => ({ id, label: messages.zones[id] }));
  return (yield* pickOperand(frame, 'destination', rows)).id;
}

function* chooseCard(frame: ManualFrame, cards?: readonly Card[]) {
  if (!cards) {
    const search = { ...frame, choices: [],
      get state() { return frame.state; }, set state(value) { frame.state = value; } };
    const selector = manualSelector(frame);
    const { selected } = yield* pickDeckCards(search, selector, 'operand', 1, 1);
    return selected[0];
  }
  const rows = cards.map(value => ({ ...cardCandidate(frame, value), value }));
  return (yield* pickOperand(frame, 'operand', rows)).value;
}

function manualSelector(frame: ManualFrame): Selector {
  const zones = Object.keys(messages.zones) as Location['zone'][];
  if (frame.legend.reason === 'addToHand') {
    return { zones: zones.filter(zone => zone !== 'side'), side: 'actor' };
  }
  return { zones, side: 'either' };
}

function* moveCard(frame: ManualFrame): Walk<Operation> {
  const [{ id: reason }] = yield* pick(frame, 'moveReason', listVocabulary(messages.reasons));
  const cause = frame.phase === 'resolution' ? 'effect'
    : (yield* pick(frame, 'moveCause', listVocabulary(messages.causes)))[0].id;
  frame.legend = { ...frame.legend, reason, cause };
  if (reason === 'addToHand') frame.legend.destination = 'hand';
  const card = yield* chooseCard(frame);
  if (reason === 'place' && findPendingDisposal(frame.state, card)?.disposalNode === frame.step.id
    && (card.location.zone === 'spellTrap' || card.location.zone === 'fieldSpell')) {
    return { kind: 'move', card: locate(card), cause, reason, to: { ...card.location,
      face: 'down', position: 'spellTrap' } };
  }
  const destinations = { addToHand: ['hand'], discard: ['graveyard'], banish: ['banished'],
    return: ['deck', 'extra'], place: ['spellTrap', 'fieldSpell'], send: ['graveyard', 'extra'],
    release: ['graveyard', 'extra'], destroy: ['graveyard', 'extra'] } as const;
  frame.legend = { ...frame.legend, operand: locate(card) };
  const replacement = getDepartureBanishment(frame.state, card, destinations[reason][0]);
  if (replacement && reason !== 'banish') {
    return { kind: 'move', card: locate(card), cause, reason, to: replacement };
  }
  const zone = yield* pickZone(frame, destinations[reason]);
  const player = reason === 'place' || reason === 'addToHand' ? frame.actor : card.owner;
  const to = yield* pickDestination(frame, card, zone, player,
    reason === 'place' ? 'down' : undefined, false, { cause, reason });
  return { kind: 'move', card: locate(card), cause, reason, to };
}

function* summonCard(frame: ManualFrame): Walk<Operation> {
  const methods = listVocabulary(messages.methods).filter(row => row.id !== 'pendulum');
  const [{ id: method }] = yield* pick(frame, 'summonMethod', methods);
  frame.legend = { ...frame.legend, method };
  const card = yield* chooseCard(frame);
  frame.legend = { ...frame.legend, operand: locate(card) };
  const { byAnswer } = listSearchOptions({ ...frame, choices: [] }, manualSelector(frame));
  const candidates = [...byAnswer].filter(([, value]) => value.instanceId !== card.instanceId)
    .map(([id, value]) => ({ ...cardCandidate(frame, value), id, value }));
  const selected = yield* pick(frame, 'materials', candidates, 0, candidates.length);
  const zones = card.location.zone === 'extra' ? ['monster', 'extraMonster'] as const
    : ['monster'] as const;
  const face = method === 'special' || method === 'normal' ? undefined : 'up';
  const position = method === 'normal' ? 'attack' : undefined;
  const to = yield* pickPlacement(frame, card, zones, frame.actor, face,
    selected.map(row => row.card.instanceId), false, position);
  const materials = [];
  for (const row of selected) {
    let destination: Location;
    if (method === 'xyz') destination = { zone: 'material',
      host: { instanceId: card.instanceId, occurrenceId: to.occurrenceId } };
    else {
      frame.legend = { ...frame.legend, operand: row.card };
      const isTributeOrMaterial = method === 'normal' || method === 'synchro' || method === 'link';
      const zones: Location['zone'][] = isTributeOrMaterial ? ['graveyard', 'extra']
        : ['graveyard', 'extra', 'deck', 'banished'];
      const zone = yield* pickZone(frame, zones);
      destination = yield* pickDestination(frame, row.value, zone, row.value.owner, undefined,
        false, { reason: 'material', cause: 'summonMaterial' });
    }
    materials.push({ card: row.card, to: destination });
  }
  return { kind: 'summon', method, card: locate(card), to, materials };
}

/** 次に選んだ一操作の引数を、そこまでの操作を適用した盤面から組み立てる。 */
export function* buildManualOperation(frame: ManualFrame, kind: Kind, drawPlayer: Player):
  Walk<Operation> {
  switch (kind) {
    case 'move': return yield* moveCard(frame);
    case 'summon': return yield* summonCard(frame);
    case 'attach': return { kind, card: locate(yield* chooseCard(frame)),
      host: yield* pickHost(frame) };
    case 'detach': {
      const card = yield* chooseCard(frame, frame.state.cards.filter(
        row => row.location.zone === 'material'));
      if (card.location.zone !== 'material') return yield* stopDraft(draftProblem(frame,
        'draft-answer-invalid'));
      const zone = yield* pickZone(frame, ['graveyard', 'extra', 'deck', 'banished']);
      return { kind, material: card.instanceId, host: card.location.host,
        to: yield* pickDestination(frame, card, zone, card.owner) };
    }
    case 'reveal': return (yield* buildReveal(frame, yield* chooseCard(frame)))[0];
    case 'draw': return { kind, player: drawPlayer,
      results: [yield* pickDeckResult(frame, kind, undefined, drawPlayer)] };
    case 'banishTop': return { kind, player: frame.actor, face: yield* pickFace(frame),
      results: [yield* pickDeckResult(frame, kind)] };
    case 'shuffle': return { kind, player: yield* pickPlayer(frame), outcome: 'unknown' };
    case 'declareName': return { kind, player: frame.actor, historyKey: frame.step.id,
      konamiId: yield* pickCardName(frame) };
    case 'payLifePoints': {
      const answer = yield { ...frame.legend, kind: 'amount', minimum: 1,
        maximum: frame.state.players[frame.actor].lifePoints, candidates: [] };
      if (answer.kind !== 'amount') return yield* stopDraft(draftProblem(frame,
        'draft-answer-invalid'));
      return { kind, player: frame.actor, amount: answer.value };
    }
  }
}
