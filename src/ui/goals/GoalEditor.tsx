import { useLayoutEffect, useRef } from 'react';
import { goalMessages, readGoalRevision } from '../../moves';
import type { BookWorkspace } from '../route/bookWorkspace';
import type { RouteAction } from '../route/routeWorkspace';
import { GoalTierEditor, tierFocusKeys } from './GoalTierEditor';
import { goalScreenMessages as words } from './goalScreenMessages';

/** 目標の編集欄が受け取るもの。目標はルートの全枝で共有する。 */
export interface GoalEditorProps {
  book: BookWorkspace;
  dispatch: (action: RouteAction) => void;
}

// 段階を足す・外す・並べ替えた後は、操作した段階の欄へフォーカスを移す。DOM との同期だけを行う。
function useGoalFocus(goals: unknown) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pending = useRef<string>();
  useLayoutEffect(() => {
    const key = pending.current;
    if (!key) return;
    pending.current = undefined;
    containerRef.current?.querySelector<HTMLElement>(`[data-goal-focus="${key}"]`)?.focus();
  }, [goals]);
  return { containerRef, focus: (key: string) => { pending.current = key; } };
}

function readDefaultName(index: number) {
  return goalMessages.defaults[index] ?? words.tierDefault(index + 1);
}

/**
 * 目標の段階（上ほど高い）を並べ、段階ごとに条件（すべて満たす）と候補（どれか 1 つ）を編集する。
 * 変えるたびに目標の新しい版を記録し、着地点の結果は新しい目標で判定し直す。
 */
export function GoalEditor({ book, dispatch }: GoalEditorProps) {
  const { goals } = book.editor.book;
  const tiers = readGoalRevision(goals)?.tiers ?? [];
  const { containerRef, focus } = useGoalFocus(goals);
  function handleAddTier() {
    focus(tierFocusKeys.name(tiers.length));
    dispatch({ type: 'editGoals', edit: { list: 'tiers', kind: 'add', index: tiers.length,
      value: { name: readDefaultName(tiers.length), conditions: [] } } });
  }
  return (
    <div className="GoalEditor" ref={containerRef}>
      <h3 className="RouteSection-subheading">{words.goalsHeading}</h3>
      {tiers.length === 0 ? <p className="MoveList-empty">{words.noGoals}</p> : (
        <ol className="GoalEditor-tiers">
          {tiers.map((tier, index) => (
            <GoalTierEditor key={index} tier={tier} index={index} count={tiers.length}
              sources={book.sources} dispatch={dispatch} focus={focus} />
          ))}
        </ol>
      )}
      <div className="MoveForm-buttons">
        <button type="button" data-goal-focus={tierFocusKeys.add} onClick={handleAddTier}>
          {words.addTier}
        </button>
      </div>
      <p className="MoveForm-problem" aria-live="polite">{book.goalProblem}</p>
    </div>
  );
}
