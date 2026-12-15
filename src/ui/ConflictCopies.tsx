import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ConflictCopy, CopyList, createLibraryClient, LibraryRecords, SaveStatus, StoreSnapshot,
} from '../library';
import { DeleteItem } from './DeleteItem';
import { editorMessages as words } from './editorMessages';
import { branchScreenMessages as buttons } from './route/branchScreenMessages';
import type { useEditorPage } from './useEditorPage';

interface Props {
  client: ReturnType<typeof createLibraryClient>;
  editor: ReturnType<typeof useEditorPage>;
  download: (records: LibraryRecords, isConflictCopy?: boolean) => boolean;
  status: SaveStatus;
}

function useCopies({ client, editor, status }: Props) {
  const [list, setList] = useState<CopyList & { snapshot: StoreSnapshot }>();
  const snapshot = editor.snapshot.current;
  const { report } = editor;
  useEffect(() => {
    let active = true;
    const includePending = snapshot.owner !== null && (status.kind === 'conflict'
      || status.kind === 'unsaved' || !!snapshot.refusal);
    client.readCopies(includePending).then(rows => {
      if (active) setList({ snapshot, ...rows });
    }, () => {
      if (active) report(words.copyReadFailed);
    });
    return () => { active = false; };
  }, [client, status, snapshot, report]);
  if (list?.snapshot !== snapshot) return { copies: [], held: [], unresolved: [] };
  const { copies, pending, unresolvedIds } = list;
  const ids = new Set(copies.map(row => row.id));
  const held = pending.filter(row => !ids.has(row.id));
  const unresolved = unresolvedIds.filter(id => !ids.has(id));
  return { copies, held, unresolved };
}

function WinnerButton({ editor, load }: Pick<Props, 'editor'> & { load: () => void }) {
  const [confirm, ask] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const snapshot = editor.snapshot.current;
  const disabled = editor.recovering || editor.writing;
  useLayoutEffect(() => { if (confirm) cancel.current?.focus(); }, [confirm]);
  function dismiss() {
    ask(false);
    trigger.current?.focus();
  }
  function start() {
    ask(false);
    load();
  }
  return (
    <>
      <button type="button" ref={trigger} disabled={disabled}
        onClick={snapshot.owner === null ? start : () => ask(true)}>{words.loadWinner}</button>
      {confirm && (
        <div role="group" aria-label={words.loadWinner}>
          <p>{words.confirmRecovery}</p>
          {!snapshot.consent && <p>{words.readOnlyRecovery}</p>}
          <button type="button" ref={cancel} disabled={disabled} onClick={dismiss}>
            {buttons.cancel}
          </button>
          <button type="button" disabled={disabled} onClick={start}>{words.confirmWinner}</button>
        </div>
      )}
    </>
  );
}

/** タブを閉じても、同じ利用者の画面で競合時の原文を個別に書き出せる。 */
export function ConflictCopies(props: Props) {
  const { client, editor, download, status } = props;
  const { copies, held, unresolved } = useCopies(props);
  const [exported, setExported] = useState<string>();
  const [confirm, ask] = useState(false);
  const [message, notify] = useState('');
  const [loadError, setLoadError] = useState('');
  const notice = useRef<HTMLParagraphElement>(null);
  const snapshot = editor.snapshot.current;
  const disabled = editor.recovering || editor.writing;
  const isSignedIn = snapshot.owner !== null;
  const canLoad = status.kind === 'conflict' || isSignedIn && (
    status.kind === 'unsaved' && (status.code !== 'consent' || held.length > 0)
    || !!snapshot.refusal);
  const canCheck = isSignedIn && (!!unresolved.length
    || [...held, ...copies].some(copy => copy.outcome === 'uncertain'));
  const blocked = snapshot.refusal?.code === 'deletion-pending' && snapshot.refusal.path;
  const hasConflict = copies.some(copy => !isSignedIn
    || (copy.outcome === 'rejected' && !copy.rejectionReason));
  useLayoutEffect(() => {
    if (message || loadError) notice.current?.focus();
  }, [message, loadError]);

  async function refresh(operation: 'winner' | 'receipts' | 'remove', id?: string) {
    if (disabled || !editor.isCurrent()) return;
    ask(false);
    notify('');
    setLoadError('');
    notice.current?.focus();
    const isCheck = operation === 'receipts';
    const failure = isCheck ? words.receiptsFailed : words.winnerFailed;
    try {
      const saved = await editor.refresh(async () => {
        if (id !== undefined) return client.removeConflict(id);
        const result = await (isCheck ? client.refreshReceipts() : client.loadWinner());
        if (result.kind === 'loaded') return result.snapshot;
        setLoadError(failure + words.reasons[result.code]);
      });
      if (!saved || saved.refusal) return;
      setExported(undefined);
      if (operation === 'remove') notify(words.copyRemoved);
      else notify(isCheck ? words.receiptsChecked : words.winnerLoaded);
    } catch {
      setLoadError(operation === 'remove' ? words.copyRemoveFailed : failure);
    }
  }

  function save(copy: ConflictCopy) {
    notify('');
    setLoadError('');
    ask(false);
    if (download(copy.records, true)) setExported(copy.id);
  }

  return (
    <>
      <p ref={notice} tabIndex={-1} role={loadError ? 'alert' : 'status'}
        className={loadError ? 'MoveForm-problem' : undefined}>
        {editor.recovering ? words.loading : loadError || message}
      </p>
      {hasConflict && <p>{words.conflictCopies}</p>}
      {copies.map((copy, index) => (
        <div key={copy.id}>
          <button type="button" disabled={disabled} onClick={() => save(copy)}>
            {words.exportCopy(index + 1)}
          </button>
          {isSignedIn && words.outcome[copy.outcome]}
          {blocked && blocked.includes(copy.id) && <span>{words.changeId(copy.id)}</span>}
          {exported === copy.id && (
            <>
              <p>{words.confirmCopy}</p>
              <DeleteItem label={words.removeCopy(index + 1)}
                remove={() => refresh('remove', copy.id)}
                confirm={confirm} ask={ask} disabled={disabled} />
            </>
          )}
        </div>
      ))}
      {held.map((copy, index) => (
        <div key={copy.id}>
          <button type="button" disabled={disabled} onClick={() => download(copy.records)}>
            {words.exportHeld(index + 1)}
          </button>
          {words.outcome[copy.outcome]}
          {blocked && blocked.includes(copy.id) && <span>{words.changeId(copy.id)}</span>}
        </div>
      ))}
      {canLoad && <WinnerButton editor={editor} load={() => refresh('winner')} />}
      {unresolved.map(id => <p key={id}>{words.outcome.uncertain}{words.changeId(id)}</p>)}
      {canCheck && (
        <button type="button" disabled={disabled} onClick={() => refresh('receipts')}>
          {words.refreshReceipts}
        </button>
      )}
    </>
  );
}
