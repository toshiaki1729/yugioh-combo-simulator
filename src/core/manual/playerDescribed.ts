import type { Catalog } from '../catalog/definitions';
import type { ChainLink, PlayerDescribedEffect } from '../history/chain';
import type { ExecutableNode } from '../history/history';
import { checkSource } from '../history/checkSource';
import { failNode } from '../history/historyMessages';
import type { NodeId, Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import type { CardIdentity, LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { checkReservedHandChoice } from '../operations/moveRules';

const unidentifiedCard = 0;

/** カタログのキーや版を入力せず、個体と発動の手順から手動の効果を作る。 */
export function describePlayerEffect(source: LocatedCard & { identity: CardIdentity },
  committedAt: NodeId, description: { domain: 'monster' } | { domain: 'spellTrap';
    activation: 'effect' | 'sendToGraveyard' | 'stayOnField' },
  label?: string): PlayerDescribedEffect {
  return { kind: 'playerDescribed', ...description, effectKey: source.instanceId,
    revision: committedAt, printedLabel: label ?? null,
    konamiId: source.identity.kind === 'known' ? source.identity.konamiId : unidentifiedCard };
}

/** 解決の記録だけを開いた場合も、手動で記述した効果と判別できる。 */
export function isPlayerDescribed(node: ExecutableNode, link?: ChainLink) {
  const point = node.lifecycle;
  if (point.kind === 'resolve' && link?.effect.kind === 'playerDescribed') return true;
  if (point.kind === 'activate') return point.link.effect.kind === 'playerDescribed';
  return (point.kind === 'procedure' || point.kind === 'resolve') && !!point.description;
}

/** 手動処理で選べる発動元や召喚元の領域と所有者を、試算と確定でそろえる。 */
export function checkDescribedSource(node: Pick<ExecutableNode, 'id' | 'actor'>,
  source: LocatedCard, owner: Player | null | undefined, path: Diagnostic['path']) {
  if (owner !== node.actor || ['deck', 'material', 'side'].includes(source.location.zone)) {
    return failNode('source-mismatch', node.id, path, source.instanceId);
  }
}

/** カタログの節や回数を混ぜず、発動時の個体と解決するリンクを照合する。 */
export function checkPlayerDescription(state: GameState, node: ExecutableNode, catalog: Catalog,
  link?: ChainLink) {
  const point = node.lifecycle;
  const effect = link?.effect;
  if (point.kind === 'resolve' && point.description && effect?.kind !== 'playerDescribed') {
    return failNode('link-mismatch', node.id, ['lifecycle', 'description'], point.linkId);
  }
  if (!isPlayerDescribed(node, link)) return;
  const source = point.kind === 'procedure' ? point.description?.source : link?.source;
  const card = source && state.cards.find(entry => entry.instanceId === source.instanceId);
  const identity = card?.identity;
  const name = identity?.kind === 'known'
    ? catalog.cards.find(row => row.konamiId === identity.konamiId)?.name : undefined;
  const subject = name ?? source?.instanceId ?? node.id;
  const cardSubject = name && identity?.kind === 'known' && name !== String(identity.konamiId)
    ? `「${name}」` : undefined;
  const mode = node.processing;
  if (mode.mode !== 'manual') {
    return failNode('description-needs-manual', node.id, ['processing'], subject, undefined,
      cardSubject);
  }
  if (mode.manualClauses || mode.manualPermission || link?.handActivationPermission
    || link?.grantSource || node.versions.definitions.length || node.clauses.some(c => c.effect)) {
    return failNode('manual-clause-mismatch', node.id, ['processing']);
  }
  if (node.usageTransitions.length) {
    return failNode('usage-transition-invalid', node.id, ['usageTransitions']);
  }
  for (const [i, clause] of node.clauses.entries()) {
    const index = clause.operations.findIndex(op => op.kind === 'applyRestriction');
    if (index >= 0) return failNode('description-restriction', node.id,
      ['clauses', i, 'operations', index], subject, clause.clauseKey, cardSubject);
  }
  if (point.kind === 'resolve' || !source) return;
  const path = point.kind === 'procedure' ? ['lifecycle', 'description', 'source']
    : ['lifecycle', 'link', 'source'];
  const invalid = checkDescribedSource(node, source, card?.owner, path);
  if (invalid) return invalid;
  if (effect?.kind === 'playerDescribed' && (effect.effectKey !== source.instanceId
    || (effect.revision !== node.id && effect.revision !== node.revisionOf)
    || effect.konamiId !== (identity?.kind === 'known' ? identity.konamiId : unidentifiedCard))) {
    return failNode('source-mismatch', node.id, path, source.instanceId);
  }
  if (point.kind === 'procedure') {
    const reserved = checkReservedHandChoice(state, source, node.versions.evaluator, path);
    if (reserved) return { ...reserved, diagnostic: { ...reserved.diagnostic, nodeId: node.id } };
    return checkSource(state, source, node.id, path, [node.actor], node.actor,
      node.versions.evaluator);
  }
}
