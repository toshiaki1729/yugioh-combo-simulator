import { buildActivationPlacement, getCandidates, getRespondedLink, readCardProperties,
  type ClauseAction, type ClauseOutcome, type EffectClause,
  type FieldPlacement, type GameState, type InstanceId, type Location, type RecordedChoice,
  type Selector } from '../core';
import { getBoardCardName } from './board';
import { includeSummonCheck } from './auxiliaryDraft';
import { buildDeckTop } from './draftDeckTop';
import { pickDestination, pickHost, pickPlacement, readSide } from './draftPlacement';
import { checkSearchOrigin, listSearchOrigins, pickDeckCards } from './draftSearch';
import { draftProblem, locate, pick, pickCardName, pickOperand, pickOriginalCard, stopDraft }
  from './draftQuestions';
import type { DraftFrame, Walk } from './draftTypes';
import { checkDraftSelector, findDraftCard, isCardActivationLink, listDraftCards,
  listSelectorCandidates, pinEffect, type EffectFrame } from './effectCandidates';
import { moveMessages } from './moveMessages';
import { previewOperation } from './previewOperation';
import { findSummonMaterial, getReleasedMaterialDestination, listAttachedMaterials,
  releaseAttachedMaterials }
  from './summonMaterials';

type Card = GameState['cards'][number];
type Operations = ClauseOutcome['operations'];
type SelectedAction = Extract<ClauseAction, { selector: Selector }>;
type Entry = Extract<EffectClause, { capability: 'supported' }>;

function* buildSummon(frame: EffectFrame, entry: Entry, card: Card,
  action: Extract<ClauseAction, { kind: 'summon' }>): Walk<Operations> {
  const requirement = action.materials;
  const selection = frame.choices.find(row => row.choiceKey === requirement?.choiceKey);
  if (requirement && (!selection || !('cards' in selection))) {
    return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
  }
  const ids = selection && 'cards' in selection ? selection.cards : [];
  const zones = ['monster'] as FieldPlacement['zone'][];
  if (card.location.zone === 'extra') zones.push('extraMonster');
  const player = readSide(frame.actor, action.destinationSide);
  const isLink = readCardProperties(card.identity, frame.session.catalog).hasType('link');
  const face = action.method === 'special' && !action.treatedAs && !isLink ? undefined : 'up';
  const isSet = frame.procedure === 'monsterSet';
  const isNormal = frame.procedure === 'normal';
  const to = yield* pickPlacement(frame, card, zones, player, isSet ? 'down' : face, ids,
    false, isNormal ? 'attack' : undefined);
  const materials = [];
  const attached = listAttachedMaterials(frame.state, ids);
  const inherited = action.method === 'xyz' && requirement?.to === 'material'
    ? attached.map(row => row.instanceId) : [];
  for (const [i, id] of [...ids, ...inherited].entries()) {
    const material = findSummonMaterial(frame, id, selection, i);
    if (!material) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
    let target: Location;
    if (requirement!.to === 'material') {
      target = { zone: 'material', host: { instanceId: card.instanceId,
        occurrenceId: to.occurrenceId } };
    } else if (requirement!.to === 'graveyard' && material.owner) {
      target = getReleasedMaterialDestination(material, frame.session.catalog);
    } else {
      target = yield* pickDestination(frame, material, requirement!.to, material.owner,
        requirement!.face, false, { reason: 'material', cause: 'summonMaterial' });
    }
    materials.push({ card: locate(material), to: target });
  }
  const fields = { kind: 'summon', card: locate(card), to, materials } as const;
  const cleanup = action.method === 'xyz' ? [] : releaseAttachedMaterials(attached);
  if (action.asMonster) {
    const asMonster = { cause: 'effect' as const, effect: pinEffect(frame.effect),
      clauseKey: entry.key };
    return [...cleanup, { ...fields, method: 'special', asMonster }];
  }
  if (action.treatedAs) {
    return [...cleanup, { ...fields, method: 'special', treatedAs: action.treatedAs }];
  }
  return [...cleanup, { ...fields, method: action.method }];
}

