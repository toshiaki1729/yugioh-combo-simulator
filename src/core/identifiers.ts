/** 同じカード名でも、対局中の各 1 枚を区別する。 */
export type InstanceId = `instance:${string}`;

/** 同じ個体が場を離れて戻った場合は別の値を使う。 */
export type OccurrenceId = `occurrence:${string}`;

/** 共通の手順を複製せずに参照する。 */
export type NodeId = `node:${string}`;

/** チェーン全体を指す。 */
export type ChainId = `chain:${string}`;

/** 解決前後で変わらないチェーン上の効果の識別子。 */
export type LinkId = `link:${string}`;

/** 分岐元と応答を同じ機会に結び付ける。 */
export type WindowId = `window:${string}`;

/** 同じ到達点からでも別のルートを保存できる。 */
export type BranchId = `branch:${string}`;

/** 手番が変わっても同じ側を指す。 */
export type Player = 'self' | 'opponent';
