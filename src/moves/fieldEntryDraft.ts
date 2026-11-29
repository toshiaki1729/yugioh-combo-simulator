import { applyOperation, findEffectDefinition, getFieldEntryRequirements, matchesRecord,
  type ClauseOutcome, type EffectDefinition, type GameState } from '../core';
import { walkRelatedClauses } from './auxiliaryDraft';
import { readSide } from './draftPlacement';
import { stopDraft } from './draftQuestions';
import type { Walk } from './draftTypes';
import type { EffectFrame } from './effectCandidates';

type EntryFrame = Pick<EffectFrame, 'session' | 'state' | 'operations' | 'actor' | 'step'
  | 'identityPremises' | 'selectedInstances' | 'searchCards' | 'phase' | 'auxiliary'
  | 'manual' | 'activationPoint'>;

/** 登場した個体に必要な制約を、その定義の選択と新しい登場に結び付ける。 */
export function* walkFieldEntries(frame: EntryFrame, before: GameState['cards']):
  Walk<ClauseOutcome[]> {
  if (frame.state.cards === before) return [];
  const outcomes: ClauseOutcome[] = [];
  for (const card of frame.state.cards) {
    const entries = getFieldEntryRequirements(frame.session.catalog, card, before, frame.phase);
    if (entries.length) outcomes.push(...yield* recordEntryRequirements(frame, entries));
  }
  return outcomes;
}

function* recordEntryRequirements(frame: EntryFrame,
  entries: ReturnType<typeof getFieldEntryRequirements>): Walk<ClauseOutcome[]> {
  const { catalog } = frame.session;
  const walked = new Set<EffectDefinition>();
  const outcomes: ClauseOutcome[] = [];
  for (const { source, clause, rule, pin } of entries) {
    if (!rule) continue;
    const definition = findEffectDefinition(catalog, pin)!;
    const needsClauseWalk = definition.clauses.some(entry => entry.phase === frame.phase
      && (entry.choices.length || entry.whenOption || entry.requiresApplied
        || (entry.isMandatory && !entries.some(row => row.clause === entry && row.rule))));
    if (needsClauseWalk) {
      if (walked.has(definition)) continue;
      walked.add(definition);
      outcomes.push(...yield* walkRelatedClauses(frame, definition, source));
      continue;
    }
    const player = readSide(source.location.controller, rule.affectedSide);
    const restriction = { source, player, definition: rule, startsAt: frame.step.id,
      id: frame.step.nextId('restriction') };
    const install = { kind: 'applyRestriction', restriction } as const;
    const state = { ...frame.state };
    const context = { nodeId: frame.step.id, actor: frame.actor, phase: frame.phase };
    const failure = applyOperation(state, install, catalog, undefined, context,
      frame.step.state.cards);
    if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
    frame.state = state;
    frame.operations.push(install);
    outcomes.push({ clauseKey: clause.key, phase: frame.phase, status: 'applied', choices: [],
      effect: pin, operations: [install] });
  }
  return outcomes;
}

/** 同じ定義の節は一手に一度だけ置き、同じ効果が有効になる各個体の登場を束ねる。 */
export function appendFieldEntries(outcomes: ClauseOutcome[], entries: ClauseOutcome[]) {
  if (!entries.length) return;
  const merged = [...outcomes];
  for (const entry of entries) {
    const index = merged.findIndex(row => entry.effect && row.clauseKey === entry.clauseKey
      && matchesRecord(row.effect, entry.effect));
    if (index < 0) {
      merged.push(entry);
      continue;
    }
    const [{ operations: before, ...previous }] = merged.splice(index, 1);
    const { operations: after, ...current } = entry;
    const operations = [...before, ...after];
    if (!matchesRecord(previous, current)
      || operations.some(op => op.kind !== 'applyRestriction')) {
      // 一つの節に表せない選択は、入力した順序のままコアに渡して診断を受ける。
      outcomes.push(...entries);
      return;
    }
    merged.push({ ...current, operations });
  }
  outcomes.splice(0, outcomes.length, ...merged);
}
