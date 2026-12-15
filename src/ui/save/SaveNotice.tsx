import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { createLibraryClient, LibraryRecords, SaveStatus } from '../../library';
import { canRetrySave } from '../../library/saveStatus';
import { ConflictCopies } from '../ConflictCopies';
import { editorMessages as words } from '../editorMessages';
import type { useEditorPage } from '../useEditorPage';
import { downloadRecords } from './downloadRecords';

interface Props {
  editor: ReturnType<typeof useEditorPage>;
  status: SaveStatus;
  client: ReturnType<typeof createLibraryClient>;
  children?: ReactNode;
}

function describeStatus(status: SaveStatus) {
  if (status.kind === 'unsaved') return `${words.unsaved}（${words.reasons[status.code]}）`;
  if (status.kind === 'conflict') {
    const issue = status.retry ?? status.held;
    const reason = issue ? words.reasons[issue] : '';
    return `${words.unsaved}（${words.conflict}${reason}）`;
  }
  return words[status.kind];
}

/** この画面の原文を、控えやほかのタブの保存結果とは別に書き出せるようにする。 */
export function SaveNotice({ editor, status, client, children }: Props) {
  const [downloaded, setDownloaded] = useState<SaveStatus>();
  const [exportError, setExportError] = useState<string>();
  function download(records: LibraryRecords, isConflictCopy = false) {
    const failure = downloadRecords(records);
    setExportError(failure);
    setDownloaded(failure || isConflictCopy ? undefined : status);
    return !failure;
  }
  const notice = useRef<HTMLParagraphElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const refusal = editor.snapshot.current.refusal;
  const { recovering } = editor;
  const disabled = editor.writing || recovering;
  useLayoutEffect(() => {
    if (refusal?.code === 'deletion-pending' || refusal?.code === 'deletion-unavailable') {
      alert.current?.focus();
    }
  }, [refusal]);
  useLayoutEffect(() => { if (editor.notice) result.current?.focus(); }, [editor.notice]);
  useLayoutEffect(() => { if (recovering) notice.current?.focus(); }, [recovering]);
  function retry() {
    if (!editor.isCurrent()) return;
    notice.current?.focus();
    void client.retry();
  }
  function exportCurrent() {
    if (editor.isCurrent()) download(editor.snapshot.current.records);
  }
  const statusText = editor.writing ? words.saving : describeStatus(status);
  const hasRecords = Object.keys(editor.snapshot.current.records).length > 0;
  const canExport = hasRecords || !!refusal || status.kind === 'memoryOnly'
    || status.kind === 'unsaved' || status.kind === 'conflict';
  const backup = canExport && <button type="button" disabled={disabled}
    onClick={exportCurrent}>{words.export}</button>;
  return (
    <div className="SaveNotice">
      <p role="status" ref={notice} tabIndex={-1}>{recovering ? words.loading : statusText}</p>
      {editor.problem && (
        <p ref={alert} tabIndex={-1} className="MoveForm-problem" role="alert">{editor.problem}</p>
      )}
      {status.kind === 'conflict' && <button type="button" disabled={disabled}
        onClick={exportCurrent}>{words.exportConflict}</button>}
      {status.kind !== 'localOnly' && backup}
      {exportError && <p role="alert" className="MoveForm-problem">{exportError}</p>}
      {downloaded === status && <p aria-live="polite">{words.checkDownload}</p>}
      {status.kind !== 'memoryOnly' && (
        <ConflictCopies client={client} editor={editor} download={download} status={status}
          disabled={disabled} />
      )}
      {status.kind === 'localOnly' && backup}
      {canRetrySave(status) && <button type="button" disabled={disabled}
        onClick={retry}>{words.retry}</button>}
      {editor.notice && !recovering && <p tabIndex={-1} ref={result}>{editor.notice}</p>}
      {children}
    </div>
  );
}
