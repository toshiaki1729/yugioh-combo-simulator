import { expect, it, vi } from 'vitest';
import { createCryptoRandomSource } from '../../src/opening/cryptoRandom';

function scriptedBytes(...values: number[]) {
  let reads = 0;
  return vi.fn((bytes: Uint8Array) => {
    if (reads >= values.length) throw new Error('Unexpected byte read');
    bytes[0] = values[reads++];
  });
}

it('accepts bytes 0–239 at bound 60 with four preimages per result', () => {
  const bytes = scriptedBytes(...Array.from({ length: 240 }, (_, index) => index));
  const random = createCryptoRandomSource(bytes);
  const counts = Array<number>(60).fill(0);
  for (let value = 0; value < 240; value++) {
    const result = random(60);
    expect(result).toBe(value % 60);
    counts[result]++;
  }
  expect(counts).toEqual(Array(60).fill(4));
  expect(bytes).toHaveBeenCalledTimes(240);
});

it('rejects every byte 240–255 at bound 60 and returns 59 on the second read of 239', () => {
  for (let value = 240; value < 256; value++) {
    const bytes = scriptedBytes(value, 239);
    expect(createCryptoRandomSource(bytes)(60)).toBe(59);
    expect(bytes).toHaveBeenCalledTimes(2);
  }
});

it('accepts the last usable byte for every deck bound from 1 to 60', () => {
  for (let bound = 1; bound <= 60; bound++) {
    const bytes = scriptedBytes(256 - (256 % bound) - 1);
    expect(createCryptoRandomSource(bytes)(bound)).toBe(bound - 1);
    expect(bytes).toHaveBeenCalledTimes(1);
  }
});

it('avoids reading bytes for bounds outside the supported one-byte range', () => {
  const bytes = scriptedBytes();
  const random = createCryptoRandomSource(bytes);
  for (const bound of [NaN, 0, 1.5, 257]) expect(random(bound)).toBeNaN();
  expect(bytes).not.toHaveBeenCalled();
});

it('draws in range using the default Web Crypto source', () => {
  const random = createCryptoRandomSource();
  for (const bound of [1, 60, 256]) {
    const value = random(bound);
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(bound);
  }
});
