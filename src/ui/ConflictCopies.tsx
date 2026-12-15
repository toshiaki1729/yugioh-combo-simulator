import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  ConflictCopy, CopyList, createLibraryClient, LibraryRecords, SaveStatus, StoreSnapshot,
} from '../library';
import { DeleteItem } from './DeleteItem';
import { editorMessages as words } from './editorMessages';
import { RecoveryItem } from './save/RecoveryItem';
import { branchScreenMessages as buttons } from './route/branchScreenMessages';
import type { useEditorPage } from './useEditorPage';

interface Props {
  client: ReturnType<typeof createLibraryClient>;
  editor: ReturnType<typeof useEditorPage>;
  download: (records: LibraryRecords, isConflictCopy?: boolean) => boolean;
  status: SaveStatus;
  disabled: boolean;
}

function useCopies({ client, editor, status }: Props) {
  const [list, setList] = useState<CopyList & { snapshot: StoreSnapshot }>();
  const [resume, refresh] = useState(0);
  const snapshot = editor.snapshot.current;
  const { report } = editor;
  useEffect(() => {
    function revisit() {
      if (!document.hidden) refresh(previous => previous + 1);
    }
    window.addEventListener('focus', revisit);
    document.addEventListener('visibilitychange', revisit);
    return () => {
      window.removeEventListener('focus', revisit);
      document.removeEventListener('visibilitychange', revisit);
    };
  }, []);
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
  }, [client, status, snapshot, report, resume]);
  function recovered(saved: StoreSnapshot, copies: ConflictCopy[]) {
    setList({ snapshot: saved, copies, pending: [], unresolvedIds: saved.unresolvedIds ?? [] });
  }
  if (list?.snapshot !== snapshot) return { copies: [], held: [], unresolved: [], recovered };
  const { copies, pending, unresolvedIds } = list;
  const ids = new Set(copies.map(row => row.id));
  const held = pending.filter(row => !ids.has(row.id));
  const unresolved = unresolvedIds.filter(id => !ids.has(id));
  return { copies, held, unresolved, recovered };
}

function WinnerButton({ editor, load, disabled }: Pick<Props, 'editor' | 'disabled'>
  & { load: () => void }) {
  const [confirm, ask] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const snapshot = editor.snapshot.current;
  const description = useId();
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
        <div role="group" aria-label={words.loadWinner} aria-describedby={description}>
          <div id={description}>
            <p>{words.confirmRecovery}</p>
            {!snapshot.consent && <p>{words.readOnlyRecovery}</p>}
          </div>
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
  const { client, editor, download, status, disabled } = props;
  const { copies, held, unresolved, recovered } = useCopies(props);
  const [exported, setExported] = useState<string>();
  const [confirm, ask] = useState(false);
  const [message, notify] = useState('');
  const [archived, setArchived] = useState<number>();
  const count = useId();
  const [loadError, setLoadError] = useState('');
  const notice = useRef<HTMLParagraphElement>(null);
  const snapshot = editor.snapshot.current;
  const isSignedIn = snapshot.owner !== null;
  const canLoad = status.kind === 'conflict' || isSignedIn && (
    status.kind === 'unsaved' && (status.code !== 'consent' || held.length > 0)
    || !!snapshot.refusal);
  const canCheck = isSignedIn && (!!unresolved.length
    || [...held, ...copies].some(copy => copy.outcome === 'uncertain'));
  const blocked = snapshot.refusal?.code === 'deletion-pending' ? snapshot.refusal.path : [];
  useLayoutEffect(() => {
    if (message || loadError) notice.current?.focus();
  }, [message, loadError]);

  async function refresh(operation: 'winner' | 'receipts' | 'remove', id?: string) {
    if (disabled || !editor.isCurrent()) return;
    ask(false);
    notify('');
    setArchived(undefined);
    setLoadError('');
    notice.current?.focus();
    const isCheck = operation === 'receipts';
    const failure = isCheck ? words.receiptsFailed : words.winnerFailed;
    try {
      const saved = await editor.refresh(async () => {
        if (id !== undefined) return client.removeConflict(id);
        const result = await (isCheck ? client.refreshReceipts() : client.loadWinner());
        if (result.kind === 'loaded') {
          if (!isCheck) {
            recovered(result.snapshot, result.copies);
            if (isSignedIn) setArchived(new Set(result.archivedChangeIds).size);
          }
          return result.snapshot;
        }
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
    setLoadError('');
    ask(false);
    setExported(download(copy.records, true) ? copy.id : undefined);
  }

  return (
    <>
      <p ref={notice} tabIndex={-1} role={loadError ? 'alert' : undefined}
        aria-describedby={archived !== undefined ? count : undefined}
        className={loadError ? 'MoveForm-problem' : undefined}>
        {loadError || message}
      </p>
      {archived !== undefined && <p id={count}>{words.archived(archived)}</p>}
      {copies.length > 0 && <p aria-live="polite">{words.conflictCopies}</p>}
      {copies.map((copy, index) => (
        <RecoveryItem key={copy.id} copy={copy} records={snapshot.records}
          isDeletionBlocker={blocked.includes(copy.id)} disabled={disabled}
          label={words.exportCopy(index + 1)} onExport={() => save(copy)}>
          {exported === copy.id && (
            <>
              <p>{words.confirmCopy}</p>
              <DeleteItem label={words.removeCopy(index + 1)}
                remove={() => refresh('remove', copy.id)}
                confirm={confirm} ask={ask} disabled={disabled} />
            </>
          )}
        </RecoveryItem>
      ))}
      {held.map((copy, index) => (
        <RecoveryItem key={copy.id} copy={copy} records={snapshot.records}
          isDeletionBlocker={blocked.includes(copy.id)} disabled={disabled}
          label={words.exportHeld(index + 1)} onExport={() => download(copy.records)} />
      ))}
      {canLoad && (
        <WinnerButton editor={editor} disabled={disabled} load={() => refresh('winner')} />
      )}
      {unresolved.map(id => <p key={id}>{words.outcome.uncertain}{words.changeId(id)}</p>)}
      {canCheck && (
        <button type="button" disabled={disabled} onClick={() => refresh('receipts')}>
          {words.refreshReceipts}
        </button>
      )}
    </>
  );
}
