import type { Catalog } from '../catalog/definitions';
import type { CardAttributes, CardIdentity } from './cards';

/** 手札やメインデッキに戻す場合も、裏側のエクストラデッキに戻る種類。 */
export const extraDeckTypes = ['fusion', 'synchro', 'xyz', 'link'] as const;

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
  return { isMonster, hasType };
}
