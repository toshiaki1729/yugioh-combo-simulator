import type { Catalog } from '../catalog/definitions';
import type { CardAttributes, CardIdentity } from './cards';

/** 名前の代わりに CID だけが入っている場合は、カードデータ側の名前を使う。 */
export function getKnownCardName(catalog: Catalog, konamiId: number, fallback?: string) {
  const name = catalog.cards.find(card => card.konamiId === konamiId)?.name;
  const id = String(konamiId);
  if (name && name !== id) return name;
  return fallback !== id ? fallback : undefined;
}

/** 手札やメインデッキに戻す場合も、裏側のエクストラデッキに戻る種類。 */
export const extraDeckTypes = ['fusion', 'synchro', 'xyz', 'link'] as const;

/** 分類が分かる魔法・罠の通常のセット先を返す。 */
export function getKnownSpellTrapSetZone(identity: CardIdentity, catalog: Catalog) {
  const definition = identity.kind === 'known'
    ? catalog.cards.find(card => card.konamiId === identity.konamiId) : undefined;
  if (definition?.isFieldSpell !== undefined) {
    return definition.isFieldSpell ? 'fieldSpell' : 'spellTrap';
  }
  if (definition?.isQuickPlaySpell) return 'spellTrap';
  const kinds = identity.kind === 'anonymous' ? identity.attributes.kinds
    : definition?.attributes.kinds;
  if (kinds?.length && kinds.every(kind => kind === 'trap')) return 'spellTrap';
}

/** 無名枠では、分かっている種類に含まれないだけでは否定できない。 */
export function readCardProperties(identity: CardIdentity, catalog: Catalog) {
  let attributes: CardAttributes | undefined;
  if (identity.kind === 'anonymous') attributes = identity.attributes;
  if (identity.kind === 'known') {
    attributes = catalog.cards.find(entry => entry.konamiId === identity.konamiId)?.attributes;
  }
  const types = attributes?.monsterTypes;
  const kinds = attributes?.kinds;
  let isMonster: boolean | undefined;
  if (kinds?.length && !kinds.includes('monster')) isMonster = false;
  else if (types?.length || (kinds?.length && kinds.every(kind => kind === 'monster'))) {
    isMonster = true;
  }
  function hasType(...requested: readonly string[]): boolean | undefined {
    if (isMonster === false) return false;
    if (types?.some(type => requested.includes(type))) return true;
    if (types && (attributes?.hasCompleteMonsterTypes ?? identity.kind === 'known')) return false;
    return undefined;
  }
  const hasLevelOrRank = attributes?.level !== undefined || attributes?.rank !== undefined;
  const isLink = !!attributes?.linkArrows?.length
    || (hasType('link') ?? (hasLevelOrRank ? false : undefined));
  return { attributes, isMonster, hasType, isLink };
}

/** 属性の値が不明な場合と、カードの種類からその属性がない場合を区別する。 */
export function lacksMonsterAttribute(key: keyof CardAttributes,
  { attributes, isMonster, hasType }: ReturnType<typeof readCardProperties>) {
  if (key === 'race' || key === 'attribute') return isMonster === false;
  if (key === 'level') return isMonster === false || hasType('xyz', 'link') === true
    || attributes?.rank !== undefined || !!attributes?.linkArrows?.length;
  if (key === 'rank') return hasType('xyz') === false || attributes?.level !== undefined
    || !!attributes?.linkArrows?.length;
  if (key === 'linkArrows') return hasType('link') === false || attributes?.level !== undefined
    || attributes?.rank !== undefined;
  return false;
}

/** 既知の不一致を優先し、不明な属性だけが残れば未確認とする。 */
export function matchCardAttributes(
  identity: CardIdentity, required: CardAttributes, catalog: Catalog,
): boolean | undefined {
  const { attributes, isMonster, hasType } = readCardProperties(identity, catalog);
  const checks: (boolean | undefined)[] = [];
  if (required.kinds?.length) {
    const kinds = isMonster === true ? ['monster' as const] : attributes?.kinds;
    const permitted = kinds?.filter(kind => required.kinds!.includes(kind));
    if (kinds?.length && permitted?.length === 0) return false;
    checks.push(kinds?.length && permitted?.length === kinds.length ? true : undefined);
  }
  if (required.monsterTypes?.length && isMonster === false) return false;
  for (const type of required.monsterTypes ?? []) checks.push(hasType(type));
  if (required.hasCompleteMonsterTypes) {
    if (attributes?.monsterTypes?.some(type => !required.monsterTypes?.includes(type))) {
      return false;
    }
    const complete = attributes?.hasCompleteMonsterTypes ?? identity.kind === 'known';
    if (!attributes?.monsterTypes || !complete) {
      checks.push(undefined);
    }
  }
  for (const key of ['attribute', 'race', 'rank', 'level'] as const) {
    if (required[key] !== undefined) {
      checks.push(attributes?.[key] === undefined ? undefined : required[key] === attributes[key]);
    }
  }
  for (const key of ['archetypes', 'linkArrows'] as const) {
    for (const entry of required[key] ?? []) {
      const list = attributes?.[key];
      if (list?.includes(entry)) checks.push(true);
      else checks.push(list && identity.kind === 'known' ? false : undefined);
    }
  }
  if (checks.includes(false)) return false;
  return checks.includes(undefined) ? undefined : true;
}
