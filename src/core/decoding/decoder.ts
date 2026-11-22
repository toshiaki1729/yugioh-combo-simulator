import type { Diagnostic } from '../judgment/judgment';
import { fail } from './messages';

/** 保存場所を呼び出し元から子の項目に引き継ぐ。 */
export type RecordPath = Diagnostic['path'];
/** 検証した値か、最初に読めなかった項目を返す。 */
export type DecodeResult<T> = { ok: true; value: T } | { ok: false; diagnostic: Diagnostic };
/** JSON 境界でのみ使用する。 */
export type Decoder<T> = (input: unknown, path?: RecordPath) => DecodeResult<T>;

type Fields = Record<string, Decoder<unknown>>;
type Value<D> = D extends Decoder<infer T> ? T : never;
type ObjectValue<F extends Fields> =
  { [K in keyof F as undefined extends Value<F[K]> ? never : K]: Value<F[K]> } &
  { [K in keyof F as undefined extends Value<F[K]> ? K : never]?: Value<F[K]> };

function isObject(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

const readString: Decoder<string> = (input, path = []) =>
  typeof input === 'string' ? { ok: true, value: input } : fail('invalid-string', path);

const readBoolean: Decoder<boolean> = (input, path = []) =>
  typeof input === 'boolean' ? { ok: true, value: input } : fail('invalid-boolean', path);

function integerFrom(minimum: number): Decoder<number> {
  return (input, path = []) =>
    typeof input === 'number' && Number.isSafeInteger(input) && input >= minimum
      ? { ok: true, value: input } : fail('invalid-integer', path, String(minimum));
}

const readCount = integerFrom(0);
const readPositive = integerFrom(1);

function literals<const T extends string>(...values: T[]): Decoder<T> {
  return (input, path = []) => {
    const value = values.find(candidate => candidate === input);
    return value !== undefined
      ? { ok: true, value } : fail('invalid-choice', path, values.join('・'));
  };
}

function identifier<T extends string>(prefix: T): Decoder<`${T}:${string}`> {
  const start = `${prefix}:`;
  return (input, path = []) => {
    if (typeof input !== 'string' || !input.startsWith(start) || input.length === start.length) {
      return fail('invalid-identifier', path, start);
    }
    return { ok: true, value: input as `${T}:${string}` };
  };
}

function optional<T>(decode: Decoder<T>): Decoder<T | undefined> {
  return (input, path) => input === undefined
    ? { ok: true, value: undefined } : decode(input, path);
}

function nullable<T>(decode: Decoder<T>): Decoder<T | null> {
  return (input, path) => input === null ? { ok: true, value: null } : decode(input, path);
}

function array<T>(decode: Decoder<T>): Decoder<T[]> {
  return (input, path = []) => {
    if (!Array.isArray(input)) return fail('invalid-array', path);
    const value: T[] = [];
    for (let i = 0; i < input.length; i++) {
      const result = decode(input[i], [...path, i]);
      if (!result.ok) return result;
      value.push(result.value);
    }
    return { ok: true, value };
  };
}

function object<F extends Fields>(fields: F): Decoder<ObjectValue<F>> {
  return (input, path = []) => {
    if (!isObject(input)) return fail('invalid-object', path);
    const value: Record<string, unknown> = {};
    for (const [key, decode] of Object.entries(fields)) {
      const result = decode(Object.hasOwn(input, key) ? input[key] : undefined, [...path, key]);
      if (!result.ok) return result;
      if (result.value !== undefined) value[key] = result.value;
    }
    const extra = Object.keys(input).find(key => !Object.hasOwn(fields, key));
    if (extra !== undefined) return fail('unexpected-field', [...path, extra]);
    return { ok: true, value: value as ObjectValue<F> };
  };
}

type VariantValue<K extends string, F extends Fields, V extends Record<string, Fields>> = {
  [Tag in keyof V]: Record<K, Tag> & ObjectValue<F> & ObjectValue<V[Tag]>
}[keyof V];

function variants<K extends string, F extends Fields, V extends Record<string, Fields>>(
  key: K, common: F, variantsByTag: V,
): Decoder<VariantValue<K, F, V>> {
  return (input, path = []) => {
    if (!isObject(input)) return fail('invalid-object', path);
    const tag = input[key];
    if (typeof tag !== 'string' || !Object.hasOwn(variantsByTag, tag)) {
      return fail('invalid-choice', [...path, key], Object.keys(variantsByTag).join('・'));
    }
    const decode = object({ ...common, [key]: literals(tag), ...variantsByTag[tag] });
    return decode(input, path) as DecodeResult<VariantValue<K, F, V>>;
  };
}

function byPresence<A, B>(key: string, present: Decoder<A>, absent: Decoder<B>): Decoder<A | B> {
  return (input, path) => isObject(input) && Object.hasOwn(input, key)
    ? present(input, path) : absent(input, path);
}

function uniqueArray<T>(
  decode: Decoder<T>, keyOf: (value: T) => string | number, keyPath: readonly string[] = [],
): Decoder<T[]> {
  return (input, path = []) => {
    const result = array(decode)(input, path);
    if (!result.ok) return result;
    const seen = new Set<string | number>();
    for (const [index, value] of result.value.entries()) {
      const key = keyOf(value);
      if (seen.has(key)) return fail('duplicate-id', [...path, index, ...keyPath], String(key));
      seen.add(key);
    }
    return result;
  };
}

export {
  array, byPresence, identifier, isObject, literals, nullable, object, optional, readBoolean,
  readCount, readPositive, readString, uniqueArray, variants,
};
