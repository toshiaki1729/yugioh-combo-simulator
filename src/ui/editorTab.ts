import type { StoreSnapshot } from '../library';

/**
 * ページを閉じるまで保つ、編集画面の外に置く状態。閲覧画面へ切り替えて編集画面を外しても、
 * 端末に書き込み中の入力・保存できなくなったときの控え・タブの識別子を失わない。
 */
export interface EditorTabState {
  memoryOnly: Map<string | null, StoreSnapshot>;
  pending: Map<string | null, Promise<void>>;
  clientId: { current?: string };
}

/** 画面を切り替えても同じ値を使うよう、アプリ全体で一度だけ作る。 */
export function createEditorTabState(): EditorTabState {
  return { memoryOnly: new Map(), pending: new Map(), clientId: {} };
}
