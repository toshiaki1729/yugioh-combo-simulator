import { useMemo, useRef, useState, type RefObject } from 'react';
import { BASELINE_BRANCH_ID } from '../../moves';
import type { BranchId } from '../../core';
import { BranchNameForm, BranchRemoveConfirm } from './BranchRowForms';
import { countForkedBranches, type BookWorkspace } from './bookWorkspace';
import { branchScreenMessages as words } from './branchScreenMessages';
import { listBranchTree, type BranchTreeNode } from './branchRows';
import { editScreenMessages as editWords } from './editScreenMessages';
import { goalScreenMessages as goalWords } from '../goals/goalScreenMessages';
import type { RouteAction } from './routeWorkspace';

/** 枝の一覧が受け取るもの。headingRef は枝を削除した後にフォーカスを移す見出し。 */
export interface BranchTreeProps {
  book: BookWorkspace;
  dispatch: (action: RouteAction) => void;
  headingRef: RefObject<HTMLHeadingElement>;
}

interface RowProps {
  node: BranchTreeNode;
  openId: BranchId;
  book: BookWorkspace;
  dispatch: (action: RouteAction) => void;
}

// 名前の変更と削除の確認は、その行の中で開く。閉じたら押したボタンへフォーカスを戻す。
function BranchRow({ node, openId, book, dispatch }: RowProps) {
  const [mode, setMode] = useState<'idle' | 'rename' | 'remove'>('idle');
  const renameRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const isOpen = node.id === openId;
  function close(target: RefObject<HTMLButtonElement>) {
    setMode('idle');
    target.current?.focus();
  }
  function handleRename(name: string) {
    close(renameRef);
    dispatch({ type: 'renameBranch', id: node.id, name });
  }
  function handleRemove() {
    setMode('idle');
    dispatch({ type: 'deleteBranch', id: node.id });
  }
  return (
    <div className="BranchTree-row" aria-current={isOpen || undefined}>
      <span className="BranchTree-name">{node.name}</span>
      <span className="BranchTree-status">{words.statuses[node.status]}</span>
      {node.goal && <span className="BranchTree-goal">{node.goal}</span>}
      {node.isMarked && <span className="BranchTree-mark">{goalWords.marked}</span>}
      {node.needsReview && <span className="BranchTree-review">{editWords.review}</span>}
      {node.assumptions.map(assumption => (
        <span className="BranchTree-assumption" key={assumption}>{assumption}</span>
      ))}
      {isOpen ? <span className="BranchTree-status">{words.isOpen}</span> : (
        <button type="button" aria-label={words.openLabel(node.name)}
          onClick={() => dispatch({ type: 'openBranch', id: node.id })}>{words.open}</button>
      )}
      <button type="button" ref={renameRef} aria-label={words.renameLabel(node.name)}
        onClick={() => setMode('rename')}>{words.rename}</button>
      {node.id !== BASELINE_BRANCH_ID && (
        <button type="button" ref={removeRef} aria-label={words.removeLabel(node.name)}
          onClick={() => setMode('remove')}>{words.remove}</button>
      )}
      {mode === 'rename' && (
        <BranchNameForm name={node.ownName} onApply={handleRename}
          onCancel={() => close(renameRef)} />
      )}
      {mode === 'remove' && (
        <BranchRemoveConfirm forks={countForkedBranches(book.editor.book, node.id) ?? 0}
          onConfirm={handleRemove} onCancel={() => close(removeRef)} />
      )}
    </div>
  );
}

function BranchList({ nodes, ...rest }: Omit<RowProps, 'node'> & {
  nodes: readonly BranchTreeNode[];
}) {
  return (
    <ul className="BranchTree-list">
      {nodes.map(node => (
        <li className="BranchTree-item" key={node.id}>
          <BranchRow node={node} {...rest} />
          {node.children.length > 0 && <BranchList nodes={node.children} {...rest} />}
        </li>
      ))}
    </ul>
  );
}

/** 無誘発ルートを先頭に、分岐した枝を分岐元の下に字下げして並べる。 */
export function BranchTree({ book, dispatch, headingRef }: BranchTreeProps) {
  const openId = book.view?.id ?? book.editor.ref.id;
  const tree = useMemo(() => listBranchTree(book.editor.book), [book.editor.book]);
  return (
    <div className="BranchTree">
      <h3 className="RouteSection-subheading" ref={headingRef} tabIndex={-1}>
        {words.treeHeading}
      </h3>
      <BranchList nodes={tree} openId={openId} book={book}
        dispatch={dispatch} />
    </div>
  );
}
