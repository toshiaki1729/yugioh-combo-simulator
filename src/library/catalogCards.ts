import { getClauseReferences, type Catalog, type HistoryNode, type NodeId } from '../core';
import { getBookNode, listBookIntroducedCardIds, type BookRevision, type RouteBook }
  from '../moves';

/** 効果の参照がない捨て札の置換も、カードの記録が欠けた後に参照先を特定する。 */
export interface ReplacementOwner {
  evidenceId: string;
  konamiId: number;
}

/** checkDiscardReplacement と同じく、現行の永続効果が一つに決まる出典だけを記録する。 */
export function listReplacementOwners(catalog: Catalog): ReplacementOwner[] {
  const owners = new Map<string, number | null>();
  for (const card of catalog.cards) {
    for (const effect of card.effects) {
      if (effect.timing.opportunity !== 'continuous' || !effect.discardReplacement) continue;
      const { evidenceId } = effect.discardReplacement;
      owners.set(evidenceId, owners.has(evidenceId) ? null : card.konamiId);
    }
  }
  return [...owners].flatMap(([evidenceId, konamiId]) =>
    konamiId === null ? [] : [{ evidenceId, konamiId }]);
}

/** この枝の構築・追加した個体・参照した定義や宣言に含まれるカードを列挙する。 */
export function listRevisionCards(book: RouteBook, revision: BookRevision,
  replacementOwners: readonly ReplacementOwner[]) {
  const path = revision.actions.flat();
  const nodes: Record<NodeId, Partial<HistoryNode>> = {};
  for (const id of path) {
    const record = getBookNode(book, id);
    if (record) nodes[id] = record;
  }
  const ids = new Set(listBookIntroducedCardIds({ nodes }));
  const { main, extra, side } = book.deck.entries;
  for (const entry of [...main, ...extra, ...side]) {
    if ('konamiId' in entry) ids.add(entry.konamiId);
  }
  for (const id of path) {
    const node = nodes[id]?.executable;
    if (!node) continue;
    for (const effect of node.versions.definitions) ids.add(effect.konamiId);
    for (const { ref } of node.clauses.flatMap(getClauseReferences)) ids.add(ref.konamiId);
    for (const effect of node.fieldEntryDefinitions ?? []) ids.add(effect.konamiId);
    for (const entry of node.fieldEntries ?? []) ids.add(entry.effect.konamiId);
    for (const usage of node.usageTransitions) ids.add(usage.effect.konamiId);
    const { lifecycle, processing } = node;
    if (lifecycle.kind === 'activate') {
      const { effect, handActivationPermission } = lifecycle.link;
      if (!effect.kind) ids.add(effect.konamiId);
      if (handActivationPermission) ids.add(handActivationPermission.effect.konamiId);
    }
    if ('triggerOrder' in lifecycle) {
      for (const trigger of lifecycle.triggerOrder ?? []) ids.add(trigger.effect.konamiId);
    }
    if (processing.mode === 'manual') {
      if (processing.manualPermission) ids.add(processing.manualPermission.konamiId);
      for (const claim of processing.manualClauses ?? []) ids.add(claim.effect.konamiId);
    }
    for (const operation of node.clauses.flatMap(clause => clause.operations)) {
      if (operation.kind === 'declareName') ids.add(operation.konamiId);
      if (operation.kind !== 'move') continue;
      if (!operation.replacedBy || operation.replacedBy.effect) continue;
      const { evidenceId } = operation.replacedBy;
      const owner = replacementOwners.find(row => row.evidenceId === evidenceId);
      if (owner) ids.add(owner.konamiId);
    }
  }
  return ids;
}
