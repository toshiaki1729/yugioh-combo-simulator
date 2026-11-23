import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { FieldEntryContext } from '../operations/fieldEntry';
import type { startBinding } from './bindClauses';
import type { ClauseOutcome, ExecutableNode } from './history';
import { failNode } from './historyMessages';

/** 登場時に参照する定義と、照合する記録を別々に用意する。 */
export function bindFieldEntries(node: ExecutableNode, catalog: Catalog,
  binding: ReturnType<typeof startBinding>,
  prepared: readonly { entry?: EffectClause; clause: ClauseOutcome }[],
  intent: 'commit' | 'replay') {
  if (binding.isLegacyReplay) return;
  const versions = intent === 'replay' ? node.fieldEntryDefinitions : undefined;
  const archived = intent === 'replay' ? node.fieldEntries : undefined;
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
  const context: FieldEntryContext = { records: [], phase: binding.phase, skipped: new Set(skipped),
    inspected: intent === 'commit' ? new Map() : undefined, bound,
    archived: archived ?? (versions && []), pinned: versions && pinned };
  return context;
}

/** 適用した節がなくても、照合に使った版を手順に固定する。 */
export function recordFieldEntries(node: ExecutableNode, context: FieldEntryContext):
  ExecutableNode {
  const fieldEntryDefinitions = Array.from(context.inspected!.values());
  return { ...node, fieldEntries: context.records, fieldEntryDefinitions };
}
