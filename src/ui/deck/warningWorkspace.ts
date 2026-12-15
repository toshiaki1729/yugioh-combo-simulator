import type { DecodeResult } from '../../core';
import {
  createDeckWarningSetting, createWarningEnvironment, deleteWarningEnvironment,
  getEffectiveWarnings, renameWarningEnvironment, resetDeckWarning, selectWarningEnvironment,
  setDeckWarning, setEnvironmentWarning, type DeckWarningSetting, type WarningEnvironment,
} from '../../warnings';
import { warningScreenMessages as messages } from './warningScreenMessages';

/**
 * ページ全体で 1 つ持つ、警戒する誘発の設定。環境は複数のデッキで共有し、デッキごとの追加・解除は
 * デッキの ID で引く。
 */
export interface WarningWorkspace {
  readonly environments: readonly WarningEnvironment[];
  readonly decks: Readonly<Record<string, DeckWarningSetting>>;
}

/** 環境もデッキの設定もない状態。 */
export const initialWarningWorkspace: WarningWorkspace = { environments: [], decks: {} };

/** 警戒する誘発の設定を変える操作。環境を作ると、作ったデッキでその環境を選ぶ。 */
export type WarningAction =
  | { type: 'createEnvironment'; deckId: string; id: string; name: string }
  | { type: 'renameEnvironment'; id: string; name: string }
  | { type: 'deleteEnvironment'; id: string }
  | { type: 'selectEnvironment'; deckId: string; id: string | null }
  | { type: 'setEnvironmentCard'; id: string; konamiId: number; isWarned: boolean }
  | { type: 'setDeckCard'; deckId: string; konamiId: number; isWarned: boolean }
  | { type: 'resetDeckCard'; deckId: string; konamiId: number };

/** 操作の結果。受け付けなかったときは、利用者に見せる理由を返す。 */
export type WarningChange =
  | { ok: true; value: WarningWorkspace }
  | { ok: false; problem: string };

/** 警戒する誘発の一覧の 1 行。inherited は環境のまま、removed はこのデッキで外したもの。 */
export interface WarningRow {
  readonly key: string;
  readonly konamiId: number;
  readonly kind: 'inherited' | 'removed' | 'added' | 'removedOnly';
}

/** このデッキの設定。まだ何も選んでいなければ「環境なし」。 */
export function getDeckWarningSetting(workspace: WarningWorkspace, deckId: string) {
  return workspace.decks[deckId] ?? createDeckWarningSetting();
}

/** このデッキで選んでいる環境。「環境なし」や消えた環境では undefined。 */
export function getSelectedEnvironment(workspace: WarningWorkspace, deckId: string) {
  const { environmentId } = getDeckWarningSetting(workspace, deckId);
  return workspace.environments.find(row => row.id === environmentId);
}

/** このデッキで警戒する誘発の CID。環境の順、追加の順に並ぶ。 */
export function getDeckWarnings(workspace: WarningWorkspace, deckId: string): number[] {
  return getEffectiveWarnings(getDeckWarningSetting(workspace, deckId), workspace.environments);
}

/**
 * 環境の誘発（このデッキで外したものは removed）、このデッキだけの追加、選んでいる環境には無い
 * 解除の順に並べる。どの行も、このデッキでの変更を取り消せるように残す。
 */
export function listWarningRows(workspace: WarningWorkspace, deckId: string): WarningRow[] {
  const setting = getDeckWarningSetting(workspace, deckId);
  const environmentCards = getSelectedEnvironment(workspace, deckId)?.cardIds ?? [];
  const inherited = environmentCards.map((konamiId): WarningRow => ({
    key: `environment:${konamiId}`, konamiId,
    kind: setting.removals.includes(konamiId) ? 'removed' : 'inherited' }));
  const added = setting.additions.map((konamiId): WarningRow => ({ key: `addition:${konamiId}`,
    konamiId, kind: 'added' }));
  const removedOnly = setting.removals.filter(konamiId => !environmentCards.includes(konamiId))
    .map((konamiId): WarningRow => ({ key: `removal:${konamiId}`, konamiId, kind: 'removedOnly' }));
  return [...inherited, ...added, ...removedOnly];
}

