import type { Selector } from '../catalog/definitions';
import type { CardAttributes } from '../state/cards';

/** 二つの選択条件に一致するカードの範囲。関係の指定が二つあれば両方を照合する。 */
export interface SelectorIntersection {
  selector: Selector;
  additionalRelation?: Selector['relation'];
}

function intersectValues<T>(left?: readonly T[], right?: readonly T[]) {
  return left && right ? left.filter(value => right.includes(value)) : left ?? right;
}

function combineValues<T>(left?: readonly T[], right?: readonly T[]) {
  if (!left?.length && !right?.length) return;
  return [...new Set([...left ?? [], ...right ?? []])];
}

function intersectAttributes(left: CardAttributes = {}, right: CardAttributes = {}) {
  const kinds = intersectValues(left.kinds?.length ? left.kinds : undefined,
    right.kinds?.length ? right.kinds : undefined);
  const monsterTypes = combineValues(left.monsterTypes, right.monsterTypes);
  const conflictingType = [left, right].some(attributes => attributes.hasCompleteMonsterTypes
    && monsterTypes?.some(type => !attributes.monsterTypes?.includes(type)));
  const conflictingValue = (['race', 'attribute', 'level', 'rank'] as const).some(key =>
    left[key] !== undefined && right[key] !== undefined && left[key] !== right[key]);
  if (kinds?.length === 0 || conflictingType || conflictingValue) return null;
  const attributes: CardAttributes = {
    kinds, monsterTypes,
    hasCompleteMonsterTypes: left.hasCompleteMonsterTypes || right.hasCompleteMonsterTypes
      || undefined,
    archetypes: combineValues(left.archetypes, right.archetypes),
    race: left.race ?? right.race,
    attribute: left.attribute ?? right.attribute,
    level: left.level ?? right.level,
    rank: left.rank ?? right.rank,
    linkArrows: combineValues(left.linkArrows, right.linkArrows),
  };
  for (const key of Object.keys(attributes) as (keyof CardAttributes)[]) {
    if (attributes[key] === undefined) delete attributes[key];
  }
  return Object.keys(attributes).length ? attributes : undefined;
}

/** 処理するカードと選ぶカードの両方に課された条件を、一つの選択範囲にまとめる。 */
export function intersectSelectors(action: Selector, choice: Selector = action):
  SelectorIntersection | null {
  const zones = intersectValues(action.zones, choice.zones)!;
  const side = action.side === 'either' ? choice.side : action.side;
  if (!zones.length || (choice.side !== 'either' && side !== choice.side)) return null;
  if (action.face && choice.face && action.face !== choice.face) return null;
  if (action.spellTrapSetZone && choice.spellTrapSetZone
    && action.spellTrapSetZone !== choice.spellTrapSetZone) return null;
  if (action.canNormalSummon !== undefined && choice.canNormalSummon !== undefined
    && action.canNormalSummon !== choice.canNormalSummon) return null;
  const attributes = intersectAttributes(action.attributes, choice.attributes);
  if (attributes === null) return null;
  const cap = Math.min(action.maxLevel ?? Infinity, choice.maxLevel ?? Infinity);
  const floor = Math.max(action.minLevel ?? -Infinity, choice.minLevel ?? -Infinity);
  if (floor > cap || (attributes?.level !== undefined
    && (attributes.level > cap || attributes.level < floor))) return null;
  const excluded = combineValues(action.excludedKonamiIds, choice.excludedKonamiIds);
  const konamiIds = intersectValues(action.konamiIds, choice.konamiIds)
    ?.filter(id => !excluded?.includes(id));
  if (konamiIds?.length === 0) return null;
  const relations = combineValues(
    action.relation && [action.relation], choice.relation && [choice.relation],
  ) ?? [];
  // 宣言名は枚数を数える時点で CID と照合する。
  const relation = relations.includes('declaredName') ? 'declaredName' : relations[0];
  const selector: Selector = {
    zones, side, attributes, konamiIds, relation,
    minLevel: floor === -Infinity || attributes?.level !== undefined ? undefined : floor,
    maxLevel: cap === Infinity || attributes?.level !== undefined ? undefined : cap,
    excludedKonamiIds: konamiIds ? undefined : excluded,
    face: action.face ?? choice.face,
    forEffectNegation: choice.forEffectNegation === 'effectMonster'
      ? 'effectMonster' : action.forEffectNegation || choice.forEffectNegation || undefined,
    forPositionChange: action.forPositionChange || choice.forPositionChange || undefined,
    spellTrapSetZone: action.spellTrapSetZone ?? choice.spellTrapSetZone,
    canNormalSummon: action.canNormalSummon ?? choice.canNormalSummon,
    faceUpWhenPublic: action.faceUpWhenPublic || choice.faceUpWhenPublic || undefined,
    excludeNamesInOwnGraveyard: action.excludeNamesInOwnGraveyard
      || choice.excludeNamesInOwnGraveyard || undefined,
    archetypeGroups: action.archetypeGroups === choice.archetypeGroups ? action.archetypeGroups
      : combineValues(action.archetypeGroups, choice.archetypeGroups),
    forOwnFaceDownMaterial: (action.forOwnFaceDownMaterial && choice.forOwnFaceDownMaterial)
      || undefined,
  };
  return { selector, additionalRelation: relations.find(candidate => candidate !== relation) };
}