function* buildMove(frame: EffectFrame, entry: Entry, card: Card,
  action: Extract<ClauseAction, { kind: 'move' }>): Walk<Operations> {
  const { reason, cause } = action;
  const field = ['monster', 'extraMonster', 'spellTrap', 'fieldSpell'].includes(action.to);
  const toActor = (action.to === 'hand' && reason === 'addToHand')
    || (reason === 'place' && action.to === 'deck');
  const directed = action.destinationSide || field || toActor;
  const player = directed ? readSide(frame.actor, action.destinationSide) : card.owner;
  const activation = cause === 'rule' && frame.phase === 'activation' && reason === 'place'
    && card.instanceId === frame.source.instanceId;
  const face = action.destinationFace ?? (activation ? 'up' : undefined);
  const to = yield* pickDestination(frame, card, action.to, player, face, activation, action);
  if (reason === 'place' && cause === 'effect' && to.zone === 'extraMonster') {
    return [{ kind: 'move', card: locate(card), reason, cause, to, placementEffect: {
      effect: pinEffect(frame.effect), clauseKey: entry.key, actor: frame.actor } }];
  }
  const move = { kind: 'move', card: locate(card), reason, cause, to } as const;
  if (activation && frame.link) return buildActivationPlacement(frame.state, frame.link, move);
  return [move];
}

/** 公開先と、抽選結果から判明した個体を記録する。 */
export function* buildReveal(frame: DraftFrame & Pick<EffectFrame, 'actor'>, card: Card,
  recipient?: 'actor' | 'other'):
  Walk<Operations> {
  const toPlayer = yield* pickPlayer(frame, recipient);
  const reveal = { kind: 'reveal', card: locate(card), toPlayer } as const;
  const ids = getCandidates(card, 'actual');
  if (ids.length <= 1) return [reveal];
  const observedInstanceId = yield* pickOriginalCard(frame, 'observedCard', ids);
  return [{ ...reveal, observedInstanceId }];
}

