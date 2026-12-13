import { useEffect, useRef, useState } from 'react';
import type { ConflictCopy, createLibraryClient, LibraryRecords, SaveStatus } from '../library';
import { DeleteItem } from './DeleteItem';
import { editorMessages as words } from './editorMessages';
import type { useEditorPage } from './useEditorPage';

interface Props {
  client: ReturnType<typeof createLibraryClient>;
  editor: ReturnType<typeof useEditorPage>;
  download: (records: LibraryRecords) => boolean;
  conflict?: Extract<SaveStatus, { kind: 'conflict' }>;
}

/** タブを閉じても、同じ利用者の画面で競合時の原文を個別に書き出せる。 */
export function ConflictCopies({ client, editor, download, conflict }: Props) {
  const [copies, setCopies] = useState<ConflictCopy[]>([]);
  const [exported, setExported] = useState<string>();
  const [confirm, ask] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [message, notify] = useState('');
  const notice = useRef<HTMLParagraphElement>(null);
  const { report } = editor;
  useEffect(() => {
    let active = true;
    client.listConflicts().then(rows => {
      if (active) setCopies(rows);
    }, () => {
      if (active) report(words.copyReadFailed);
    });
    return () => { active = false; };
  }, [client, conflict, report]);

  function save(copy: ConflictCopy) {
    notify('');
    ask(false);
    if (download(copy.records)) setExported(copy.id);
  }

  async function remove(id: string) {
    setRemoving(true);
    try {
      const saved = await client.removeConflict(id);
      editor.refresh(saved);
      setCopies(rows => rows.filter(row => row.id !== id));
      setExported(undefined);
      notify(words.copyRemoved);
      notice.current?.focus();
    } catch {
      report(words.copyRemoveFailed);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <>
      <p ref={notice} tabIndex={-1} role="status">{message}</p>
      {copies.length > 0 && <p>{words.conflictCopies}</p>}
      {copies.map((copy, index) => (
        <div key={copy.id}>
          <button type="button" disabled={removing} onClick={() => save(copy)}>
            {words.exportCopy(index + 1)}
          </button>
          {exported === copy.id && (
            <>
              <p>{words.confirmCopy}</p>
              <DeleteItem label={words.removeCopy(index + 1)} remove={() => remove(copy.id)}
                confirm={confirm} ask={ask} disabled={removing || editor.writing} />
            </>
          )}
        </div>
      ))}
    </>
  );
}
