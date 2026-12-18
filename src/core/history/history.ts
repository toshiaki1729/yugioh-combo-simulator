import type { ClauseAction, ClausePhase, EffectReference, Phase } from '../catalog/definitions';
import type { HandUse } from '../deck/deck';
import type { ChainId, InstanceId, LinkId, NodeId, OccurrenceId, Player } from '../identifiers';
import type { FieldOccurrence, LocatedCard } from '../state/cards';
import type { Judgment } from '../judgment/judgment';
import type { ProcessingMode } from '../manual/manual';
import type { RecordedOperation, UsageTransition } from '../operations/operations';
import type { Branch, BranchPremise, ChoiceOrigin, Landing, MemoReference } from '../route/route';
import type { ChainLink, OrderedTrigger, RecordedChoice, ResponseWindow } from './chain';

/** 不適用や失敗は理由付きで保存し、部分的に実行した操作も残す。 */
export type ClauseOutcome = {
  clauseKey: string;
  /** リンク自身と異なる定義の節が適用された場合に、その版を指定する。 */
  effect?: EffectReference;
  phase: ClausePhase | 'chainClose' | 'turnEnd';
  choices: readonly RecordedChoice[];
  operations: readonly Exclude<RecordedOperation, UsageTransition>[];
} & (
  | { status: 'applied'; reason?: string }
  | { status: 'skipped' | 'failed'; code: string; reason: string }
);

/** リンクを積む時点と、逆順に結果が分かる時点を別の手として保存する。 */
export type LifecyclePoint =
  | { kind: 'endTurn' }
  | { kind: 'procedure'; opens: Extract<ResponseWindow, { kind: 'afterProcedure' }>;
      description?: { kind: 'playerDescribed'; domain: 'procedure'; source: LocatedCard;
        label?: string };
      triggerOrder?: readonly OrderedTrigger[] }
  | { kind: 'activate'; link: ChainLink; respondsTo?: ResponseWindow;
      opens: Extract<ResponseWindow, { kind: 'link' }> }
  /** 両者のパスを一手にまとめる。最後にパスするのはリンクの発動者、
   * 手順やチェーンの直後なら非ターンプレイヤー。actor にその側を記録する。 */
  | { kind: 'pass'; window: ResponseWindow }
  | { kind: 'resolve'; chainId: ChainId; linkId: LinkId; description?: 'playerDescribed' }
  | { kind: 'closeChain'; chainId: ChainId;
      opens: Extract<ResponseWindow, { kind: 'afterChain' }>;
      triggerOrder?: readonly OrderedTrigger[] };

/** 新しい手順に記録する判定器の版。 */
export const CURRENT_EVALUATOR_VERSION = '7';

/** 記録にある判定器の版で、新しい規則を適用するか決める。 */
export function isEvaluatorAtLeast(version: string, minimum: string) {
  return Number(version) >= Number(minimum);
}

/** 効果で特殊召喚する場合、表示の指定がなければ表側表示にする。 */
export function getSummonDestinationFace(action: Extract<ClauseAction, { kind: 'summon' }>,
  phase: ClausePhase, evaluator = CURRENT_EVALUATOR_VERSION) {
  const effectSummon = phase === 'resolution' && action.method !== 'normal'
    && isEvaluatorAtLeast(evaluator, '7');
  return action.destinationFace ?? (effectSummon ? 'up' : undefined);
}

const responseRuleVersion = 6;

/** 応答の機会とデッキの残りを照合する版。 */
export function usesResponseRules(version: string) {
  return Number(version) >= responseRuleVersion;
}

/** 旧版で記録した魔法の手札発動とセット時の公開範囲を再生する。 */
export function usesLegacySpellRules(version: string) {
  return version === '1' || version === '2';
}

/** 規則・判定器・参照した各効果は独立して改訂される。 */
export interface EvaluationVersions {
  rules: string;
  evaluator: string;
  definitions: readonly EffectReference[];
}

/** 登場時に確認した永続効果の版と、自動判定できる範囲を残す。 */
export interface FieldEntryRecord {
  source: FieldOccurrence;
  effect: EffectReference;
  clauseKey: string;
  capability: 'restriction' | 'unsupported';
}

/** 一手を再生するための入力。選択に結び付いた正体の仮定は、その選択の時点で導入する。 */
export interface ExecutableNode {
  id: NodeId;
  /** 訂正を重ねても変わらない元の手順の ID。別の選択結果を試す枝には引き継がない。 */
  revisionOf?: NodeId;
  parentId: NodeId | null;
  choiceOrigin?: ChoiceOrigin;
  actor: Player;
  phase: Phase;
  lifecycle: LifecyclePoint;
  processing: ProcessingMode;
  versions: EvaluationVersions;
  /** 登場時に調べた永続効果の版。該当する効果がなかった場合は空配列を保存する。 */
  fieldEntryDefinitions?: readonly EffectReference[];
  /** 同名の別個体が異なる版を使えるように、登場ごとに版一覧の添字を残す。 */
  fieldEntryOccurrences?: readonly { occurrenceId: OccurrenceId;
    definitionIndexes: readonly number[] }[];
  fieldEntries?: readonly FieldEntryRecord[];
  premises: readonly BranchPremise[];
  clauses: readonly ClauseOutcome[];
  usageTransitions: readonly UsageTransition[];
  memo: readonly MemoReference[];
}

/** 判定文・表示用の結果・根拠は、再生できない過去の手にも残す。 */
export interface HistoricalView {
  nodeId: NodeId;
  versions: EvaluationVersions;
  summary: string;
  judgment: Judgment;
  /** 訂正時に一手が失敗・保留になっても、入力した操作は実行用記録に残る。 */
  operationsApplied?: boolean;
  labels: readonly string[];
  landing?: Landing;
  /** 同じ先端をもう一方の視点でも保存した場合の盤面。 */
  alternateLanding?: Landing;
  /** 複数の枝が同じ先端を使うとき、盤面を共有し、注記はここに挙げた各版から読む。 */
  landingBranches?: readonly (Pick<Branch, 'id' | 'revision'> & {
    /** この版が着地点を記録した時点で、共有盤面の比較元と異なっていた場合。 */
    baseline?: Landing['baseline'];
    /** 共有盤面と使用指定が異なる版は、その視点での手札全体の指定を持つ。 */
    handUse?: readonly { instanceId: InstanceId; use: HandUse }[];
  })[];
}

/** 実行用と閲覧用をそれぞれ単独で読み込める保存単位。 */
export interface HistoryNode {
  executable: ExecutableNode;
  historical: HistoricalView;
}
