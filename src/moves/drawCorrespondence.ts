import { getRetiredResultOriginals, resolveRecordedReference,
  type CardOutcome, type GameState, type InstanceId } from '../core';

/** 宣言した候補と実際に残った候補から、引き継げる結果の参照だけを記録する。 */
export function matchDrawResults(before: readonly CardOutcome[], after: readonly CardOutcome[],
  boards: { prefix: GameState; original?: GameState; replacement: GameState;
    retiredCandidates?: readonly InstanceId[] },
  instances: Map<string, InstanceId>) {
  if (before.length !== after.length) return;
  const sameIds = (a: readonly InstanceId[], b: readonly InstanceId[]) =>
    a.length === b.length && a.every(id => b.includes(id));
  const originals = (state: GameState, id: InstanceId) => {
    const reference = resolveRecordedReference(state, id);
    return reference.kind === 'recorded' ? reference.originals ?? []
      : getRetiredResultOriginals(state, id) ?? [];
  };
  before.forEach((old, index) => {
    if (old.kind !== 'unknown') return;
    const result = after[index];
    const prior = boards.original && originals(boards.original, old.resultId);
    if (result.kind === 'unknown') {
      const current = originals(boards.replacement, result.resultId);
      if (prior?.length && old.owner === result.owner
        && sameIds(old.candidates, result.candidates) && sameIds(prior, current)) {
        instances.set(old.resultId, result.resultId);
      }
      return;
    }
    const matchesRetiredCandidate = (id: InstanceId) =>
      getRetiredResultOriginals(boards.prefix, id)?.includes(result.instanceId);
    const isCandidate = old.candidates.some(id => id === result.instanceId
      || matchesRetiredCandidate(id));
    // 旧版の引き直しが参照切れで止まる場合も、戻す前の候補までは確認できます。
    if (isCandidate && (prior?.includes(result.instanceId)
      || old.candidates.some(id => boards.retiredCandidates?.includes(id)
        && matchesRetiredCandidate(id)))) {
      instances.set(old.resultId, result.instanceId);
    }
  });
}
