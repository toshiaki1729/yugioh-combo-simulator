import type { Catalog, EffectClause, EffectDefinition, EffectReference, RestrictionDefinition }
  from '../catalog/definitions';
import { CURRENT_EVALUATOR_VERSION, type ClauseOutcome, type FieldEntryRecord }
  from '../history/history';
import type { Judgment } from '../judgment/judgment';
import { findEffectDefinition } from './effectPlacement';
import { matchesRecord } from '../decoding/recordEquality';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import type { ActiveRestriction } from './operations';
import type { NodeId, OccurrenceId } from '../identifiers';
import type { FieldPlacement } from '../state/cards';
import { failOperation, type OperationFailure } from './operationMessages';

/** ゾーンを移った場合も、その制約が新たに有効になる登場だけを調べる。 */
export function isRestrictionSource(location: GameState['cards'][number]['location'],
  definition: RestrictionDefinition): location is FieldPlacement {
  return isField(location) && location.face === 'up'
    && (!definition.sourceZones || definition.sourceZones.includes(location.zone));
}

/** この一手の登場で見つかった効果を、確定時の版と照合する。 */
export interface FieldEntryContext {
  records: FieldEntryRecord[];
  evaluator: string;
  inspected?: Map<EffectDefinition, EffectReference>;
  occurrences?: Map<OccurrenceId, Set<EffectDefinition>>;
  pinned?: readonly EffectDefinition[];
  byOccurrence?: ReadonlyMap<OccurrenceId, readonly EffectDefinition[]>;
  archived?: readonly FieldEntryRecord[];
  skipped?: ReadonlySet<EffectClause>;
  phase?: ClauseOutcome['phase'] | null;
  bound?: readonly EffectDefinition[];
}

/** 登場したカードのゾーンに応じて適用する制約と未確認の節を返す。 */
export function getEntryClauses(effect: EffectDefinition) {
  if (effect.timing.opportunity !== 'continuous') return [];
  return effect.clauses.flatMap(clause => {
    if (!clause.isMandatory) return [];
    const rule = clause.capability === 'supported' && clause.action.kind === 'restrict'
      && clause.action.restriction.starts === 'fieldEntry' ? clause.action.restriction : undefined;
    const zones = clause.capability === 'unsupported' ? clause.fieldEntryZones : rule?.sourceZones;
    if (!rule && !zones) return [];
    return [{ clause, zones, rule }];
  });
}

function getEntryEffects(catalog: Catalog, id: number, occurrence: OccurrenceId,
  context?: FieldEntryContext) {
  const scoped = context?.byOccurrence?.get(occurrence);
  if (scoped) return scoped.filter(effect => effect.konamiId === id);
  if (context?.pinned) return context.pinned.filter(effect => effect.konamiId === id);
  const bound = context?.bound?.filter(effect => effect.konamiId === id) ?? [];
  const current = catalog.cards.find(card => card.konamiId === id)?.effects ?? [];
  // 登場ごとの記録がない旧版でも、その手順の節が参照した版は確定している。
  return [...bound, ...current.filter(def => !bound.some(pin => pin.effectKey === def.effectKey
    && pin.domain === def.domain))];
}

function getRequirements(catalog: Catalog, id: number, location: FieldPlacement,
  prior: GameState['cards'][number]['location'] | undefined, context?: FieldEntryContext) {
  const { occurrenceId } = location;
  const inspected = context?.occurrences?.get(occurrenceId) ?? new Set<EffectDefinition>();
  context?.occurrences?.set(occurrenceId, inspected);
  return getEntryEffects(catalog, id, occurrenceId, context).flatMap(effect => {
    const entries = getEntryClauses(effect);
    if (!entries.length && !effect.fusionMaterials && !effect.summonPolicy) return [];
    const { konamiId, revision, domain, printedLabel, effectKey } = effect;
    const pin = { konamiId, revision, domain, printedLabel, effectKey };
    context?.inspected?.set(effect, pin);
    inspected.add(effect);
    return entries.filter(({ clause, rule, zones }) => {
      if (context?.skipped?.has(clause) || (zones && !zones.includes(location.zone))) return false;
      const wasActive = prior && isField(prior) && prior.face === 'up'
        && (!zones || zones.includes(prior.zone));
      if (wasActive) return false;
      // 同じ制約の手順用と解決用の節は、その手で処理する方に結び付ける。
      return !rule || !context?.phase || clause.phase === context.phase
        || !entries.some(row => row.clause.phase === context.phase
          && matchesRecord(rule, row.rule));
    }).map(row => ({ ...row, pin }));
  });
}

type EnteringCard = Pick<GameState['cards'][number], 'location' | 'identity' | 'instanceId'>;

function findEntryRequirements(catalog: Catalog, { location, identity, instanceId }: EnteringCard,
  before: GameState['cards'], context?: FieldEntryContext) {
  if (!isField(location) || location.face !== 'up' || identity.kind !== 'known') return [];
  const prior = before.find(card => isField(card.location)
    && card.location.occurrenceId === location.occurrenceId)?.location;
  if (prior && isField(prior) && prior.face === 'up' && prior.zone === location.zone) return [];
  return getRequirements(catalog, identity.konamiId, location, prior, context)
    .map(row => ({ ...row, source: { instanceId, location } }));
}

