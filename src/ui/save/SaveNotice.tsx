import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { matchesRecord } from '../../core';
import type { createLibraryClient, LibraryRecords, SaveStatus, StoreSnapshot } from '../../library';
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
  if (status.kind === 'unsaved' && status.code === 'refresh') return words.reasons.refresh;
  if (status.kind === 'unsaved') return `${words.unsaved}（${words.reasons[status.code]}）`;
  if (status.kind === 'conflict') {
    const issue = status.retry ?? status.held;
    const reason = issue ? words.reasons[issue] : '';
    return `${words.unsaved}（${words.conflict}${reason}）`;
  }
  return words[status.kind];
}

// 直前と同じ理由で失敗したときも、今回の再送の結果が分かるようにする。
function RetrySave({ editor, client, status, notice }: Omit<Props, 'children'> & {
  notice: RefObject<HTMLParagraphElement>;
}) {
  const [outcome, setOutcome] = useState<{ sent: boolean; view: StoreSnapshot }>();
  const observed = useRef<SaveStatus>();
  const alert = useRef<HTMLParagraphElement>(null);
  const reason = status.kind === 'conflict' ? status.retry : undefined;
  const code = status.kind === 'unsaved' ? status.code : reason;
  const canRetry = canRetrySave(status);
  const view = editor.snapshot.current;
  useLayoutEffect(() => {
    if (!outcome) return;
    if (!canRetry || outcome.view !== view
      || (observed.current && !matchesRecord(observed.current, status))) {
      setOutcome(undefined);
      return;
    }
    if (!observed.current && document.activeElement === notice.current) alert.current?.focus();
    observed.current = status;
  }, [canRetry, notice, outcome, status, view]);
  async function retry() {
    if (!editor.isCurrent()) return;
    setOutcome(undefined);
    notice.current?.focus();
    const sent = await client.retry();
    if (!editor.isCurrent()) return;
    observed.current = undefined;
    setOutcome({ sent, view });
  }
  if (!canRetry) return null;
  return (
    <>
      {outcome && (
        <p ref={alert} tabIndex={-1} className="MoveForm-problem" role="alert">
          {outcome.sent ? words.retryFailed : words.retryBlocked}
          {outcome.sent && code && words.reasons[code]}
        </p>
      )}
      <button type="button" disabled={editor.writing || editor.isLocked} onClick={retry}>
        {words.retry}
      </button>
    </>
  );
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
  const { isLocked, isRedirecting } = editor;
  const disabled = editor.writing || isLocked;
  useLayoutEffect(() => {
    if (refusal?.code === 'deletion-pending' || refusal?.code === 'deletion-unavailable') {
      alert.current?.focus();
    }
  }, [refusal]);
  useLayoutEffect(() => { if (editor.notice) result.current?.focus(); }, [editor.notice]);
  const { focusBeforeResume } = editor.copies;
  useLayoutEffect(() => {
    if (isLocked) {
      notice.current?.focus();
      return;
    }
    const prior = focusBeforeResume.current;
    focusBeforeResume.current = null;
    if (prior?.isConnected && document.activeElement === notice.current) prior.focus();
  }, [isLocked, focusBeforeResume]);
  function exportCurrent() {
    if (editor.isCurrent()) download(editor.snapshot.current.records);
  }
  const statusText = editor.writing ? words.saving : describeStatus(status);
  const waiting = isRedirecting ? words.redirecting : words.loading;
  const hasRecords = Object.keys(editor.snapshot.current.records).length > 0;
  const canExport = hasRecords || !!refusal || status.kind === 'memoryOnly'
    || status.kind === 'unsaved' || status.kind === 'conflict';
  const backup = canExport && <button type="button" disabled={disabled}
    onClick={exportCurrent}>{words.export}</button>;
  return (
    <div className="SaveNotice">
      <p role="status" ref={notice} tabIndex={-1}>
        {isLocked ? waiting : statusText}
      </p>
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
      <RetrySave editor={editor} client={client} status={status} notice={notice} />
      {editor.notice && !isLocked && <p tabIndex={-1} ref={result}>{editor.notice}</p>}
      {children}
    </div>
  );
}
