import type { ChainLink } from './chain';
import type { Catalog, EffectClause, EffectDefinition, EffectReference }
  from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import { checkFieldEntries, type FieldEntryContext } from '../operations/fieldEntry';
import type { GameState } from '../state/gameState';
import { resolveOperationCard } from '../state/recordedSelection';
import type { startBinding } from './bindClauses';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode } from './historyMessages';
import type { OccurrenceId } from '../identifiers';
import { matchesRecord } from '../decoding/recordEquality';
import { isPlayerDescribed } from '../manual/playerDescribed';

/** 選択より前に登場したカードについては、該当する定義がなかった場合も引き継ぐ。 */
export type SharedFieldPins = ReadonlyMap<OccurrenceId, readonly EffectReference[]>;

/** 登場時に参照する定義と、照合する記録を別々に用意する。 */
export function bindFieldEntries(node: ExecutableNode, catalog: Catalog,
  binding: ReturnType<typeof startBinding>,
  prepared: readonly { entry?: EffectClause; clause: ClauseOutcome }[],
  intent: 'commit' | 'replay', shared?: SharedFieldPins) {
  if (binding.isLegacyReplay) return;
  const versions = intent === 'replay' ? node.fieldEntryDefinitions : undefined;
  const archived = intent === 'replay' ? node.fieldEntries : undefined;
  const scopes = intent === 'replay' ? node.fieldEntryOccurrences : undefined;
  const bound = intent === 'replay' ? [...binding.groups.keys()] : [];
  const pinned: EffectDefinition[] = [];
  const refs = versions ?? archived?.map(row => row.effect) ?? [];
  for (const [index, ref] of refs.entries()) {
    const effect = findEffectDefinition(catalog, ref);
    if (!effect) {
      const path = versions ? ['fieldEntryDefinitions', index]
        : ['fieldEntries', index, 'effect'];
      return failNode('definition-missing', node.id, path, ref.effectKey);
    }
    if (versions) pinned.push(effect);
    else if (!bound.includes(effect)) bound.push(effect);
  }
  const skipped = prepared.flatMap(({ entry, clause }) => entry && clause.status === 'skipped'
    && (entry.whenOption || entry.requiresApplied) ? [entry] : []);
  const context: FieldEntryContext = { records: [], evaluator: node.versions.evaluator,
    isPlayerDescribed: isPlayerDescribed(node, binding.link),
    phase: binding.phase, skipped: new Set(skipped), inspected: new Map(),
    occurrences: new Map(), bound,
    archived: archived ?? (versions && []), pinned: scopes ? [] : versions && pinned };
  if (scopes) {
    context.byOccurrence = new Map(scopes.map(row => [row.occurrenceId,
      row.definitionIndexes.flatMap(index => pinned[index] ?? [])]));
  }
  if (shared) {
    const inherited = new Map<OccurrenceId, EffectDefinition[]>();
    for (const [id, pins] of shared) {
      const effects = pins.map(pin => findEffectDefinition(catalog, pin));
      if (effects.some(effect => !effect)) {
        return failNode('definition-missing', node.id, ['fieldEntryDefinitions'], String(id));
      }
      inherited.set(id, effects.flatMap(effect => effect ?? []));
    }
    context.byOccurrence = inherited;
  }
  return context;
}

/** 適用した節がなくても、照合に使った版を手順に固定する。 */
export function recordFieldEntries(node: ExecutableNode, context: FieldEntryContext):
  ExecutableNode {
  const fieldEntryDefinitions = Array.from(context.inspected!.values());
  const effects = Array.from(context.inspected!.keys());
  const fieldEntryOccurrences = context.occurrences && Array.from(context.occurrences,
    ([occurrenceId, definitions]) =>
    ({ occurrenceId, definitionIndexes: [...definitions].map(effect => effects.indexOf(effect)) }));
  return { ...node, fieldEntries: context.records, fieldEntryDefinitions,
    ...(fieldEntryOccurrences && { fieldEntryOccurrences }) };
}

/** 登場に割り当てた版が、実際の登場と照合された版に対応することを確かめる。 */
export function finishFieldEntries(state: GameState, before: GameState['cards'], catalog: Catalog,
  node: ExecutableNode, intent: 'commit' | 'replay', context?: FieldEntryContext) {
  if (!context) return { ok: true, node } as const;
  const missing = checkFieldEntries(state, before, catalog, context);
  if (missing) return { ...missing, diagnostic: { ...missing.diagnostic, nodeId: node.id,
    path: missing.diagnostic.path.length ? missing.diagnostic.path : ['clauses'] } };
  if (intent === 'replay' && !node.fieldEntryOccurrences) return { ok: true, node } as const;
  const checked = recordFieldEntries(node, context);
  if (intent === 'commit') return { ok: true, node: checked } as const;
  if (!matchesRecord(node.fieldEntryOccurrences, checked.fieldEntryOccurrences)
    || !matchesRecord(node.fieldEntryDefinitions, checked.fieldEntryDefinitions)) {
    return failNode('definition-pin-mismatch', node.id, ['fieldEntryOccurrences']);
  }
  return { ok: true, node } as const;
}

/** 場に出た個体が、記録された制約の発動元と一致するかを確かめる。 */
export function checkRestrictionSource(state: GameState,
  operation: ClauseOutcome['operations'][number],
  clause: ClauseOutcome, link: ChainLink | undefined, node: ExecutableNode,
  path: (string | number)[]) {
  if (operation.kind !== 'applyRestriction'
    || operation.restriction.definition.starts !== 'fieldEntry') return;
  const source = operation.restriction.source;
  const resolved = resolveOperationCard(state, source.instanceId, node.versions.evaluator, path);
  if (!resolved.ok) return { ...resolved, diagnostic: { ...resolved.diagnostic,
    nodeId: node.id, clauseKey: clause.clauseKey } };
  const identity = resolved.card?.identity;
  const ref = clause.effect ?? link?.effect;
  if (ref && identity?.kind === 'known' && ref.konamiId !== identity.konamiId) {
    return failNode('source-mismatch', node.id, path, source.instanceId, clause.clauseKey);
  }
}
