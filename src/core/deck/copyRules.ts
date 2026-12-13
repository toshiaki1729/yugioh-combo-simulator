import type { RulesContext } from '../catalog/evidence';
import { DEFAULT_COPY_LIMIT } from './deck';

/** 同じ構築上限を共有するグループ。 */
export function findRuleNameGroup(context: RulesContext | undefined, konamiId: number) {
  return context?.ruleNameGroups?.find(group => group.nameId === konamiId
    || group.aliases.some(alias => alias.konamiId === konamiId));
}

/** 同じ構築上限を使うすべての CID のうち、最も少ない上限を使う。 */
export function getCopyLimit(context: RulesContext | undefined, konamiId: number) {
  const group = findRuleNameGroup(context, konamiId);
  const ids = group ? [group.nameId, ...group.aliases.map(alias => alias.konamiId)] : [konamiId];
  const limits = context?.copyLimits?.filter(limit => ids.includes(limit.konamiId))
    .map(limit => limit.maximum);
  return limits?.length ? Math.min(...limits) : DEFAULT_COPY_LIMIT;
}

/** 元々の名前だけを持つ別名は、その表示名で宣言できない。 */
export function findReplacedName(context: RulesContext | undefined, konamiId: number) {
  const group = findRuleNameGroup(context, konamiId);
  return !group?.samePrintedName
    && group?.aliases.some(alias => alias.konamiId === konamiId && !alias.retainsPrintedName)
    ? group : undefined;
}

/** 同じ印刷名のカードを、宣言履歴では一つの名前として比較する。 */
export function getDeclarationKey(context: RulesContext | undefined, konamiId: number) {
  const group = findRuleNameGroup(context, konamiId);
  if (group?.samePrintedName) return group.nameId;
  return findReplacedName(context, konamiId)?.nameId ?? konamiId;
}

/** 宣言した名前を元々の名前として持つ CID を返す。 */
export function listDeclaredNameIds(context: RulesContext | undefined, konamiId: number) {
  const group = findRuleNameGroup(context, konamiId);
  return group && (group.samePrintedName || group.nameId === konamiId)
    ? [group.nameId, ...group.aliases.map(alias => alias.konamiId)] : [konamiId];
}
