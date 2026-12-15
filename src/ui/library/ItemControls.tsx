import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  encodeLibrary, readLibrary, removeLibraryItem, renameLibraryItem, type LibraryItem,
} from '../../library';
import type { CardDb } from '../cards/useCardDb';
import { DeleteItem } from '../DeleteItem';
import { editorMessages } from '../editorMessages';
import { selectEditorPage } from '../editorPage';
import { branchScreenMessages as buttons } from '../route/branchScreenMessages';
import type { useEditorPage } from '../useEditorPage';
import { libraryScreenMessages as words } from './libraryScreenMessages';

interface Props {
  editor: ReturnType<typeof useEditorPage>;
  cardDb?: CardDb;
  item: LibraryItem;
  name: string;
  canDelete: boolean;
  lockId?: string;
}

function RenameItem({ kind, name, onApply, close }: {
  kind: LibraryItem['kind'];
  name: string;
  onApply: (name: string) => void;
  close: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(name);
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  function rename(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    close();
    if (text.trim() !== name) onApply(text.trim());
  }
  return (
    <form onSubmit={rename} className="ItemControls-line">
      <label>{words[kind].field}
        <input type="text" ref={field} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <button type="submit" disabled={!text.trim()}>{buttons.applyName}</button>
      <button type="button" onClick={close}>{buttons.cancel}</button>
    </form>
  );
}

/** 変更先を選び直したら、確認と入力中の名前も閉じる。 */
export function ItemControls({ item, name, editor, cardDb, canDelete, lockId }: Props) {
  const { page, submit, report } = editor;
  const { kind } = item;
  const [action, choose] = useState<'remove' | 'rename'>();
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    choose(undefined);
    trigger.current?.focus();
  }
  function rename(next: string) {
    const renamed = renameLibraryItem(page.library, item, next);
    if (!renamed.ok) return report(renamed.diagnostic.reason);
    const library = renamed.value;
    const value = kind === 'deck' ? { ...page, library }
      : selectEditorPage(library, page.selection, page.problems, cardDb);
    submit({ ok: true, value }, words[kind].renamed);
  }
  function remove() {
    choose(undefined);
    const result = removeLibraryItem(page.library, item, true);
    if (!result.ok) return report(result.diagnostic.reason);
    const encoded = encodeLibrary(result.value);
    if (!encoded.ok) return report(encoded.diagnostic.reason);
    const deckId = kind === 'route' ? page.selection.deckId : null;
    const selection = { deckId, routeId: null, branchId: null };
    const library = readLibrary(encoded.value);
    submit({ ok: true, value: selectEditorPage(library, selection, library.problems, cardDb) },
      editorMessages.deleted, encoded.value, item);
  }
  return (
    <>
      <button type="button" ref={trigger} disabled={!!lockId} aria-describedby={lockId}
        onClick={() => choose('rename')}>{words[kind].rename}</button>
      {action === 'rename' && !lockId && (
        <RenameItem kind={kind} name={name} onApply={rename} close={close} />
      )}
      {canDelete && (
        <DeleteItem
          label={kind === 'route' ? editorMessages.removeRoute : editorMessages.removeDeck}
          remove={remove} confirm={action === 'remove'}
          ask={show => choose(show ? 'remove' : undefined)} />
      )}
    </>
  );
}
