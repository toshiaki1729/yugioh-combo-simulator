import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import type { StoreSnapshot } from '../../library';
import { editorMessages as words } from '../editorMessages';
import type { EditorQueue } from '../useEditorPage';
import { downloadRecords } from './downloadRecords';

/** 想定外の例外で画面を閉じたときの文言。閲覧画面の Error Boundary も使う。 */
export const boundaryMessages = {
  failed: 'エラーが起きました。',
};

interface RecoveryProps {
  snapshot: { current: StoreSnapshot };
  queue: EditorQueue;
  hasCrashed?: boolean;
}

/** 編集画面とカード情報のどちらがなくても、受け付けた変更を書き出せるようにする。 */
export function EmergencyExport({ snapshot, queue, hasCrashed }: RecoveryProps) {
  const [problem, report] = useState('');
  const [hasDownloaded, setDownloaded] = useState(false);
  const [isWaiting, setWaiting] = useState(hasCrashed);
  const error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!hasCrashed) return;
    error.current?.focus();
    void queue.current.then(() => setWaiting(false));
  }, [hasCrashed, queue]);
  function download() {
    const failure = downloadRecords(snapshot.current.records);
    report(failure ?? '');
    setDownloaded(!failure);
  }
  return (
    <div className="SaveNotice">
      {hasCrashed && <p ref={error} tabIndex={-1} role="alert">{boundaryMessages.failed}</p>}
      <button type="button" disabled={isWaiting} onClick={download}>{words.export}</button>
      {problem && <p role="alert">{problem}</p>}
      {hasDownloaded && <p aria-live="polite">{words.checkDownload}</p>}
      {hasCrashed && (
        <button type="button" disabled={isWaiting} onClick={() => window.location.reload()}>
          {words.reload}
        </button>
      )}
    </div>
  );
}

/** 失敗した画面だけを閉じ、保存中の入力と利用者ごとの原文は親に残す。 */
export class EditorBoundary extends Component<RecoveryProps & { children: ReactNode }> {
  state = { hasCrashed: false };

  static getDerivedStateFromError() {
    return { hasCrashed: true };
  }

  render() {
    if (this.state.hasCrashed) return <EmergencyExport {...this.props} hasCrashed />;
    return this.props.children;
  }
}
