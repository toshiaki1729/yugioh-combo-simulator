import {
  applyNode, createFieldOccurrenceId, createInitialState, CURRENT_EVALUATOR_VERSION,
  getMoveLabels, introduceHandCard, type Branch, type BranchPremise, type CardDefinition,
  type Catalog,
  type DeckVersion, type DecodeResult, type Diagnostic,
  type ExecutableNode, type GameState, type HistoryNode, type InstanceId, type Judgment,
  type NodeId, type OccurrenceId, type Opening, type RouteArchive,
} from '../core';
import type { CardLookup } from '../deck';
import { refuseOpening } from '../opening/openingMessages';
import { isSameDeckVersion } from '../opening/recordedOpening';
import { moveMessages } from './moveMessages';
import { describeRouteDiagnostic, getBoardCardName } from './board';

/** 共通の初手、確定した経路と、操作単位の取り消し位置。 */
export interface RouteSession {
  readonly deck: DeckVersion;
  readonly opening: Opening;
  readonly catalog: Catalog;
  readonly getCard: CardLookup;
  readonly getBaseDefinition?: (konamiId: number) => CardDefinition | undefined;
  readonly state: GameState;
  readonly nodes: readonly HistoryNode[];
  readonly actions: readonly { nodeIds: readonly NodeId[]; before: GameState }[];
  readonly counter: bigint;
  readonly fork?: { archive: RouteArchive; branch: Branch };
  readonly bookContext?: { ref: Pick<Branch, 'id' | 'revision'>;
    readOnly?: Diagnostic;
    archiveFor(session: RouteSession): DecodeResult<RouteArchive> & {
      branch?: Pick<Branch, 'id' | 'revision'> } };
}

/** 保存済みの ID と重ならないよう、元の記録全体から採番の開始位置を求める。 */
export function readRouteCounter(record: Opening | RouteArchive) {
  let counter = 0n;
  for (const match of JSON.stringify(record).matchAll(/(?:node|chain|link|window|instance|restriction):move-(\d+)/g)) {
    const value = BigInt(match[1]);
    if (value > counter) counter = value;
  }
  return counter;
}

/** 初手を引き直さず、その構築版を経路に固定する。 */
export function startRouteSession(deck: DeckVersion, opening: Opening, catalog: Catalog,
  getCard: CardLookup): DecodeResult<RouteSession> {
  if (!isSameDeckVersion(deck, opening.deck)) {
    return refuseOpening('different-deck-version', ['opening', 'deck']);
  }
  return { ok: true, value: { deck, opening, catalog, getCard, state: createInitialState(opening),
    nodes: [], actions: [], counter: readRouteCounter(opening) } };
}

/** 応答を受け付ける時点と、処理中のチェーン・誘発・記録済みの着地点を読む。 */
export function getRouteStatus(session: RouteSession) {
  const { window, chain, pendingTriggers } = session.state;
  return { window, hasOpenChain: chain !== null, hasPendingTrigger: pendingTriggers.length > 0,
    landing: session.nodes.at(-1)?.historical.landing };
}

/** 一手の中で参照し合う値は同じ採番器から取り、登場は手順内の順番で区別する。 */
export interface StepContext {
  state: GameState;
  id: NodeId;
  nextId<K extends 'chain' | 'link' | 'window' | 'instance' | 'restriction'>(kind: K):
    `${K}:${string}`;
  enterField(instance: InstanceId): OccurrenceId;
}

/** 下書きと確定で、同じ開始位置から同じ順序の識別子を割り当てる。 */
export function createStepSequence(counter: bigint) {
  function nextId<K extends string>(kind: K): `${K}:${string}` {
    return `${kind}:move-${++counter}`;
  }
  return {
    get counter() { return counter; },
    nextId,
    nextStep(state: GameState): StepContext {
      const id = nextId('node');
      let entryIndex = 0;
      return { state, id, nextId,
        enterField: card => createFieldOccurrenceId(id, entryIndex++, card) };
    },
  };
}

type NodeFields = Partial<Pick<ExecutableNode,
  'actor' | 'processing' | 'clauses' | 'premises' | 'usageTransitions' | 'memo'>>;

/** 直前の盤面から、この一手で記録する内容を作る。 */
export type ActionStep = (context: StepContext) => NodeFields & {
  lifecycle: Exclude<ExecutableNode['lifecycle'], { kind: 'endTurn' }>;
  definitions?: ExecutableNode['versions']['definitions'];
  summary: string;
  checked: string;
};

/** 先端が変わると、以前の着地点の表示も消す。 */
export function clearTipLanding(nodes: readonly HistoryNode[]): readonly HistoryNode[] {
  const tip = nodes.at(-1);
  if (!tip?.historical.landing) return nodes;
  const { landing, alternateLanding, landingBranches, ...historical } = tip.historical;
  const labels = getMoveLabels(tip.executable);
  return [...nodes.slice(0, -1), { ...tip, historical: { ...historical, labels } }];
}

