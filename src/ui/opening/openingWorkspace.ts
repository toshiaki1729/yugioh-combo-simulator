import type {
  DeckReference, DeckVersion, Diagnostic, GameState, Opening, OpeningResult,
} from '../../core';
import type { DeckDraft } from '../../deck';
import { createSpecifiedPicks, toggleOpeningUse, type SpecifiedPicks } from '../../opening';
import { openingScreenMessages as messages } from './openingScreenMessages';

/** 作った初手の記録と、記録から導いた最初の盤面、初手を作ったデッキの版。 */
export interface MadeOpening {
  readonly opening: Opening;
  readonly state: GameState;
  /** 展開の入力は、今の下書きではなくこの版から組み立てる。 */
  readonly deck: DeckVersion;
  /** 保存済みのルートを開くときは、見出しへフォーカスを移さない。 */
  readonly shouldFocus?: boolean;
}

/** 手順を入力した後に初手を作り直す方法。確認を待つ間だけ持つ。 */
export type RemakeMethod = 'specified' | 'random';

/** 初手の画面の状態。デッキの下書きと同じ state に置き、一度の更新で一緒に変える。 */
export interface OpeningWorkspace {
  /** 指定中の手札。undefined なら指定を始めていない。 */
  readonly picks: SpecifiedPicks | undefined;
  /** 最後に作った初手。新しく作ると置き換える。 */
  readonly made: MadeOpening | undefined;
  /** 読み上げる status に出す直前の操作の結果。 */
  readonly notice: string;
  /** コアや src/opening が受け付けなかった理由。 */
  readonly error: string;
  /** 新しいルートを作る確認を待っているとき、その作り方。 */
  readonly pendingRemake?: RemakeMethod;
}

/** 指定も初手もない状態。 */
export const initialOpeningWorkspace: OpeningWorkspace = {
  picks: undefined, made: undefined, notice: '', error: '',
};

/** convertDeckDraft と同じ形で、下書きの今の版を指す。 */
export function getDraftReference(draft: DeckDraft): DeckReference {
  return { deckId: draft.deckId, revision: String(draft.revision) };
}

/** デッキの内容が変わったら、指定中の手札を新しい版で空にし直す。作った初手は残す。 */
export function followDeckChange(
  workspace: OpeningWorkspace, reference: DeckReference,
): OpeningWorkspace {
  const unchanged = { ...workspace, notice: '', error: '', pendingRemake: undefined };
  if (!workspace.picks) return unchanged;
  const hadPicks = workspace.picks.hand.length > 0;
  const notice = hadPicks ? messages.picksCleared : '';
  return { ...unchanged, picks: createSpecifiedPicks(reference), notice };
}

function refuse(workspace: OpeningWorkspace, diagnostic: Diagnostic): OpeningWorkspace {
  return { ...workspace, error: diagnostic.reason };
}

/** 指定を始める。指定中なら、選んだ手札をそのまま残す。 */
export function startPicking(
  workspace: OpeningWorkspace, reference: DeckReference,
): OpeningWorkspace {
  if (workspace.picks) return workspace;
  return { ...workspace, picks: createSpecifiedPicks(reference), notice: '', error: '' };
}

/** 選択を変えた結果を反映する。受け付けなかったときは理由だけを出す。 */
export function changePicks(
  workspace: OpeningWorkspace, result: OpeningResult<SpecifiedPicks>,
): OpeningWorkspace {
  if (!result.ok) return refuse(workspace, result.diagnostic);
  return { ...workspace, picks: result.value, notice: '', error: '' };
}

/** 作った初手で置き換える。指定で作ったときは、指定中の手札を渡さずに消す。 */
export function replaceOpening(
  workspace: OpeningWorkspace, result: OpeningResult<Omit<MadeOpening, 'deck'>>,
  picks: SpecifiedPicks | undefined, deck: DeckVersion,
): OpeningWorkspace {
  if (!result.ok) return { ...refuse(workspace, result.diagnostic), pendingRemake: undefined };
  const made = { ...result.value, deck, shouldFocus: true };
  return { picks, made, notice: messages.made, error: '' };
}

/** 新しいルートを作る前に確認を求める。乱数はまだ使わない。 */
export function requestRemake(workspace: OpeningWorkspace, method: RemakeMethod): OpeningWorkspace {
  return { ...workspace, pendingRemake: method, notice: '', error: '' };
}

/** 確認で「やめる」を選んだとき。初手も手順も変えない。 */
export function cancelRemake(workspace: OpeningWorkspace): OpeningWorkspace {
  return workspace.pendingRemake ? { ...workspace, pendingRemake: undefined } : workspace;
}

/** 作った初手の 1 枚の「使わない」だけを切り替える。引いたカードと残りのデッキは変えない。 */
export function toggleMadeUse(workspace: OpeningWorkspace, position: number): OpeningWorkspace {
  if (!workspace.made) return workspace;
  const result = toggleOpeningUse(workspace.made.opening, position);
  if (!result.ok) return refuse(workspace, result.diagnostic);
  const made = { ...result.value, deck: workspace.made.deck };
  return { ...workspace, made, notice: '', error: '' };
}
