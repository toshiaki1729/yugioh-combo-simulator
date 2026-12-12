import type { CardData } from '../carddb';
import type { BranchPremise, ChainLink, ChoiceDefinition, ClauseAction, ClauseOutcome, Condition,
  Diagnostic, EffectReference, LifecyclePoint, FieldPlacement, FieldSlot, GameState, HistoryNode,
  InstanceId,
  LinkId, LocatedCard, Location, JudgmentStatus, NodeId, Player, Selector, SummonMethod }
  from '../core';
import type { ProcedureKind } from './procedureChoices';
import type { RouteSession } from './routeSession';

/** 手順の入力は現在の盤面から、解決の入力は保存済みリンクから始める。 */
export type DraftRequest =
  | { kind: 'procedure'; procedure: ProcedureKind }
  | { kind: 'activation'; actor?: Player; source?: InstanceId }
  | { kind: 'manualActivation'; actor?: Player; source?: InstanceId; label?: string;
      description: { domain: 'monster' } | { domain: 'spellTrap';
        activation: 'effect' | 'stayOnField' | 'sendToGraveyard' } }
  | { kind: 'manualProcedure'; actor?: Player; source?: InstanceId; label?: string }
  | { kind: 'specialProcedure' }
  | { kind: 'windowResponse'; branch: import('./routeBook').BookBranchRef;
      windowId: import('../core').WindowId; warned: readonly number[] }
  | { kind: 'resolution'; linkId?: LinkId };

/** 回答列だけを保存し、以前の候補や仮の盤面を使い回さない。 */
export interface MoveDraft {
  request: DraftRequest;
  answers: readonly DraftAnswer[];
  choiceFork?: ChoiceDraftOrigin;
}

/** 選択の下書きだけが参照する、分岐元の版と記録された回答。 */
export interface ChoiceDraftOrigin {
  branch: import('./routeBook').BookBranchRef;
  record: HistoryNode;
  clause: ClauseOutcome;
  choice: import('../core').RecordedChoice;
  cardName: string;
}

/** 手動で記録する一手の説明と、プレイヤーが選んだ出典。 */
export interface ManualNotes {
  playerChoice: string;
  evidenceNote: string;
  evidenceIds?: readonly string[];
  remainingUnknowns?: readonly string[];
}

/** 選択肢の識別子と手動の操作を分け、操作に架空の選択キーを与えない。 */
export type DraftAnswer =
  | { kind: 'select'; ids: readonly string[] }
  | { kind: 'name'; konamiId: number;
      premise?: Pick<BranchPremise, 'assumptions' | 'requiredConditions' | 'evidenceIds'> }
  | { kind: 'amount'; value: number }
  | { kind: 'notes'; notes: ManualNotes }
  | { kind: 'manual'; operations: ClauseOutcome['operations']; status: 'applied' | 'failed';
      notes?: ManualNotes };

/** 画面で組み立てる質問の種類。 */
export type QuestionKind = 'source' | 'effect' | 'materials' | 'slot' | 'position' | 'face'
  | ChoiceDefinition['kind'] | 'operand' | 'host' | 'destination' | 'recipient' | 'link'
  | 'searchName' | 'drawMode' | 'drawCard' | 'observedCard' | 'clauseStatus'
  | 'manualNotes' | 'moveReason' | 'moveCause' | 'summonMethod' | 'amount'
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
  count?: number;
  memberIds?: readonly InstanceId[];
  finding?: DraftDiagnostic;
  konamiId?: number;
  label?: string;
  card?: LocatedCard;
  slot?: FieldSlot;
  position?: FieldPlacement['position'];
  face?: FieldPlacement['face'];
  effect?: EffectReference;
  isCardActivation?: boolean;
  effectLabel?: string;
  triggerClass?: import('../core').TriggerClass;
  isRequired?: boolean;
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
  legendText?: string;
  byHand?: boolean;
  reason?: Extract<ClauseAction, { kind: 'move' }>['reason'];
  cause?: Extract<ClauseAction, { kind: 'move' }>['cause'];
  method?: SummonMethod;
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
  isOptional?: boolean;
  notice?: string;
  diagnostic?: DraftDiagnostic;
  code?: 'manual-required';
  kind: QuestionKind;
  minimum: number;
  maximum: number;
  candidates: readonly DraftCandidate[];
  /** デッキ内で区別できない枠をまとめた表示用の行。回答は元の候補の ID を使う。 */
  groupedCandidates?: readonly DraftCandidate[];
  cardGroups?: readonly { label: string; candidates: readonly DraftCandidate[] }[];
  names?: readonly DraftCandidate[];
  search?: (text: string) => readonly DraftCandidate[];
}

/** カードデータベースの名前検索をそのまま渡せる。 */
export type NameSearch = (text: string) => readonly Pick<CardData, 'konamiId' | 'name'>[];

/** 一つの入力を読み直す間だけ使う作業用の盤面。 */
export interface DraftFrame {
  identityPremises: Extract<BranchPremise, { kind: 'assumeDeckIdentity' }>[];
  selectedInstances: Set<InstanceId>;
  choiceFork?: ChoiceDraftOrigin;
  isFixedResponse?: boolean;
  automaticPlacement?: string;
  session: RouteSession;
  state: GameState;
  operations: ClauseOutcome['operations'][number][];
  legend: DraftLegend;
  searchCards?: NameSearch;
  manual: { needsNotes?: boolean; notes?: ManualNotes };
  activationPoint?: Extract<LifecyclePoint, { kind: 'activate' }>;
}

/** 入力を止めたコアの判定を、理由とともに返す。 */
export type DraftDiagnostic = Diagnostic & { status?: JudgmentStatus };

/** 回答済みの質問を通過するときは、表示用の誘発候補を調べ直さない。 */
export interface PendingDraftQuestion extends DraftQuestion {
  continuationFor?: DraftDiagnostic;
  listCardGroups?: () => NonNullable<DraftQuestion['cardGroups']>;
}

/** 質問または診断で中断できる入力処理。 */
export type Walk<T> = Generator<PendingDraftQuestion | DraftDiagnostic, T, DraftAnswer>;

/** 手順は確定可能な経路を、効果は次のタスクでリンクに束ねる節を返す。 */
export type DraftCompletion =
  | { kind: 'procedure'; session: RouteSession; nodes: readonly HistoryNode[] }
  | { kind: 'described'; nodes: readonly HistoryNode[] }
  | { kind: 'clauses'; source: LocatedCard; effect: EffectReference; grantSource?: LocatedCard;
      actor: Player; phase: 'activation' | 'resolution'; clauses: readonly ClauseOutcome[];
      nodeId: NodeId; counter: bigint; link: ChainLink };
