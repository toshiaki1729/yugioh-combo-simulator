import { useMemo } from 'react';
import type { RouteAction } from '../route/routeWorkspace';
import type { DeckWarningsProps } from './DeckWarnings';
import {
  getDeckWarnings, reduceWarnings, type WarningAction, type WarningWorkspace,
} from './warningWorkspace';

/** ページの持ち主が持つ、警戒する誘発の設定と、その更新・環境の ID の作り方。 */
export interface WarningBinding {
  workspace: WarningWorkspace;
  onChange: (workspace: WarningWorkspace) =>
    void | Promise<{ problem?: string; hasReopened: boolean }>;
  createEnvironmentId: () => string;
}

const noWarnings: readonly number[] = [];

/** 設定を持たないとき（デッキの画面だけのテスト）は、何も警戒しない。 */
export function readDeckWarnings(binding: WarningBinding | undefined, deckId: string) {
  return binding ? getDeckWarnings(binding.workspace, deckId) : noWarnings;
}

function isSameList(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/**
 * デッキの登録に出す設定の欄。設定を変えて、このデッキで警戒する誘発が変わったときは、同じ操作で
 * 展開の入力にも伝え、開いている枝のまま「この時点で撃てる誘発」を判定し直す。
 */
export function useDeckWarnings(binding: WarningBinding | undefined, deckId: string,
  updateRoute: (action: RouteAction) => void):
  Omit<DeckWarningsProps, 'load' | 'authored'> | undefined {
  return useMemo(() => {
    if (!binding) return undefined;
    const { workspace, onChange, createEnvironmentId } = binding;
    async function apply(action: WarningAction) {
      const changed = reduceWarnings(workspace, action);
      if (!changed.ok) return changed.problem;
      if (changed.value === workspace) return '';
      const result = await onChange(changed.value);
      if (result?.problem) return result.problem;
      // 他のタブの変更も含めて開き直した場合、撃ち所はその設定で判定し直している。
      if (result?.hasReopened) return '';
      const warned = getDeckWarnings(changed.value, deckId);
      if (!isSameList(getDeckWarnings(workspace, deckId), warned)) {
        updateRoute({ type: 'setWarned', warned });
      }
      return '';
    }
    return { workspace, deckId, apply, createEnvironmentId };
  }, [binding, deckId, updateRoute]);
}
