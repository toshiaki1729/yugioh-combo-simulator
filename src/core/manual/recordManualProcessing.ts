import type { Catalog, EffectClause, EffectDefinition } from '../catalog/definitions';
import { matchesRecord } from '../decoding/recordEquality';
import type { ChainLink } from '../history/chain';
import type { ClauseOutcome, ExecutableNode } from '../history/history';
import { describePlayerProcessing, failNode } from '../history/historyMessages';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { OperationFailure } from '../operations/operationMessages';
import type { GameState } from '../state/gameState';
import type { ManualClause } from './manual';
import { isPlayerDescribed } from './playerDescribed';

type BoundClause = { clause: ClauseOutcome; index: number; entry?: EffectClause };

function bindManualClaims(node: ExecutableNode, catalog: Catalog, prepared: readonly BoundClause[],
  main?: EffectDefinition, link?: ChainLink, permission?: OperationFailure) {
  const mode = node.processing;
  const claimed = mode.mode === 'manual' ? mode.manualClauses : undefined;
  const mismatch = () =>
    failNode('manual-clause-mismatch', node.id, ['processing', 'manualClauses']);
  const manualClauses: ManualClause[] = [];
  if (permission && mode.mode === 'automatic') {
    return { ...permission, diagnostic: { ...permission.diagnostic, code: 'manual-required' } };
  }
  if (mode.mode === 'manual' && mode.manualPermission && (!permission
    || !matchesRecord(mode.manualPermission, link?.handActivationPermission?.effect))) {
    return mismatch();
  }
  let next = 0;
  let hasMissingClause = false;
  for (const { clause, index, entry } of prepared) {
    if (clause.status === 'skipped' || entry?.capability === 'supported') continue;
    const claim = claimed?.[next];
    if (!entry) {
      const ref = clause.effect ?? link?.effect;
      const possible = ref ? [ref] : node.versions.definitions.filter(pin =>
        clause.phase === 'procedure' && pin.domain === 'procedure');
      const missing = possible.filter(pin => !findEffectDefinition(catalog, pin));
      hasMissingClause ||= missing.length > 0;
      if (claim?.clauseKey === clause.clauseKey && claim.phase === clause.phase
        && missing.some(pin => matchesRecord(pin, claim.effect))) next++;
      continue;
    }
    if (mode.mode === 'automatic') {
      return failNode('manual-required', node.id, ['clauses', index], entry.key, entry.key);
    }
    const { konamiId, effectKey, revision, printedLabel, domain } = clause.effect ?? main!;
    const bound = { clauseKey: entry.key, phase: entry.phase,
      effect: { konamiId, effectKey, revision, printedLabel, domain } };
    if (claimed && !matchesRecord(bound, claim)) return mismatch();
    manualClauses.push(bound);
    next++;
  }
  if (claimed && ((!permission && !claimed.length) || next !== claimed.length)) return mismatch();
  if (mode.mode === 'manual' && !hasMissingClause && !manualClauses.length && !permission) {
    return mismatch();
  }
  return { ok: true, manualClauses, hasMissingClause } as const;
}

/** 節の共通ルールを照合した後で、どの節をプレイヤーが処理したかを確定する。 */
export function recordManualProcessing(state: GameState, node: ExecutableNode, catalog: Catalog,
  prepared: readonly BoundClause[], main?: EffectDefinition, link?: ChainLink,
  permission?: OperationFailure, isRechecking = false) {
  if (isRechecking && !permission && node.processing.mode === 'manual'
    && node.processing.manualPermission
    && matchesRecord(node.processing.manualPermission, link?.handActivationPermission?.effect)) {
    const { manualPermission, ...remaining } = node.processing;
    const needsManualClause = remaining.manualClauses
      ? remaining.manualClauses.length > 0
      : prepared.some(({ clause, entry }) => clause.status !== 'skipped'
        && entry?.capability === 'unsupported');
    node = { ...node, processing: needsManualClause ? remaining : { mode: 'automatic' } };
  }
  const described = isPlayerDescribed(node) || link?.effect.kind === 'playerDescribed';
  const claims = described ? { ok: true, hasMissingClause: false, manualClauses: [] } as const
    : bindManualClaims(node, catalog, prepared, main, link, permission);
  if (!claims.ok) return claims;
  const mode = node.processing;
  if (mode.mode === 'automatic') return { ok: true, executable: node } as const;
  const at = ['processing'];
  if (permission && !mode.evidenceIds.length) {
    return failNode('manual-record-invalid', node.id, [...at, 'evidenceIds']);
  }
  const continuesCommitment = node.lifecycle.kind === 'resolve'
    && mode.committedAt === link?.committedAt && state.manualNodeIds.includes(mode.committedAt);
  if (mode.committedAt !== node.id && !continuesCommitment) {
    return failNode('manual-record-invalid', node.id, [...at, 'committedAt']);
  }
  for (const key of ['playerChoice', 'evidenceNote'] as const) {
    if (!mode[key].trim()) return failNode('manual-record-invalid', node.id, [...at, key]);
  }
  if (!claims.hasMissingClause || claims.manualClauses.length) {
    const missing = mode.evidenceIds.findIndex(id =>
      !catalog.evidence.some(source => source.id === id));
    if (missing >= 0) {
      return failNode('manual-record-invalid', node.id, [...at, 'evidenceIds', missing]);
    }
  }
  if (!continuesCommitment) state.manualNodeIds = [...state.manualNodeIds, mode.committedAt];
  if (described) {
    const lifecycle = node.lifecycle.kind === 'resolve'
      ? { ...node.lifecycle, description: 'playerDescribed' as const } : node.lifecycle;
    return { ok: true, executable: { ...node, lifecycle },
      judgment: describePlayerProcessing(node.id, mode.evidenceIds) } as const;
  }
  const executable = claims.hasMissingClause ? node : { ...node, processing: { ...mode,
    manualClauses: claims.manualClauses,
    ...(permission && { manualPermission: link?.handActivationPermission?.effect }) } };
  return { ok: true, executable } as const;
}
