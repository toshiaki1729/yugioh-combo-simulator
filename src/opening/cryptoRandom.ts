import type { RandomSource } from '../core';

const BYTE_RANGE = 256;

/** 1 バイトを均等に割り振れる範囲だけ使う。範囲外の上限はコアの乱数診断に渡す。 */
export function createCryptoRandomSource(
  getRandomValues: (bytes: Uint8Array) => void = bytes => globalThis.crypto.getRandomValues(bytes),
): RandomSource {
  const bytes = new Uint8Array(1);
  return exclusiveMax => {
    if (!Number.isInteger(exclusiveMax) || exclusiveMax < 1 || exclusiveMax > BYTE_RANGE) {
      return NaN;
    }
    const limit = BYTE_RANGE - (BYTE_RANGE % exclusiveMax);
    do {
      getRandomValues(bytes);
    } while (bytes[0] >= limit);
    return bytes[0] % exclusiveMax;
  };
}
