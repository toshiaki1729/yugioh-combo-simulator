import type { CardData } from '../carddb';
import type { ChainLink, ChoiceDefinition, ClauseAction, ClauseOutcome, Condition, Diagnostic,
  EffectReference, FieldPlacement, FieldSlot, GameState, HistoryNode, InstanceId, LinkId,
  LocatedCard, Location, JudgmentStatus, NodeId, Player, Selector, SummonMethod } from '../core';
import type { ProcedureKind } from './procedureChoices';
import type { RouteSession } from './routeSession';

/** 手順の入力は現在の盤面から、解決の入力は保存済みリンクから始める。 */
export type DraftRequest =
  | { kind: 'procedure'; procedure: ProcedureKind }
  | { kind: 'activation'; actor?: Player; source?: InstanceId }
  | { kind: 'resolution'; linkId?: LinkId };

/** 回答列だけを保存し、以前の候補や仮の盤面を使い回さない。 */
export interface MoveDraft {
  request: DraftRequest;
  answers: readonly DraftAnswer[];
}

/** 選択肢の識別子と手動の操作を分け、操作に架空の選択キーを与えない。 */
export type DraftAnswer =
  | { kind: 'select'; ids: readonly string[] }
  | { kind: 'name'; konamiId: number }
  | { kind: 'manual'; operations: ClauseOutcome['operations']; status: 'applied' | 'failed' };

/** 画面で組み立てる質問の種類。 */
export type QuestionKind = 'source' | 'effect' | 'materials' | 'slot' | 'position' | 'face'
  | ChoiceDefinition['kind'] | 'operand' | 'host' | 'destination' | 'recipient' | 'link'
  | 'searchName' | 'drawMode' | 'drawCard' | 'observedCard' | 'clauseStatus'
  | 'partialCards' | 'manualClause' | 'windowTiming' | 'triggerOrder' | 'auxiliaryEffect';

/** 表示用の語彙だけで選択先の処理を説明する。 */
export interface OptionPart {
  action: ClauseAction['kind'] | 'manual';
  sourceText?: string;
  face?: FieldPlacement['face'];
  selector?: Selector;
  destination?: Location['zone'];
  reason?: Extract<ClauseAction, { kind: 'move' }>['reason'];
  side?: 'actor' | 'other';
  method?: SummonMethod;
  quantity?: number;
  choices?: readonly { selector: Selector; minimum: number; maximum: number }[];
}

/** 個体・枠・定義を区別できる候補。識別子は表示文には使わない。 */
export interface DraftCandidate {
  id: string;
  konamiId?: number;
  label?: string;
  card?: LocatedCard;
  slot?: FieldSlot;
  position?: FieldPlacement['position'];
  face?: FieldPlacement['face'];
  effect?: EffectReference;
  effectLabel?: string;
  number?: number;
  grantSource?: LocatedCard;
  description?: readonly OptionPart[];
  options?: readonly DraftCandidate[];
  conditions?: readonly Condition[];
  match?: 'matches' | 'doesNotMatch' | 'informationMissing';
  diagnostic?: DraftDiagnostic;
}

/** 処理の入力と選択枚数をそのまま描画するための見出しの要素。 */
export interface DraftLegend {
  action?: ClauseAction['kind'] | ProcedureKind | 'manual';
  source?: LocatedCard;
  effect?: EffectReference;
  clauseKey?: string;
  choiceKey?: string;
  zones?: readonly Location['zone'][];
  destination?: Location['zone'];
  quantity?: number;
  operand?: LocatedCard;
  sourceText?: string;
}

/** 名前の検索だけは経路の外から注入したカードデータも候補に含める。 */
export interface DraftQuestion extends DraftLegend {
  notice?: string;
  code?: 'manual-required';
  kind: QuestionKind;
  minimum: number;
  maximum: number;
  candidates: readonly DraftCandidate[];
  names?: readonly DraftCandidate[];
  search?: (text: string) => readonly DraftCandidate[];
}

/** カードデータベースの名前検索をそのまま渡せる。 */
export type NameSearch = (text: string) => readonly Pick<CardData, 'konamiId' | 'name'>[];

/** 一つの入力を読み直す間だけ使う作業用の盤面。 */
export interface DraftFrame {
  session: RouteSession;
  state: GameState;
  operations: ClauseOutcome['operations'][number][];
  legend: DraftLegend;
  searchCards?: NameSearch;
}

/** 入力を止めたコアの判定を、理由とともに返す。 */
export type DraftDiagnostic = Diagnostic & { status?: JudgmentStatus };

/** 質問または診断で中断できる入力処理。 */
export type Walk<T> = Generator<DraftQuestion | DraftDiagnostic, T, DraftAnswer>;

/** 手順は確定可能な経路を、効果は次のタスクでリンクに束ねる節を返す。 */
export type DraftCompletion =
  | { kind: 'procedure'; session: RouteSession; nodes: readonly HistoryNode[] }
  | { kind: 'clauses'; source: LocatedCard; effect: EffectReference; grantSource?: LocatedCard;
      actor: Player; phase: 'activation' | 'resolution'; clauses: readonly ClauseOutcome[];
      nodeId: NodeId; counter: bigint; link: ChainLink };
