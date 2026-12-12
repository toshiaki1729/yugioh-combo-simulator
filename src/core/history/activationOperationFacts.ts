import type { ChoiceDefinition } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import { failOperation, type OperationFailure } from '../operations/operationMessages';
import type { RecordedOperation } from '../operations/operations';
import { extraDeckTypes, readCardProperties } from '../state/cardProperties';
import type { FieldPlacement, Location } from '../state/cards';
import type { GameState } from '../state/gameState';
import { createTrialOccurrenceId, isField, EXTRA_MONSTER_ZONE_COUNT, MAIN_MONSTER_ZONE_COUNT,
  matchesLocatedOccurrence, SPELL_TRAP_ZONE_COUNT } from '../state/locations';
import { getDepartureBanishment, listAttachedMaterials, getReleasedMaterialDestination }
  from '../operations/attachedMaterials';
import { readProcessDomain, type CardProcess, type ProcessContext } from './activationProcessFacts';
import { compareRecordedReferences } from '../state/recordedCards';
import { chooseCardSets, prepareOperand } from './activationProcessWitness';
import { getSummonDestinationFace, type ClauseOutcome } from './history';

type Card = GameState['cards'][number];
type Summon = Extract<RecordedOperation, { kind: 'summon' }>;
type SummonAction = Extract<CardProcess['action'], { kind: 'summon' }>;
type Move = Extract<CardProcess['action'], { kind: 'move' }>;
const otherPlayer = { self: 'opponent', opponent: 'self' } as const;

/** 召喚する個体とは別の、定義上の素材の選び方。 */
export type ProcessMaterials = Extract<ChoiceDefinition, { minimum: number }> & {
  bound?: readonly InstanceId[];
  choiceId: string;
};

function fieldPlacements(context: ProcessContext, card: Card, zone: FieldPlacement['zone'],
  player: Player, face: 'up' | 'down' = 'up'): FieldPlacement[] {
  const occurrenceId = isField(card.location) ? card.location.occurrenceId
    : createTrialOccurrenceId(context.state, context.link.committedAt, card.instanceId);
  const base = { controller: player, occurrenceId, face };
  if (zone === 'fieldSpell') return [{ ...base, zone, player, position: 'spellTrap' }];
  if (zone === 'extraMonster') {
    return Array.from({ length: EXTRA_MONSTER_ZONE_COUNT }, (_, slot) =>
      ({ ...base, zone, slot, position: face === 'up' ? 'attack' : 'defense' }));
  }
  if (zone === 'monster') {
    return Array.from({ length: MAIN_MONSTER_ZONE_COUNT }, (_, slot) =>
      ({ ...base, zone, player, slot, position: face === 'up' ? 'attack' : 'defense' }));
  }
  const slots = Array.from({ length: SPELL_TRAP_ZONE_COUNT }, (_, slot) => slot);
  const scale = face === 'up' && readCardProperties(card.identity, context.catalog)
    .hasType('pendulum') !== false;
  return slots.flatMap(slot => {
    const place = { ...base, zone, player, slot };
    const forms: FieldPlacement[] = [{ ...place, position: 'spellTrap' }];
    if (scale && (slot === 0 || slot === SPELL_TRAP_ZONE_COUNT - 1)) {
      forms.push({ ...place, position: 'pendulum' });
    }
    return forms;
  });
}

/** 素材の重ね先を、今の登場に結び付けて列挙する。 */
export function* listMaterialHosts(state: GameState) {
  for (const { instanceId, location } of state.cards) {
    if (location.zone === 'monster' || location.zone === 'extraMonster') {
      yield { instanceId, occurrenceId: location.occurrenceId };
    }
  }
}

