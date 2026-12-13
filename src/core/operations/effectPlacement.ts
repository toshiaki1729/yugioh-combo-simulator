import type { Catalog, EffectReference, Selector } from '../catalog/definitions';
import { checkSelector } from '../judgment/checkSelector';
import type { GameState } from '../state/gameState';
import type { ChainLink } from '../history/chain';
import { getActivationSource, getRespondedLink } from '../history/responseBinding';
import { matchesRecord } from '../decoding/recordEquality';
import { failOperation } from './operationMessages';
import type { Player } from '../identifiers';
import type { CardInstance, LocatedCard } from '../state/cards';

/** 現行版だけから、保存した効果と同じ番号・領域・キーを持つ定義を探す。 */
export function findCurrentDefinitions(catalog: Catalog, effect: EffectReference) {
  if ('kind' in effect && effect.kind === 'playerDescribed') return [];
  const card = catalog.cards.find(entry => entry.konamiId === effect.konamiId);
  return card?.effects.filter(entry => entry.effectKey === effect.effectKey
    && entry.domain === effect.domain && entry.printedLabel === effect.printedLabel) ?? [];
}

/** 発動時に参照した版と領域に一致する定義を取得する。 */
export function findEffectDefinition(catalog: Catalog, effect: EffectReference) {
  if ('kind' in effect && effect.kind === 'playerDescribed') return;
  const card = catalog.cards.find(entry => entry.konamiId === effect.konamiId);
  const matches = (entry: EffectReference) => entry.effectKey === effect.effectKey
    && entry.revision === effect.revision && entry.domain === effect.domain
    && entry.printedLabel === effect.printedLabel;
  return card?.effects.find(matches) ?? card?.previousEffects?.find(matches);
}

/** 記録した版と節の両方が一致する効果だけを使う。 */
export function findEffectClause(catalog: Catalog, effect: EffectReference, clauseKey: string) {
  return findEffectDefinition(catalog, effect)?.clauses.find(entry => entry.key === clauseKey);
}

/** 効果による例外を、実際に処理しているリンクと照合する。 */
export function checkDirectedSelector(state: GameState,
  card: Pick<CardInstance, 'identity'> & LocatedCard,
  catalog: Catalog, selector: Selector, effect: EffectReference, link?: ChainLink, actor?: Player) {
  if (selector.relation === 'effectSource' && effect.domain !== 'granted'
    && card.identity.kind === 'known' && card.identity.konamiId !== effect.konamiId) {
    return failOperation('selector-mismatch', card.instanceId);
  }
  if (link && !matchesRecord(effect, link.effect)) {
    return failOperation('selector-mismatch', card.instanceId);
  }
  const triggerSource = link && (getActivationSource(state, getRespondedLink(state, link)) ?? null);
  return checkSelector(state, selector, card, catalog, link?.actor ?? actor, link?.source,
    undefined, triggerSource);
}

/** エクストラモンスターゾーンへの移動を明示する効果だけを例外として認める。 */
export function checkExtraPlacement(state: GameState,
  card: Pick<CardInstance, 'identity'> & LocatedCard, catalog: Catalog, _evaluator: string,
  placement?: { effect: EffectReference; clauseKey: string; actor?: Player }, link?: ChainLink,
) {
  const invalid = () => failOperation('move-action-invalid', card.instanceId);
  if (!placement || (placement.actor && link && placement.actor !== link.actor)) return invalid();
  const clause = findEffectClause(catalog, placement.effect, placement.clauseKey);
  if (clause?.capability !== 'supported') return invalid();
  const action = clause.action;
  if (action.kind !== 'move' || action.to !== 'extraMonster' || action.reason !== 'place'
    || action.cause !== 'effect') return invalid();
  const failure = checkDirectedSelector(state, card, catalog, action.selector,
    placement.effect, link, placement.actor);
  if (failure?.status === '条件を満たさない') return invalid();
  return failure;
}
