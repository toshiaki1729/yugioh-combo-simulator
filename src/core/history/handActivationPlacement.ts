import type { Catalog, EffectClause } from '../catalog/definitions';
import type { InstanceId } from '../identifiers';
import { failUnknownFact } from '../operations/operationMessages';
import { getKnownCardName } from '../state/cardProperties';
import type { GameState } from '../state/gameState';
import { getLayouts } from '../state/identityLayouts';
import { isField } from '../state/locations';
import { getRecordedCandidates } from '../state/resultOwners';
import type { ChainLink } from './chain';
import { isEvaluatorAtLeast, usesResponseRules, type ExecutableNode } from './history';
import { compareRecordedReferences } from '../state/recordedCards';
import { failNode } from './historyMessages';

function invalidPlacement(link: ChainLink, catalog: Catalog, path: (string | number)[]) {
  const name = getKnownCardName(catalog, link.effect.konamiId);
  return failNode('hand-activation-placement', link.committedAt, path, link.source.instanceId,
    undefined, name && `「${name}」`);
}

function matchesAnyInstance(state: GameState, source: InstanceId,
  ids: ReadonlySet<InstanceId>, evaluator: string) {
  if (ids.has(source)) return 'same';
  if (!ids.size) return 'different';
  if (isEvaluatorAtLeast(evaluator, '7')) {
    const matches = [...ids].map(id => compareRecordedReferences(state, source, id));
    if (matches.includes('same')) return 'same';
    return matches.includes('possible') ? 'possible' : 'different';
  }
  if (state.limitedViews?.includes('actual')) {
    // 縮約で残った一案だけでは、結果 ID と元の個体の対応は断定できない。
    const sourceIds = getRecordedCandidates(state, [source], true);
    const movedIds = getRecordedCandidates(state, [...ids], true);
    if (sourceIds && movedIds && !sourceIds.some(id => movedIds.includes(id))) return 'different';
    return 'possible';
  }
  let canMatch = false, canDiffer = false;
  for (const layout of getLayouts(state, 'actual')) {
    for (const [slot, aliases] of layout.bindings.entries()) {
      const candidates = layout.domains[slot];
      const isResult = aliases.includes(source);
      if (!isResult && !candidates.includes(source)) continue;
      if (aliases.some(id => ids.has(id))) canMatch = true;
      else {
        const originals = isResult ? candidates : [source];
        canMatch ||= originals.some(id => ids.has(id));
        canDiffer ||= originals.some(id => !ids.has(id));
      }
      if (canMatch && canDiffer) return 'possible';
    }
  }
  return canMatch ? 'same' : 'different';
}

/** 手札で発動する効果には、発動元を場に置く操作がない。 */
export function checkRecordedHandPlacement(state: GameState, node: ExecutableNode,
  catalog: Catalog) {
  if (!usesResponseRules(node.versions.evaluator) || node.lifecycle.kind !== 'activate') return;
  const { link } = node.lifecycle;
  if (link.source.location.zone !== 'hand') return;
  const departed = new Set<InstanceId>();
  let uncertainPlacement;
  const moves = node.clauses.flatMap((clause, index) => clause.operations.map((operation, offset) =>
    ({ operation, path: ['clauses', index, 'operations', offset] })));
  for (const { operation, path } of moves) {
    if (operation.kind !== 'move') continue;
    const { card, to, reason, cause } = operation;
    const fromHand = card.location.zone === 'hand' && card.location.player === link.actor;
    if (reason !== 'place' || cause !== 'rule' || !isField(to)) {
      const staysInHand = fromHand && to.zone === 'hand' && to.player === link.actor;
      if (!staysInHand) departed.add(card.instanceId);
      continue;
    }
    const match = matchesAnyInstance(state, link.source.instanceId, new Set([card.instanceId]),
      node.versions.evaluator);
    if (match === 'different') continue;
    const departure = matchesAnyInstance(state, card.instanceId, departed, node.versions.evaluator);
    const invalid = departure === 'same' || !fromHand
      || (to.zone !== 'spellTrap' && to.zone !== 'fieldSpell') || to.player !== link.actor
      || to.controller !== link.actor || to.face === 'down';
    if (invalid && match === 'same') return invalidPlacement(link, catalog, path);
    if (invalid || departure === 'possible') {
      uncertainPlacement ??= failUnknownFact(link.source.instanceId, 'handActivationSource', path);
    }
    if (to.face !== 'up' && to.face !== 'down') {
      uncertainPlacement ??= failUnknownFact(card.instanceId, 'face', [...path, 'to']);
    }
    if (match === 'same') break;
  }
  return uncertainPlacement;
}

/** 選択や試算をせず、必須の発動元の移動だけで配置が不可能と分かる場合。 */
export function checkFixedHandPlacement(rows: readonly EffectClause[], link: ChainLink,
  catalog: Catalog) {
  if (link.source.location.zone !== 'hand') return;
  let mustLeaveHand = false;
  for (const row of rows) {
    if (row.capability !== 'supported') return;
    if (['choose', 'declareName', 'payLifePoints', 'reveal', 'shuffle', 'draw', 'banishTop',
      'detach', 'checkPresence',
      'restrict', 'negateInstance', 'negateActivation', 'negateEffect'].includes(row.action.kind)) {
      continue;
    }
    if (!row.isMandatory || row.subjectChoice !== undefined || row.requiresApplied !== undefined
      || row.whenOption || row.choices.some(choice => choice.kind !== 'option')
      || row.action.kind !== 'move' || row.action.selector.relation !== 'effectSource') return;
    const { cause, reason, destinationSide, destinationFace, to } = row.action;
    if (cause === 'rule' && reason === 'place' && (to === 'spellTrap' || to === 'fieldSpell')) {
      if (mustLeaveHand || destinationSide === 'other' || destinationFace === 'down') {
        return invalidPlacement(link, catalog, ['lifecycle', 'link', 'source']);
      }
      return;
    }
    if (to !== 'hand' || destinationSide === 'other') mustLeaveHand = true;
  }
}
