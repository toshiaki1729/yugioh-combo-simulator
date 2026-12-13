import { array, decodeCardAttributes, literals, nullable, object, optional, readPositive,
  readString, refuseRecord, type CardAttributes,
  uniqueArray, type Decoder, type DecodeResult } from '../core';
import { refuseDamagedRoute, type RouteBook } from './routeBook';

/** 手順の作者が指定できる領域。 */
export const goalZones = ['field', 'monster', 'spellTrap', 'fieldSpell', 'hand', 'graveyard',
  'banished', 'extra'] as const;
/** 場全体を一つの目標として指定できる。 */
export type GoalZone = typeof goalZones[number];
/** 枚数の初期値。 */
export const DEFAULT_GOAL_COUNT = 1;
/** 名前を含め、当時の目標をカタログなしで読める。 */
export interface GoalAlternative {
  konamiId: number; cardName: string; zone: GoalZone; count: number; attributes?: CardAttributes;
}
/** 同じ条件に並ぶ候補はどれか一つで達成する。 */
export interface GoalCondition { alternatives: readonly GoalAlternative[] }
/** 同じ段階の条件はすべて満たす必要がある。 */
export interface GoalTier { name: string; conditions: readonly GoalCondition[] }
/** 記録時点の段階名、カード名、順序、枚数。 */
export interface GoalRevision { revision: string; tiers: readonly GoalTier[] }
/** 初期の版番号だけの記録では目標の本文を復元できない。 */
export interface RouteGoals {
  head: string | null;
  history: readonly { revision: string; tiers?: readonly GoalTier[] }[];
}

const goalCount: Decoder<number> = (input, path) =>
  readPositive(input === undefined ? DEFAULT_GOAL_COUNT : input, path);
const alternative = object({ konamiId: readPositive, cardName: readString,
  zone: literals(...goalZones), count: goalCount, attributes: optional(decodeCardAttributes) });
const tier = object({ name: readString, conditions: array(object({
  alternatives: array(alternative),
})) });
/** 編集途中の空の段階・条件は保持し、判定時に未完成と示す。 */
export const decodeGoalRevision: Decoder<GoalRevision> = object({
  revision: readString, tiers: array(tier),
});
const history = object({ head: nullable(readString), history: uniqueArray(object({
  revision: readString, tiers: optional(array(tier)),
}), row => row.revision) });

/** 履歴内の版番号の重複と、現在の版への参照も検査する。 */
export const decodeRouteGoals: Decoder<RouteGoals> = (input, path = []) => {
  const result = history(input, path);
  if (!result.ok) return result;
  const { head } = result.value;
  if (head !== null && !result.value.history.some(row => row.revision === head)) {
    return refuseRecord('missing-entry', [...path, 'head'], head);
  }
  return result;
};

/** 現在または着地点に固定された目標の本文を返す。 */
export function readGoalRevision(goals: RouteGoals, revision = goals.head):
  GoalRevision | undefined {
  const row = goals.history.find(entry => entry.revision === revision);
  if (row?.tiers) return { revision: row.revision, tiers: row.tiers };
}

/** 旧版に触れず、変更した全文を新しい目標の版として確定する。 */
export function saveRouteGoals(book: RouteBook, tiers: readonly GoalTier[]):
  DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const counter = BigInt(book.counter) + 1n;
  const revision = `goals-${counter}`;
  const saved = decodeGoalRevision({ revision, tiers });
  if (!saved.ok) return saved;
  return { ok: true, value: { ...book, counter: String(counter),
    saveRevision: String(BigInt(book.saveRevision) + 1n),
    goals: { head: revision, history: [...book.goals.history, saved.value] } } };
}

type ListEdit<T> = { kind: 'add'; index: number; value: T } | { kind: 'remove'; index: number }
  | { kind: 'reorder'; index: number; to: number };
/** 指定した段階・条件・候補だけを並べ替えられる編集指示。 */
export type GoalEdit = ({ list: 'tiers' } & ListEdit<GoalTier>)
  | ({ list: 'conditions'; tier: number } & ListEdit<GoalCondition>)
  | ({ list: 'alternatives'; tier: number; condition: number } & ListEdit<GoalAlternative>);

function editList<T>(items: readonly T[], edit: ListEdit<T>): DecodeResult<T[]> {
  const result = [...items];
  const { index } = edit;
  const end = edit.kind === 'add' ? items.length : items.length - 1;
  if (!Number.isInteger(index) || index < 0 || index > end) {
    return refuseRecord('missing-entry', ['goals'], String(index));
  }
  if (edit.kind === 'add') result.splice(index, 0, edit.value);
  else {
    const [removed] = result.splice(index, 1);
    if (edit.kind === 'reorder') {
      if (!Number.isInteger(edit.to) || edit.to < 0 || edit.to > end) {
        return refuseRecord('missing-entry', ['goals'], String(edit.to));
      }
      result.splice(edit.to, 0, removed);
    }
  }
  return { ok: true, value: result };
}

/** 三段階の各一覧を元の順序を保って編集し、失敗した指示は公開しない。 */
export function editRouteGoals(book: RouteBook, edit: GoalEdit): DecodeResult<RouteBook> {
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const tiers = [...readGoalRevision(book.goals)?.tiers ?? []];
  if (edit.list === 'tiers') {
    const result = editList(tiers, edit);
    return result.ok ? saveRouteGoals(book, result.value) : result;
  }
  const selected = tiers[edit.tier];
  if (!selected) return refuseRecord('missing-entry', ['tiers', edit.tier]);
  let conditions = [...selected.conditions];
  if (edit.list === 'conditions') {
    const result = editList(conditions, edit);
    if (!result.ok) return result;
    conditions = result.value;
  } else {
    const condition = conditions[edit.condition];
    if (!condition) return refuseRecord('missing-entry', ['conditions', edit.condition]);
    const result = editList(condition.alternatives, edit);
    if (!result.ok) return result;
    conditions[edit.condition] = { alternatives: result.value };
  }
  tiers[edit.tier] = { ...selected, conditions };
  return saveRouteGoals(book, tiers);
}
