import type { EffectClause, Selector } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import { isField } from '../state/locations';

/** 裏側の情報を素材などの選択に使える範囲を判定する。 */
export function usesUnavailableTraits(selector: Selector, card: LocatedCard, isSource: boolean,
  actor?: Player) {
  const { location } = card;
  if (!('face' in location) || location.face !== 'down') return false;
  const asksForTraits = selector.konamiIds || selector.excludedKonamiIds
    || selector.relation === 'declaredName'
    || selector.minLevel !== undefined || selector.maxLevel !== undefined
    || selector.forEffectNegation || selector.archetypeGroups
    || selector.canNormalSummon !== undefined || selector.spellTrapSetZone
    || Object.keys(selector.attributes ?? {}).length > 0;
  if (!asksForTraits) return false;
  if (location.zone === 'banished') return true;
  if (!isField(location)) return false;
  const isMonsterZone = location.zone === 'monster' || location.zone === 'extraMonster';
  const selectsSource = selector.relation === 'effectSource' && isSource;
  return !(location.controller === actor
    && (selectsSource || (isMonsterZone && selector.forOwnFaceDownMaterial)));
}

/** 自分の裏側モンスターを融合・儀式の素材にする場合は、素材の条件を照合できる。 */
export function bindMaterialSelector(selector: Selector, clause: EffectClause, key: string) {
  if (clause.capability !== 'supported' || clause.action.kind !== 'summon') return selector;
  const { method, treatedAs, materials } = clause.action;
  const summon = treatedAs ?? method;
  const canUseSet = summon === 'fusion' || summon === 'ritual'
    || materials?.releaseAsFusionMaterial;
  return canUseSet && materials?.choiceKey === key
    ? { ...selector, forOwnFaceDownMaterial: true } : selector;
}