/** 回答途中の盤面と採番を一操作の中に閉じ、最後にまとめて確定する。 */
export function startActionRecording(session: RouteSession, isPreparingOrder = false) {
  let state = session.state;
  const sequence = createStepSequence(session.counter);
  const records: HistoryNode[] = [];
  let introduction: Extract<BranchPremise, { kind: 'introduce' }> | undefined;
  function stageResponseCard(konamiId: number,
    notes: Pick<BranchPremise, 'assumptions' | 'requiredConditions' | 'evidenceIds'>) {
    const instanceId = sequence.nextId('instance');
    const card = { instanceId, owner: 'opponent', location: { zone: 'hand', player: 'opponent' },
      identity: { kind: 'known', konamiId } } as const;
    const tentative = { ...state };
    const failure = introduceHandCard(tentative, card, session.catalog, CURRENT_EVALUATOR_VERSION,
      `「${getBoardCardName(session, card.identity)}」`);
    if (failure) return failure;
    const { assumptions, evidenceIds, requiredConditions } = notes;
    introduction = { kind: 'introduce', cards: [card], assumptions, evidenceIds,
      ...(requiredConditions && { requiredConditions }) };
    state = tentative;
    return { ok: true, card } as const;
  }
  function preview(id: NodeId, fieldsToRecord: ReturnType<ActionStep>, before = state) {
    const { lifecycle, definitions = [], summary, checked, ...fields } = fieldsToRecord;
    const parentId = before.history?.at(-1)?.nodeId ?? null;
    const input: ExecutableNode = { actor: 'self', processing: { mode: 'automatic' },
      clauses: [], usageTransitions: [], premises: [], memo: [], ...fields,
      id, parentId, lifecycle, phase: 'main1',
      versions: { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions } };
    return applyNode(before, input, session.catalog, 'commit',
      identity => getBoardCardName(session, identity));
  }
  function record(id: NodeId, fields: ReturnType<ActionStep>) {
    const { summary, checked } = fields;
    const withCard = introduction && { ...fields,
      premises: [introduction, ...fields.premises ?? []] };
    let result = withCard ? preview(id, withCard, session.state) : preview(id, fields);
    const { lifecycle } = fields;
    // 順番を尋ねるための仮の盤面にも強制誘発をすべて載せる。回答時は指定順で再検査する。
    if (isPreparingOrder && !result.ok && result.requiredTriggers
      && (lifecycle.kind === 'procedure' || lifecycle.kind === 'closeChain')) {
      result = preview(id, { ...fields,
        lifecycle: { ...lifecycle, triggerOrder: result.requiredTriggers } });
    }
    if (!result.ok) return result;
    const { executable } = result;
    const judgment: Judgment = result.judgment ?? { scope: 'move', origin: 'recorded',
      ...(result.checkedStates && { checkedStates: result.checkedStates }),
      status: moveMessages.unjudged, evidenceIds: [], finding: { code: 'move-not-evaluated',
        path: ['nodes', id], nodeId: id, reason: checked } };
    if (judgment.finding.unnamedCardIds?.length) {
      judgment.finding = describeRouteDiagnostic(session, result.value, judgment.finding);
    }
    records.push({ executable, historical: { nodeId: id, versions: executable.versions,
      summary, judgment, operationsApplied: true, labels: getMoveLabels(executable) } });
    introduction = undefined;
    state = result.value;
  }
  return {
    get state() { return state; },
    get counter() { return sequence.counter; },
    stageResponseCard,
    nextStep: () => sequence.nextStep(state),
    preview,
    record,
    finish(): RouteSession {
      const nodeIds = records.map(record => record.executable.id);
      const action = { before: session.state, nodeIds };
      return { ...session, state, counter: sequence.counter, actions: [...session.actions, action],
        nodes: [...clearTipLanding(session.nodes), ...records] };
    },
  };
}

/** 全手順を仮の盤面に順に適用し、すべて通ったときだけ一つの操作として返す。 */
export function commitPlayerAction(session: RouteSession,
  steps: readonly [ActionStep, ...ActionStep[]]) {
  const diagnostic = session.bookContext?.readOnly;
  if (diagnostic) return { ok: false, diagnostic } as const;
  const recording = startActionRecording(session);
  for (const build of steps) {
    const context = recording.nextStep();
    const failure = recording.record(context.id, build(context));
    if (failure) return failure;
  }
  return { ok: true, value: recording.finish() } as const;
}

/** 直前のプレイヤー操作を丸ごと戻し、採番位置だけは保持する。 */
export function undoPlayerAction(session: RouteSession): RouteSession {
  const action = session.actions.at(-1);
  if (!action || session.bookContext?.readOnly) return session;
  return { ...session, state: action.before, actions: session.actions.slice(0, -1),
    nodes: clearTipLanding(session.nodes.slice(0, -action.nodeIds.length)) };
}
