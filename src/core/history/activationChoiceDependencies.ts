import type { ClauseAction, EffectClause, Selector } from '../catalog/definitions';
import { listProcessSubjects } from '../catalog/clauseSubjects';
import { checkSelectorIdentity } from '../judgment/checkSelector';
import { intersectSelectors } from '../judgment/intersectSelectors';
import type { LocatedCard } from '../state/cards';
import { findFieldOccurrence, isField } from '../state/locations';
import { countRecordedMatches } from '../state/recordedSelectorCount';
import { getEntryClauses } from '../operations/fieldEntry';
import type { CardProcess, ProcessContext, ResolvedProcess } from './activationProcessFacts';

type Zone = Selector['zones'][number];
type Move = Extract<ClauseAction, { kind: 'move' }>;

/** 先に選んだ素材は、使用時のゾーンを選択時のゾーンに限定しない。 */
export type BoardRead = Omit<Selector, 'zones'> & { zones?: readonly Zone[] };

function isFieldZone(zone: Zone) {
  return zone === 'monster' || zone === 'extraMonster' || zone === 'spellTrap'
    || zone === 'fieldSpell';
}

/** 処理時の選択範囲を、先に選んだカードの名前で絞る。 */
export function getSubjectScope(process: CardProcess) {
  const selector = process.action.selector;
  const choice = process.resolutionChoice;
  return intersectSelectors(selector, { zones: selector.zones, side: 'either',
    konamiIds: choice?.konamiIds, excludedKonamiIds: choice?.excludedKonamiIds });
}

/** 必要な処理が読む個体と、個体に関係なく占有状態を読むゾーンを挙げる。 */
export function getProcessReads(process: ResolvedProcess): BoardRead[] {
  if (process.kind === 'deckTop') return [{ side: 'either', zones: ['deck'] } satisfies Selector];
  const reads: BoardRead[] = [];
  const { action, materials } = process;
  const subject = getSubjectScope(process);
  if (subject) reads.push(subject.selector);
  if (materials) {
    reads.push({ side: 'either', konamiIds: materials.selector.konamiIds,
      excludedKonamiIds: materials.selector.excludedKonamiIds });
  }
  if (action.kind === 'summon' || action.kind === 'attach'
    || (action.kind === 'move' && action.to === 'material')) {
    reads.push({ side: 'either', zones: ['monster', 'extraMonster'] });
  }
  if (action.kind === 'move' && isFieldZone(action.to)) {
    reads.push({ side: 'either', zones: [action.to] });
  }
  if (action.selector.zones.some(isFieldZone) || materials) {
    reads.push({ side: 'either', zones: ['material'] });
  }
  return reads;
}

function canMoveRuleSource(context: ProcessContext, selector: Selector, source: LocatedCard) {
  if (!selector.zones.some(isFieldZone) || !isField(source.location)) return false;
  const card = findFieldOccurrence(context.state, { instanceId: source.instanceId,
    occurrenceId: source.location.occurrenceId }, context.evaluator);
  if (!card) return false;
  return checkSelectorIdentity(selector, card.identity, context.state, context.catalog, true)
    .every(([, matches]) => matches !== false);
}

function canAffectFieldRules(context: ProcessContext, from: Selector, zones: readonly Zone[],
  face?: 'up' | 'down') {
  if (zones.some(isFieldZone) && face !== 'down') {
    const ids = from.konamiIds;
    const relevant = context.catalog.cards.filter(card => !ids || ids.includes(card.konamiId));
    const entries = relevant.flatMap(card => card.effects.flatMap(getEntryClauses));
    if (entries.some(entry => !entry.zones || entry.zones.some(zone => zones.includes(zone)))) {
      return true;
    }
  }
  if (!from.zones.some(isFieldZone)) return false;
  return context.state.restrictions.some(({ definition, source }) =>
    ['whileFaceUp', 'whileOnField'].includes(definition.duration)
    && canMoveRuleSource(context, from, source));
}

function overlaps(context: ProcessContext, read: BoardRead, write: Selector) {
  const overlap = intersectSelectors(write, { ...read, zones: read.zones ?? write.zones });
  if (!overlap) return false;
  const { selector } = overlap;
  return !selector.konamiIds || selector.konamiIds.some(konamiId =>
    checkSelectorIdentity(selector, { kind: 'known', konamiId }, context.state, context.catalog,
      true).every(([, matches]) => matches !== false));
}

function movementMatters(context: ProcessContext, reads: readonly BoardRead[],
  from: Selector, into: Selector, earlier: readonly EffectClause[]) {
  if (reads.some(read => overlaps(context, read, from) || overlaps(context, read, into))) {
    return true;
  }
  if (canAffectFieldRules(context, from, into.zones, into.face)) return true;
  const readsZone = (zone: Zone) => reads.some(read => !read.zones || read.zones.includes(zone));
  if (from.zones.some(isFieldZone) && (readsZone('material') || readsZone('graveyard'))) {
    const canAttach = earlier.some(row => row.capability === 'supported'
      && (row.action.kind === 'attach'
        || (row.action.kind === 'move' && row.action.to === 'material')
        || (row.action.kind === 'summon' && row.action.materials?.to === 'material')));
    if (canAttach || context.state.cards.some(card => card.location.zone === 'material')) {
      return true;
    }
  }
  const hidden = [...from.zones, ...into.zones].filter(zone => zone === 'hand' || zone === 'deck');
  return context.state.cards.some(card => hidden.some(zone => zone === card.location.zone)
    && card.identity.kind === 'unresolved') && (readsZone('hand') || readsZone('deck'));
}