/** 現行の定義を使い、この登場・ゾーン・処理段階で有効になる節を調べる。 */
export function getFieldEntryRequirements(catalog: Catalog, card: EnteringCard,
  before: GameState['cards'], phase: ClauseOutcome['phase']) {
  return findEntryRequirements(catalog, card, before,
    { records: [], phase, evaluator: CURRENT_EVALUATOR_VERSION });
}

function* getMissingEntries(state: GameState, before: GameState['cards'], catalog: Catalog,
  context?: FieldEntryContext) {
  if (state.cards === before) return;
  for (const card of state.cards) {
    for (const { clause, rule, pin, source } of findEntryRequirements(catalog, card, before,
      context)) {
      const { instanceId, location } = source;
      const record: FieldEntryRecord = {
        source: { instanceId, occurrenceId: location.occurrenceId },
        effect: pin, clauseKey: clause.key,
        capability: rule ? 'restriction' : 'unsupported' };
      if (context && !context.records.some(row => matchesRecord(row, record))) {
        context.records.push(record);
      }
      if (!rule) continue;
      const installed = state.restrictions.some(({ source, definition }) =>
        isField(source.location) && source.location.occurrenceId === location.occurrenceId
        && matchesRecord(rule, definition));
      if (!installed) yield { source, key: clause.key, rule };
    }
  }
}

/** 戦闘などで実際に適用する前でも、登場した時点で判定未対応の効果を示す。 */
export function judgeFieldEntries(context: FieldEntryContext, nodeId: NodeId, catalog: Catalog):
  Judgment | undefined {
  const index = context.records.findIndex(row => row.capability === 'unsupported');
  if (index < 0) return;
  const { clauseKey, effect } = context.records[index];
  const { status, diagnostic } = failOperation('field-entry-unsupported', clauseKey);
  const clause = findEffectDefinition(catalog, effect)?.clauses.find(row => row.key === clauseKey);
  return { status, origin: 'recomputed', scope: 'clause',
    evidenceIds: clause ? [clause.evidenceId] : [],
    finding: { ...diagnostic, nodeId, clauseKey, path: ['fieldEntries', index] } };
}

function failMissingEntry(key: string, id: string) {
  const issue = failOperation('field-entry-missing', id);
  return { ...issue, diagnostic: { ...issue.diagnostic, clauseKey: key } };
}

/** 手順の確定時に、登場した個体に必要な制約がすべて記録されたか確認する。 */
export function checkFieldEntries(state: GameState, before: GameState['cards'], catalog: Catalog,
  context?: FieldEntryContext) {
  const { value } = getMissingEntries(state, before, catalog, context).next();
  if (value) return failMissingEntry(value.key, value.source.instanceId);
  if (context?.archived && !matchesRecord(context.archived, context.records)) {
    const row = context.archived.find(entry => !context.records.some(r => matchesRecord(r, entry)))
      ?? context.records[0];
    const issue = failOperation('field-entry-record-mismatch', row.source.instanceId,
      ['fieldEntries']);
    return { ...issue, diagnostic: { ...issue.diagnostic, clauseKey: row.clauseKey } };
  }
}

function entryRestriction(source: LocatedEntry, nodeId: NodeId): ActiveRestriction {
  const { rule, key } = source;
  const actor = source.source.location.controller;
  const other = actor === 'self' ? 'opponent' : 'self';
  return { id: key, startsAt: nodeId, source: source.source, definition: rule,
    player: rule.affectedSide === 'other' ? other : actor };
}

type LocatedEntry = ReturnType<typeof getMissingEntries> extends Generator<infer Entry>
  ? Entry : never;

/** 発動可否の試算では、登場に伴う定義済みの制約も仮の盤面に残す。 */
export function installFieldEntryRestrictions(state: GameState, before: GameState['cards'],
  catalog: Catalog, nodeId: NodeId, context: FieldEntryContext) {
  const rules = [...getMissingEntries(state, before, catalog, context)]
    .map(entry => entryRestriction(entry, nodeId));
  if (rules.length) state.restrictions = [...state.restrictions, ...rules];
}

/** 同じ節で複数のカードを動かす場合も、先に場に出たカードの永続効果はすぐに適用する。 */
export function applyWithFieldEntries(state: GameState, before: GameState['cards'],
  catalog: Catalog, nodeId: NodeId, apply: (draft: GameState) => OperationFailure | undefined,
  context?: FieldEntryContext) {
  const missing = [...getMissingEntries(state, before, catalog, context)];
  if (!missing.length) return apply(state);
  const pending = missing.map(entry => entryRestriction(entry, nodeId));
  const draft = { ...state, restrictions: [...state.restrictions, ...pending] };
  const failure = apply(draft);
  if (failure) return failure;
  for (const { source, key, rule } of missing) {
    const current = draft.cards.find(card => isField(card.location)
      && card.location.occurrenceId === source.location.occurrenceId);
    if (!current || !isRestrictionSource(current.location, rule)) {
      return failMissingEntry(key, source.instanceId);
    }
  }
  // 登場時から効く制約を仮に加えた。保存するのは実際に記録された制約だけ。
  Object.assign(state, draft, { restrictions: draft.restrictions.filter(row =>
    !pending.includes(row)) });
}
