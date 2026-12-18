import type { Catalog, LandingCard } from '../../core';
import type { compareBookBranch } from '../../moves';
import { describePlace } from '../route/candidateRows';
import { describeLandingCard } from '../route/zoneRows';
import { comparisonScreenMessages as words } from './comparisonScreenMessages';
import type { BookOutcome } from './goalRows';

/** compareBookBranch が返す、画面の順に並んだ比較。 */
export type BranchComparison = Extract<ReturnType<typeof compareBookBranch>, { ok: true }>['value'];

/** 比較の片側。記録の無い値は、0 や違いとして出さずに unknown の文で示す。 */
export type ComparisonSide =
  | { kind: 'lines'; lines: readonly string[] }
  | { kind: 'text'; text: string }
  | { kind: 'unknown'; text: string };

/** 見出しの下の 1 行。label は小見出し（無ければ見出しだけ）。 */
export interface ComparisonRow {
  readonly label?: string;
  readonly before: ComparisonSide;
  readonly after: ComparisonSide;
}

/** 1 つの見出しと、その下の行。行が無ければ note を出す。 */
export interface ComparisonBlock {
  readonly heading: string;
  readonly rows: readonly ComparisonRow[];
  readonly note?: string;
}

/** 文の並びの片側。 */
export function toLines(values: readonly string[]): ComparisonSide {
  return { kind: 'lines', lines: values };
}

/** 空なら「なし」と書く片側。 */
export function toLinesOrNone(values: readonly string[]): ComparisonSide {
  return values.length ? toLines(values) : { kind: 'unknown', text: words.none };
}

/** 停止・要確認・入力中の枝は、その枝が持てない値を「分かりません」と書く。 */
export function describeUnknown(outcome: BookOutcome | undefined): ComparisonSide {
  return { kind: 'unknown', text: outcome ? words.unknown[outcome.status] : words.unavailable };
}

/**
 * 両側の着地点から求める違い（手札・違う領域）で、片方の着地点がないときの文。着地点のない側
 * （先に枝の側）の「分かりません」を、違いとしてではなく 1 つの文で示す。
 */
export function describeMissingSide(comparison: BranchComparison) {
  const missing = comparison.after.landing ? comparison.before : comparison.after;
  const side = describeUnknown(missing);
  return side.kind === 'unknown' ? side.text : '';
}

/** 比較の側。無誘発ルート（before）と、比べる枝（after）。 */
export type ComparisonSideName = 'before' | 'after';

/** モデルの before・after を、記録の無い側を unknown にして 1 行にする。toSide はどちらの側かも受け取る。 */
export function readPair<T>(comparison: BranchComparison,
  pair: { before: T | undefined; after: T | undefined },
  toSide: (value: T, side: ComparisonSideName) => ComparisonSide, label?: string): ComparisonRow {
  const side = (name: ComparisonSideName, outcome: BookOutcome | undefined) => {
    const value = pair[name];
    return value === undefined ? describeUnknown(outcome) : toSide(value, name);
  };
  return { ...(label && { label }), before: side('before', comparison.before),
    after: side('after', comparison.after) };
}

/** 着地点のカードを、名前と場所の文にする。 */
export function describeCards(catalog: Catalog, cards: readonly LandingCard[]) {
  const names = { catalog, getCard: () => undefined };
  return cards.map(card => describeLandingCard(names, card, describePlace));
}
