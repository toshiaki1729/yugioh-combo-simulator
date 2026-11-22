import type { Diagnostic } from '../judgment/judgment';
import type { HandUse } from './deck';

/** 先攻の初手の枚数。先攻は 1 ターン目にドローしない（MD・OCG 共通）。 */
export const OPENING_HAND_SIZE = 5;

/** 0 以上 exclusiveMax 未満の整数を返す。テストでは決まった値を返す関数を渡す。 */
export type RandomSource = (exclusiveMax: number) => number;

/**
 * 初手に指定する 1 枚。登録したカードは CID で、無名の登録枠はメインデッキの何番目の枠か
 * （0 始まり）で、部分登録で登録していないカードは unregistered で指す。
 */
export type HandCardChoice =
  | { kind: 'card'; konamiId: number }
  | { kind: 'entry'; entryIndex: number }
  | { kind: 'unregistered' };

/** 指定した初手。並び順がそのまま保存する手札の順になる。 */
export interface SpecifiedOpeningRequest {
  method: 'specified';
  id: string;
  hand: readonly { card: HandCardChoice; use: HandUse }[];
}

/** 無作為に引く初手。使用しない手札は、引いた手札の何枚目か（0 始まり）で指定する。 */
export interface SampledOpeningRequest {
  method: 'sampled';
  id: string;
  random: RandomSource;
  reservedHandIndexes?: readonly number[];
}

/** 初手の作り方。 */
export type OpeningRequest = SpecifiedOpeningRequest | SampledOpeningRequest;

/** 作った値か、作れなかった理由を返す。 */
export type OpeningResult<T> = { ok: true; value: T } | { ok: false; diagnostic: Diagnostic };