function* buildSelected(frame: EffectFrame, entry: Entry, action: SelectedAction,
  card: Card): Walk<Operations> {
  const { location, instanceId } = card;
  frame.legend = { ...frame.legend, operand: locate(card) };
  switch (action.kind) {
    case 'summon':
      yield* includeSummonCheck(frame, card);
      return yield* buildSummon(frame, entry, card, action);
    case 'move': return yield* buildMove(frame, entry, card, action);
    case 'attach': return [{ kind: 'attach', card: locate(card), host: yield* pickHost(frame) }];
    case 'detach': {
      if (location.zone !== 'material') {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      return [{ kind: 'detach', material: instanceId, host: location.host,
        to: yield* pickDestination(frame, card, 'graveyard', card.owner) }];
    }
    case 'reveal': return yield* buildReveal(frame, card, action.recipient);
    case 'negateInstance': {
      if (!('occurrenceId' in location)) {
        return yield* stopDraft(draftProblem(frame, 'draft-answer-invalid'));
      }
      const { selector, ...negation } = action;
      return [{ ...negation, occurrence: { instanceId, occurrenceId: location.occurrenceId } }];
    }
  }
}

function* pickActionOperand(frame: EffectFrame, action: SelectedAction): Walk<Card> {
  if (action.selector.zones.includes('deck')) {
    return (yield* pickDeckCards(frame, action.selector, 'operand', 1, 1)).selected[0];
  }
  const cards = listDraftCards(frame, action.selector.zones);
  const rows = listSelectorCandidates(frame, action.selector, cards);
  const candidates = action.kind === 'move' && action.cause === 'cost'
    ? rows.filter(row => action.selector.zones.includes(row.card.location.zone)) : rows;
  const selected = yield* pickOperand(frame, 'operand', candidates);
  return cards[rows.indexOf(selected)];
}

/** 対象のプレイヤーが定義で決まらない場合は入力を受ける。 */
export function* pickPlayer(frame: DraftFrame & Pick<EffectFrame, 'actor'>,
  side?: 'actor' | 'other') {
  if (side) return readSide(frame.actor, side);
  const players = [{ id: 'self' }, { id: 'opponent' }] as const;
  return (yield* pick(frame, 'recipient', players))[0].id;
}

function* buildUnselected(frame: EffectFrame, entry: Entry,
  action: Exclude<ClauseAction, SelectedAction>, choices: readonly RecordedChoice[],
  bound?: readonly InstanceId[]
): Walk<Operations> {
  const { actor, link } = frame;
  switch (action.kind) {
    case 'choose': case 'checkPresence': return [];
    case 'draw': case 'banishTop': return yield* buildDeckTop(frame, action, bound);
    case 'payLifePoints': return [{ kind: action.kind, player: readSide(actor, action.payer),
      amount: action.amount }];
    case 'shuffle': {
      const player = yield* pickPlayer(frame, action.ruleDeck);
      return [{ kind: 'shuffle', player, outcome: 'unknown' }];
    }
    case 'declareName': {
      const declarations = choices.filter(choice => choice.kind === 'declareName');
      if (!declarations.length) return [{ kind: 'declareName', player: actor, historyKey: entry.key,
        konamiId: yield* pickCardName(frame) }];
      return declarations.map(({ konamiId, choiceKey }) => {
        const choice = entry.choices.find(value => value.key === choiceKey);
        const historyKey = choice?.kind === 'declareName' && choice.distinctWithin || choiceKey;
        return { kind: 'declareName', player: actor, historyKey, konamiId };
      });
    }
    case 'negateActivation': case 'negateEffect': {
      const responded = getRespondedLink(frame.state, link);
      const links = frame.state.chain?.links.filter(row => row.status === 'pending'
        && row.link.id !== link?.id && (!action.link || row.link.id === responded?.id)) ?? [];
      const target = yield* pickOperand(frame, 'link', links.map(({ link: item }) => {
        const isCardActivation = item.effect.kind === 'playerDescribed'
          ? item.effect.domain === 'spellTrap' && item.effect.activation !== 'effect'
          : isCardActivationLink(frame.session, item);
        const card = findDraftCard(frame.state, item.source.instanceId);
        const name = card ? getBoardCardName(frame.session, card.identity) : moveMessages.unknown;
        return { id: item.id, effect: item.effect, card: item.source, number: item.number,
          isCardActivation,
          ...(isCardActivation && { label: moveMessages.cardActivationCandidate(name) }) };
      }));
      return [{ kind: action.kind, linkId: target.id }];
    }
    case 'restrict': {
      const definition = action.restriction;
      const source = frame.source;
      const issuer = definition.starts === 'fieldEntry' && 'controller' in source.location
        ? source.location.controller : actor;
      return [{ kind: 'applyRestriction', restriction: { id: frame.step.nextId('restriction'),
        definition, source, player: readSide(issuer, definition.affectedSide),
        startsAt: frame.step.id } }];
    }
  }
}

/** 選んだ個体を順に操作し、次の引数を尋ねる前に直前の結果を反映する。 */
export function* applyDraftAction(frame: EffectFrame, entry: Entry,
  choices: readonly RecordedChoice[], bound: readonly InstanceId[] | undefined,
  partial: boolean, totalSubjects?: number): Walk<void> {
  const { action } = entry;
  if (!('selector' in action)) {
    const operations = yield* buildUnselected(frame, entry, action, choices, bound);
    for (const operation of operations) yield* previewOperation(frame, operation, entry);
    return;
  }
  const usesSource = (frame.phase === 'procedure' && action.kind === 'summon')
    || action.selector.relation === 'effectSource';
  const operand = !bound && !usesSource ? yield* pickActionOperand(frame, action) : undefined;
  let ids = bound ?? [operand?.instanceId ?? frame.source.instanceId];
  const selectedOrigins = !operand && action.selector.zones.includes('deck')
    ? listSearchOrigins(frame, action.selector) : undefined;
  if (partial) {
    const cards = selectedOrigins && [...selectedOrigins.values()];
    const rows = listSelectorCandidates(frame, action.selector, cards)
      .filter(row => ids.includes(row.id));
    const maximum = Math.min(ids.length, (totalSubjects ?? ids.length) - 1);
    ids = (yield* pick(frame, 'partialCards', rows, 1, maximum)).map(row => row.id);
  }
  for (const [index, id] of ids.entries()) {
    const origins = selectedOrigins && index > 0 ? listSearchOrigins(frame, action.selector)
      : selectedOrigins;
    const card = operand ?? origins?.get(id) ?? listDraftCards(frame, action.selector.zones)
      .find(row => row.instanceId === id);
    if (!card) return yield* stopDraft(draftProblem(frame, 'draft-no-candidate'));
    if (action.kind !== 'reveal') yield* checkSearchOrigin(frame, card);
    const issue = checkDraftSelector(frame, action.selector, card);
    if (issue) return yield* stopDraft(issue.diagnostic);
    const operations = yield* buildSelected(frame, entry, action, card);
    for (const operation of operations) {
      const cleanup = action.kind === 'summon' && operation.kind === 'move';
      yield* previewOperation(frame, operation, cleanup ? undefined : entry);
    }
  }
}