function changeDeck(workspace: WarningWorkspace, deckId: string,
  change: (setting: DeckWarningSetting) => DecodeResult<DeckWarningSetting>): WarningChange {
  const current = getDeckWarningSetting(workspace, deckId);
  const changed = change(current);
  if (!changed.ok) return { ok: false, problem: changed.diagnostic.reason };
  if (changed.value === current) return { ok: true, value: workspace };
  const decks = { ...workspace.decks, [deckId]: changed.value };
  return { ok: true, value: { ...workspace, decks } };
}

function changeEnvironment(workspace: WarningWorkspace, id: string,
  change: (environment: WarningEnvironment) => DecodeResult<WarningEnvironment>): WarningChange {
  const current = workspace.environments.find(row => row.id === id);
  if (!current) return { ok: true, value: workspace };
  const changed = change(current);
  if (!changed.ok) return { ok: false, problem: changed.diagnostic.reason };
  if (changed.value === current) return { ok: true, value: workspace };
  const environments = workspace.environments.map(row => (row.id === id ? changed.value : row));
  return { ok: true, value: { ...workspace, environments } };
}

// 名前の空欄は、モデルの理由（記録の項目名）ではなく、入力欄の言葉で伝える。
function hasName(name: string) {
  return name.trim().length > 0;
}

function handleCreate(workspace: WarningWorkspace,
  { deckId, id, name }: Extract<WarningAction, { type: 'createEnvironment' }>): WarningChange {
  if (!hasName(name)) return { ok: false, problem: messages.blankName };
  const created = createWarningEnvironment(id, name.trim());
  if (!created.ok) return { ok: false, problem: created.diagnostic.reason };
  const added = { ...workspace, environments: [...workspace.environments, created.value] };
  return changeDeck(added, deckId, setting =>
    ({ ok: true, value: selectWarningEnvironment(setting, created.value) }));
}

function handleRename(workspace: WarningWorkspace,
  { id, name }: Extract<WarningAction, { type: 'renameEnvironment' }>): WarningChange {
  if (!hasName(name)) return { ok: false, problem: messages.blankName };
  return changeEnvironment(workspace, id, row => renameWarningEnvironment(row, name.trim()));
}

function handleSelect(workspace: WarningWorkspace,
  { deckId, id }: Extract<WarningAction, { type: 'selectEnvironment' }>): WarningChange {
  const environment = workspace.environments.find(row => row.id === id) ?? null;
  return changeDeck(workspace, deckId, setting =>
    ({ ok: true, value: selectWarningEnvironment(setting, environment) }));
}

/** 操作ごとの処理に振り分ける。内容が変わらない操作では、同じ設定を返す。 */
export function reduceWarnings(workspace: WarningWorkspace, action: WarningAction):
  WarningChange {
  switch (action.type) {
    case 'createEnvironment': return handleCreate(workspace, action);
    case 'renameEnvironment': return handleRename(workspace, action);
    case 'deleteEnvironment':
      return { ok: true, value: deleteWarningEnvironment(workspace.environments, workspace.decks,
        action.id) };
    case 'selectEnvironment': return handleSelect(workspace, action);
    case 'setEnvironmentCard': return changeEnvironment(workspace, action.id, row =>
      setEnvironmentWarning(row, action.konamiId, action.isWarned));
    case 'setDeckCard': {
      // 検索からの追加は、同時に別のタブで環境から外されても残るよう、環境に依存させない。
      const environments = action.isWarned ? [] : workspace.environments;
      return changeDeck(workspace, action.deckId, setting =>
        setDeckWarning(setting, environments, action.konamiId, action.isWarned));
    }
    case 'resetDeckCard': return changeDeck(workspace, action.deckId, setting =>
      ({ ok: true, value: resetDeckWarning(setting, action.konamiId) }));
  }
}
