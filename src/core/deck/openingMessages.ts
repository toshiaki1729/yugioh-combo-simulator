import type { Diagnostic } from '../judgment/judgment';

type Position = { position: number };
type CardFact = Position & { konamiId: number };
type EntryFact = Position & { entryNumber: number };
type Limit = { limit: number };

const messages = {
  'hand-size-mismatch': ({ expected, actual }: { expected: number; actual: number }) =>
    `初手には ${expected} 枚のカードを指定してください（指定は ${actual} 枚です）。`,
  'card-in-extra-deck': ({ position, konamiId }: CardFact) =>
    `初手の ${position} 枚目に指定したカード（CID ${konamiId}）はエクストラデッキのカードです。`
    + '初手にはメインデッキのカードを指定してください。',
  'card-in-side-deck': ({ position, konamiId }: CardFact) =>
    `初手の ${position} 枚目に指定したカード（CID ${konamiId}）はサイドデッキのカードです。`
    + '初手にはメインデッキのカードを指定してください。',
  'card-not-registered': ({ position, konamiId }: CardFact) =>
    `初手の ${position} 枚目に指定したカード（CID ${konamiId}）はデッキに登録されていません。`,
  'entry-not-found': ({ position, entryNumber }: EntryFact) =>
    `初手の ${position} 枚目に指定した登録枠（メインデッキの ${entryNumber} 番目）はありません。`,
  'card-copies-exceeded': ({ position, konamiId, limit }: CardFact & Limit) =>
    `初手の ${position} 枚目までに指定したカード（CID ${konamiId}）の枚数が、`
    + `デッキの登録枚数（${limit} 枚）を超えています。`,
  'entry-copies-exceeded': ({ position, entryNumber, limit }: EntryFact & Limit) =>
    `初手の ${position} 枚目までに指定した登録枠（メインデッキの ${entryNumber} 番目）の枚数が、`
    + `登録枚数（${limit} 枚）を超えています。`,
  'unregistered-copies-exceeded': ({ position, limit }: Position & Limit) =>
    `初手の ${position} 枚目までに指定した未登録のカードの枚数が、`
    + `メインデッキの未登録の枚数（${limit} 枚）を超えています。`,
  'main-total-mismatch': ({ sum, total }: { sum: number; total: number }) =>
    `メインデッキに登録した枚数の合計（${sum} 枚）が、メインデッキの枚数（${total} 枚）と合いません。`,
  'deck-too-small': ({ total, handSize }: { total: number; handSize: number }) =>
    `メインデッキが ${total} 枚のため、初手の ${handSize} 枚を引けません。`,
  'invalid-random-value': ({ value, exclusiveMax }: { value: number; exclusiveMax: number }) =>
    `乱数の値「${value}」が 0 以上 ${exclusiveMax} 未満の整数ではありません。`,
  'reserved-index-out-of-range': ({ position, handSize }: Position & { handSize: number }) =>
    `使用しない手札に指定した ${position} 枚目は、初手の ${handSize} 枚の中にありません。`,
} as const;

/** 初手を作れなかった理由の識別子。 */
export type OpeningDiagnosticCode = keyof typeof messages;
type Facts<C extends OpeningDiagnosticCode> = Parameters<(typeof messages)[C]>[0];

/** 初手の作成に失敗した理由を、日本語の文と機械用の位置で返す。 */
export function failOpening<C extends OpeningDiagnosticCode>(
  code: C, path: Diagnostic['path'], facts: Facts<C>, detail?: string,
) {
  const format = messages[code] as (values: Facts<C>) => string;
  const diagnostic: Diagnostic = { code, reason: format(facts), path };
  if (detail !== undefined) diagnostic.detail = detail;
  return { ok: false, diagnostic } as const;
}