/** 場の制約の発生元を移動・無効にする可能性がない処理だけを通す。 */
export function preservesFieldRestriction(context: ProcessContext, clause: EffectClause,
  source: LocatedCard) {
  if (clause.capability !== 'supported') return false;
  const { action } = clause;
  if (action.kind === 'move' && isFieldZone(action.to)) return false;
  if (action.kind === 'summon' && action.materials) return false;
  if (action.kind === 'move' || action.kind === 'summon' || action.kind === 'attach'
    || action.kind === 'negateInstance') {
    return !canMoveRuleSource(context, action.selector, source);
  }
  return action.kind !== 'negateActivation' && action.kind !== 'negateEffect';
}

function destinations(move: Move, from: Selector) {
  const zones = [move.to];
  if ((move.reason === 'return' && (move.to === 'hand' || move.to === 'deck'))
    || (move.to === 'graveyard' && from.zones.some(isFieldZone))) zones.push('extra');
  return zones;
}

function readOmittedSubjects(context: ProcessContext,
  clause: Extract<EffectClause, { capability: 'supported' }>, selector: Selector,
  earlier: readonly EffectClause[]) {
  const subjects = listProcessSubjects(context.effect, clause);
  const choice = subjects.length === 1 ? subjects[0] : undefined;
  const chosen = choice && 'minimum' in choice ? choice.selector : undefined;
  const from = intersectSelectors(selector, { side: 'either', zones: selector.zones,
    konamiIds: chosen?.konamiIds, excludedKonamiIds: chosen?.excludedKonamiIds })?.selector;
  if (!from || earlier.some(row => row.phase === 'resolution' && (row.capability !== 'supported'
    || !['choose', 'checkPresence', 'payLifePoints'].includes(row.action.kind)))) return from;
  const { state, catalog, link, evaluator, triggerSource, declaredName } = context;
  const names = new Set<number>();
  let hasUnknown = false;
  const count = countRecordedMatches(state, catalog, from, 1, {
    actor: link.actor, source: link.source, evaluator, triggerSource, declaredName,
    observeCandidate(card) {
      if (card.identity.kind === 'known') names.add(card.identity.konamiId);
      else hasUnknown = true;
    },
  });
  if (count.kind === 'short') return;
  return !hasUnknown && names.size ? { ...from, konamiIds: [...names] } : from;
}

/** 省かれた処理が、後続で参照する札・素材・場所のいずれかを変え得るか調べる。 */
export function couldChangeChoiceBoard(context: ProcessContext, clause: EffectClause,
  reads: readonly BoardRead[]) {
  if (clause.capability !== 'supported') return true;
  const { action } = clause;
  const readsZone = (zone: Zone) => reads.some(read => !read.zones || read.zones.includes(zone));
  if (action.kind === 'declareName') return reads.some(read => read.relation === 'declaredName');
  if (action.kind === 'draw' || action.kind === 'banishTop' || action.kind === 'shuffle') {
    const destination = action.kind === 'banishTop' ? 'banished' : 'hand';
    return readsZone('deck') || readsZone(destination);
  }
  if (action.kind === 'restrict') {
    const { restriction } = action;
    return restriction.action !== 'activate' && restriction.affectedSide !== 'other'
      && reads.some(read => overlaps(context, read, restriction.forbidden));
  }
  if (!('selector' in action)) return true;
  const earlier = context.effect.clauses.slice(0, context.effect.clauses.indexOf(clause));
  const from = readOmittedSubjects(context, clause, action.selector, earlier);
  if (!from) return false;
  if (action.kind === 'reveal' || action.kind === 'negateInstance') {
    return reads.some(read => overlaps(context, read, from))
      || (action.kind === 'negateInstance' && canAffectFieldRules(context, from, []));
  }
  const into = { side: 'either', konamiIds: from.konamiIds,
    excludedKonamiIds: from.excludedKonamiIds } as const;
  if (action.kind === 'move') return movementMatters(context, reads, from, { ...into,
    zones: destinations(action, from), side: action.destinationSide ?? 'either',
    face: action.destinationFace }, earlier);
  if (action.kind === 'summon') {
    if (action.materials) {
      const [material] = listProcessSubjects(context.effect, clause, action.materials.choiceKey);
      if (!material || !('minimum' in material) || material.clauseKey !== clause.key) return true;
      if (movementMatters(context, reads, material.selector, { side: 'either',
        zones: [action.materials.to, 'extra'], konamiIds: material.selector.konamiIds }, earlier)) {
        return true;
      }
    }
    return movementMatters(context, reads, from, { ...into,
      zones: ['monster', 'extraMonster'] }, earlier);
  }
  const zones: Zone[] = [action.kind === 'attach' ? 'material' : 'graveyard'];
  return movementMatters(context, reads, from, { ...into, zones }, earlier);
}
