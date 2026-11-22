import type { Catalog, EffectReference } from '../catalog/definitions';
import { matchCardAttributes } from '../state/cardProperties';
import { failOperation } from './operationMessages';
import type { Player } from '../identifiers';
import type { CardInstance, LocatedCard } from '../state/cards';

/** 発動時に参照した版と領域に一致する定義を取得する。 */
export function findEffectDefinition(catalog: Catalog, effect: EffectReference) {
  return catalog.cards.find(card => card.konamiId === effect.konamiId)?.effects.find(
    entry => entry.effectKey === effect.effectKey && entry.revision === effect.revision
      && entry.domain === effect.domain && entry.printedLabel === effect.printedLabel,
  );
}

/** 記録した版と節の両方が一致する効果だけを使う。 */
export function findEffectClause(catalog: Catalog, effect: EffectReference, clauseKey: string) {
  return findEffectDefinition(catalog, effect)?.clauses.find(entry => entry.key === clauseKey);
}

/** エクストラモンスターゾーンへの移動を明示する効果だけを例外として認める。 */
export function checkExtraPlacement(
  card: Pick<CardInstance, 'identity'> & LocatedCard, catalog: Catalog,
  placement?: { effect: EffectReference; clauseKey: string; actor?: Player },
) {
  const invalid = () => failOperation('move-action-invalid', card.instanceId);
  if (!placement) return invalid();
  const clause = findEffectClause(catalog, placement.effect, placement.clauseKey);
  if (clause?.capability !== 'supported') return invalid();
  const action = clause.action;
  if (action.kind !== 'move' || action.to !== 'extraMonster' || action.reason !== 'place'
    || action.cause !== 'effect' || !action.selector.zones.includes(card.location.zone)) {
    return invalid();
  }
  const { attributes, konamiIds, relation, face, side } = action.selector;
  const checks: (boolean | undefined)[] = [];
  if (face) checks.push('face' in card.location ? card.location.face === face : undefined);
  if (attributes) checks.push(matchCardAttributes(card.identity, attributes, catalog));
  const cid = card.identity.kind === 'known' ? card.identity.konamiId : undefined;
  if (konamiIds) checks.push(cid === undefined ? undefined : konamiIds.includes(cid));
  if (relation === 'effectSource') checks.push(cid === undefined ? undefined
    : cid === placement.effect.konamiId);
  else if (relation) checks.push(undefined);
  const controller = 'controller' in card.location ? card.location.controller : undefined;
  const actor = placement.actor ?? (relation === 'effectSource' ? controller : undefined);
  if (side !== 'either') checks.push(actor && controller
    ? (actor === controller) === (side === 'actor') : undefined);
  if (checks.includes(false)) return invalid();
  if (checks.includes(undefined)) {
    return failOperation('placement-selector-unknown', card.instanceId);
  }
}
