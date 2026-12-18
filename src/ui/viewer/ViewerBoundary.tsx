import { Component, useLayoutEffect, useRef, type ReactNode } from 'react';
import { editorMessages } from '../editorMessages';
import { boundaryMessages } from '../save/EditorBoundary';

// 閲覧画面には送信待ちの変更が無いため、書き出しは置かず、理由と再読み込みだけを出す。
function ViewerCrash() {
  const alert = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { alert.current?.focus(); }, []);
  return (
    <div className="Viewer">
      <p role="alert" ref={alert} tabIndex={-1}>{boundaryMessages.failed}</p>
      <button type="button" className="Viewer-action" onClick={() => window.location.reload()}>
        {editorMessages.reload}
      </button>
    </div>
  );
}

/** 保存した記録の表示で想定外の例外が起きても、閲覧画面だけを閉じ、ヘッダーの切り替えは残す。 */
export class ViewerBoundary extends Component<{ children: ReactNode }> {
  state = { hasCrashed: false };

  static getDerivedStateFromError() {
    return { hasCrashed: true };
  }

  render() {
    return this.state.hasCrashed ? <ViewerCrash /> : this.props.children;
  }
}
