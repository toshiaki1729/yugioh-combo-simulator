import { branchKey } from '../../core';
import { replayBookRevision, type BookBranchRef, type RouteSession } from '../../moves';
import type { BookWorkspace } from '../route/bookWorkspace';
import type { BranchComparison } from './comparisonSides';

/** 比較の両側と、前の版の着地点に名前を付ける盤面。どの枝を開いていても同じ名前になる。 */
export interface ComparisonSessions {
  readonly before: RouteSession;
  readonly after: RouteSession;
  readonly previous: RouteSession;
}

/**
 * 着地点の使用回数の効果名は、その着地点の版の手順に記録した効果から決まる。開いている枝の盤面で
 * 名前を付けると、ほかの枝の手順の効果が見つからず、別のカードや番号の無い名前になるため、比較の
 * 各側の版をそれぞれ再生する。開いている枝の今の版はその盤面を使い、再生できない版も同じ盤面で
 * 名前を付ける（カード名は着地点に記録した名前を使う）。比較を開いたときに 1 回だけ呼ぶ。
 */
export function replayComparisonSessions(workspace: Pick<BookWorkspace, 'editor' | 'sources'>,
  comparison: BranchComparison): ComparisonSessions {
  const { editor, sources } = workspace;
  const openKey = branchKey(editor.ref);
  function replay(ref: BookBranchRef | undefined) {
    if (!ref || branchKey(ref) === openKey) return editor.session;
    const replayed = replayBookRevision(editor.book, ref, editor.session.catalog,
      sources.cardDb.getCard);
    return replayed.ok ? replayed.value : editor.session;
  }
  const { before, after } = comparison;
  return {
    before: replay(before?.landing && before.ref),
    after: replay(after.landing && after.ref),
    previous: replay(after.previousLanding?.ref),
  };
}