function* moveDestinations(context: ProcessContext, action: Move, card: Card): Generator<Location> {
  const { to, destinationFace, reason } = action;
  const replacement = getDepartureBanishment(context.state, card, to);
  if (replacement && reason !== 'banish') {
    yield replacement;
    return;
  }
  const player = action.destinationSide === 'other' ? otherPlayer[context.link.actor]
    : context.link.actor;
  if (to === 'material') {
    for (const host of listMaterialHosts(context.state)) yield { zone: to, host };
    return;
  }
  if (to === 'monster' || to === 'extraMonster' || to === 'spellTrap' || to === 'fieldSpell') {
    for (const face of destinationFace ? [destinationFace] : ['up', 'down'] as const) {
      yield* fieldPlacements(context, card, to, player, face);
    }
    return;
  }
  const directed = !!action.destinationSide || (to === 'hand' && reason === 'addToHand')
    || (to === 'deck' && reason === 'place');
  const holder = directed ? player : card.owner;
  if (!holder) return;
  const traits = readCardProperties(card.identity, context.catalog);
  if (reason === 'return' && (to === 'hand' || to === 'deck')
    && traits.hasType(...extraDeckTypes)) {
    yield { zone: 'extra', player: holder, face: 'down' };
    return;
  }
  if (to === 'graveyard' && isField(card.location) && traits.hasType('pendulum')) {
    yield { zone: 'extra', player: holder, face: 'up' };
  }
  if (to === 'extra' || to === 'banished') {
    for (const face of destinationFace ? [destinationFace] : ['up', 'down'] as const) {
      yield { zone: to, player: holder, face };
    }
  } else yield { zone: to, player: holder };
}

function materialDestination(card: Card, operation: Summon,
  requirement: NonNullable<SummonAction['materials']>, context: ProcessContext):
  Location | undefined {
  const { to, face } = requirement;
  if (to === 'material') return { zone: to, host: { instanceId: operation.card.instanceId,
    occurrenceId: operation.to.occurrenceId } };
  if (card.owner === null || to === 'monster' || to === 'spellTrap' || to === 'fieldSpell'
    || to === 'extraMonster') return;
  if (to === 'graveyard') {
    return getReleasedMaterialDestination(card, context.catalog, context.state);
  }
  if (to === 'extra' || to === 'banished') {
    return { zone: to, player: card.owner, face: face ?? 'up' };
  }
  return { zone: to, player: card.owner };
}

function buildSummon(context: ProcessContext, action: SummonAction, card: Card,
  to: Summon['to'], materials: readonly Card[], clauseKey: string) {
  const { link } = context;
  const fields = { kind: 'summon', card, to, materials: [] } as const;
  let operation: Summon = { ...fields, method: action.method };
  if (action.asMonster && !link.effect.kind) {
    operation = { ...fields, method: 'special',
      asMonster: { cause: 'effect', effect: link.effect, clauseKey } };
  }
  if (action.treatedAs) operation = { ...fields, method: 'special', treatedAs: action.treatedAs };
  const inherited = action.method === 'xyz' && action.materials?.to === 'material'
    ? listAttachedMaterials(context.state, materials.map(row => row.instanceId)) : [];
  const allMaterials = [...materials, ...inherited];
  const placements = allMaterials.flatMap(material => {
    const destination = action.materials
      && materialDestination(material, operation, action.materials, context);
    return destination ? [{ card: material, to: destination }] : [];
  });
  if (placements.length !== allMaterials.length) {
    return failOperation('summon-material-invalid', card.instanceId);
  }
  return { ...operation, materials: placements };
}

type TrialOperation = ClauseOutcome['operations'][number] | OperationFailure
  | { summon: Summon; chosenMaterials: readonly InstanceId[] };

function summonPlacements(context: ProcessContext, action: SummonAction, card: Card) {
  const { link } = context;
  const player = action.destinationSide === 'other' ? otherPlayer[link.actor] : link.actor;
  const zones: FieldPlacement['zone'][] = ['monster'];
  if (card.location.zone === 'extra') zones.push('extraMonster');
  const canSet = action.method === 'special' && !action.treatedAs
    && !readCardProperties(card.identity, context.catalog).hasType('link');
  const defaultFaces = canSet ? ['up', 'down'] as const : ['up'] as const;
  const fixedFace = getSummonDestinationFace(action, 'resolution', context.evaluator);
  const faces = fixedFace ? [fixedFace] : defaultFaces;
  return faces.flatMap(face =>
    zones.flatMap(zone => fieldPlacements(context, card, zone, player, face)));
}

