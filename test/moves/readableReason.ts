import { expect } from 'vitest';
import type { Diagnostic } from '../../src/core';

export const internalIdentifier = /(?:node|instance|link|window|chain|occurrence|restriction|branch|result|evidence):|\bCID\b|internal-(?:clause|option)-probe|undefined/u;

// 支払額・残り枚数は表示する数値。診断の詳細にある CID とは区別する。
export function checkReadableReason({ code, reason }: Pick<Diagnostic, 'code' | 'reason'>) {
  expect(reason, code).not.toMatch(internalIdentifier);
  if (code !== 'life-point-payment-invalid' && code !== 'deck-count-invalid') {
    expect(reason, code).not.toMatch(/\b\d{4,}\b/u);
  }
  expect(reason, code).toMatch(/[ぁ-んァ-ヶ一-龯].*。$/u);
}
