import { isObject } from './decoder';

/** JSON の項目順だけが異なる同一の記録を、配列の順序は保ったまま比較する。 */
export function matchesRecord(left: unknown, right: unknown): boolean {
  function orderFields(_key: string, value: unknown) {
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  }
  return left === right || JSON.stringify(left, orderFields) === JSON.stringify(right, orderFields);
}