function* summonOperations(context: ProcessContext, process: CardProcess,
  action: SummonAction, card: Card): Generator<TrialOperation> {
  const { state, catalog, evaluator, link, triggerSource, declaredName } = context;
  const placements = summonPlacements(context, action, card);
  const choice = process.materials;
  const eligible: Card[] = [];
  if (choice) {
    const selector = choice.bound ? { side: 'either' as const,
      zones: [...new Set(state.cards.map(row => row.location.zone))] } : choice.selector;
    const materials = readProcessDomain(context, { kind: 'cards', action: { kind: 'move',
      cause: 'summonMaterial', reason: 'material', to: 'graveyard', selector },
      selection: { selector }, minimum: Math.max(1, choice.minimum), bound: choice.bound,
      clauseKey: process.clauseKey });
    if (choice.minimum && materials.availability.kind === 'disproved') return;
    if (materials.availability.kind === 'undecidable' && materials.availability.cause === 'fact') {
      yield { ok: false, status: '情報不足', diagnostic: materials.availability.finding };
    }
    for (const operand of materials.candidates) {
      if (operand.instanceId === card.instanceId || (choice.bound && !choice.bound.some(id =>
        compareRecordedReferences(state, id, operand.instanceId) === 'same'))) continue;
      const bound = prepareOperand(context, operand);
      if (!bound) continue;
      if (!bound.ok) { yield bound; continue; }
      const issue = checkSelector(bound.value, selector, bound.card, catalog, link.actor,
        link.source, declaredName, triggerSource, undefined, evaluator);
      if (!issue) eligible.push(bound.card);
      else if (issue.status === '情報不足') yield issue;
    }
  }
  const minimum = choice?.bound?.length ?? choice?.minimum ?? 0;
  const maximum = choice?.bound?.length ?? choice?.maximum ?? 0;
  const source = action.materials?.requiresSource
    ? eligible.find(row => matchesLocatedOccurrence(row, link.source, evaluator)) : undefined;
  if (action.materials?.requiresSource && !source) return;
  const others = source ? eligible.filter(row => row !== source) : eligible;
  for (let count = minimum; count <= Math.min(maximum, eligible.length); count++) {
    if (source && count === 0) continue;
    for (const materials of chooseCardSets(others, count, 0, source ? [source] : [])) {
      if (choice?.bound?.some(id => !materials.some(material =>
        compareRecordedReferences(state, id, material.instanceId) === 'same'))) continue;
      for (const to of placements) {
        const result = buildSummon(context, action, card, to, materials, process.clauseKey);
        yield 'diagnostic' in result ? result
          : { summon: result, chosenMaterials: materials.map(material => material.instanceId) };
      }
    }
  }
}

/** 解決節の個体と行き先から、共通の操作判定に渡す具体的な候補を作る。 */
export function* listProcessOperations(context: ProcessContext, process: CardProcess,
  card: Card): Generator<TrialOperation> {
  const { link, state } = context;
  const { location, instanceId } = card;
  const { action, clauseKey } = process;
  switch (action.kind) {
    case 'move':
      if (!card.owner && !action.destinationSide) {
        yield failOperation('card-owner-unknown', instanceId);
      }
      for (const to of moveDestinations(context, action, card)) {
        if (action.reason === 'place' && action.cause === 'effect' && to.zone === 'extraMonster'
          && !link.effect.kind) {
          yield { kind: 'move', reason: 'place', cause: 'effect', card, to,
            placementEffect: { effect: link.effect, actor: link.actor, clauseKey } };
        } else yield { kind: 'move', reason: action.reason, cause: action.cause, card, to };
      }
      return;
    case 'summon': yield* summonOperations(context, process, action, card); return;
    case 'attach':
      for (const host of listMaterialHosts(state)) yield { kind: 'attach', card, host };
      return;
    case 'detach':
      if (location.zone === 'material' && card.owner) yield { kind: 'detach', material: instanceId,
        host: location.host, to: { zone: 'graveyard', player: card.owner } };
      return;
    case 'negateInstance':
      if (isField(location)) {
        const { selector, ...negation } = action;
        yield { ...negation, occurrence: { instanceId, occurrenceId: location.occurrenceId } };
      }
      return;
    case 'reveal':
      yield { kind: 'reveal', card,
        toPlayer: action.recipient === 'actor' ? link.actor : otherPlayer[link.actor] };
  }
}
