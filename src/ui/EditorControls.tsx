import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  encodeLibrary, exportLibrary, importLibraryRecords, libraryMessages, parseLibraryExport,
  previewLibraryImport, readLibrary, removeLibraryItem, type LibraryRecords, type SaveStatus,
} from '../library';
import { BASELINE_BRANCH_ID } from '../moves';
import { canRetrySave } from '../library/saveStatus';
import { ConflictCopies } from './ConflictCopies';
import type { createLibraryClient } from '../library';
import type { CardDb } from './cards/useCardDb';
import { editorMessages as words } from './editorMessages';
import { selectEditorPage } from './editorPage';
import { DeleteItem } from './DeleteItem';
import type { useEditorPage } from './useEditorPage';

type Editor = ReturnType<typeof useEditorPage>;

function downloadRecords(records: LibraryRecords) {
  const result = exportLibrary(records,
    { exportedAt: new Date().toISOString(), appVersion: import.meta.env.VITE_APP_VERSION ?? '' });
  if (!result.ok) return result.diagnostic.reason;
  const link = document.createElement('a');
  try {
    link.download = 'combo-simulator.json';
    link.href = URL.createObjectURL(new Blob([result.value], { type: 'application/json' }));
    link.click();
  } catch {
    return words.exportFailed;
  } finally {
    if (link.href) URL.revokeObjectURL(link.href);
  }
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

/** 端末に残せない場合と競合時は、この画面の原文を書き出せるようにする。 */
export function SaveNotice({ editor, status, client }: {
  editor: Editor; status: SaveStatus; client: ReturnType<typeof createLibraryClient>;
}) {
  const [downloaded, setDownloaded] = useState<SaveStatus>();
  function download(records: LibraryRecords, isConflictCopy = false) {
    const failure = downloadRecords(records);
    if (failure || editor.problem === words.exportFailed) editor.report(failure ?? '');
    setDownloaded(failure || isConflictCopy ? undefined : status);
    return !failure;
  }
  const notice = useRef<HTMLParagraphElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const refusal = editor.snapshot.current.refusal;
  useLayoutEffect(() => {
    if (refusal?.code === 'deletion-pending' || refusal?.code === 'deletion-unavailable') {
      alert.current?.focus();
    }
  }, [refusal]);
  function retry() {
    if (!editor.isCurrent()) return;
    notice.current?.focus();
    void client.retry();
  }
  const canExport = status.kind === 'conflict' || status.kind === 'memoryOnly'
    || status.kind === 'unsaved' || !!editor.snapshot.current.refusal;
  const canRetry = canRetrySave(status);
  return (
    <div className="SaveNotice">
      <p role="status" ref={notice} tabIndex={-1}>
        {!editor.recovering && (editor.writing ? words.saving : describeStatus(status))}
      </p>
      {editor.problem && (
        <p ref={alert} tabIndex={-1} className="MoveForm-problem" role="alert">{editor.problem}</p>
      )}
      {canExport && <button type="button" disabled={editor.writing || editor.recovering}
        onClick={() => download(editor.snapshot.current.records)}>{words.export}</button>}
      {downloaded === status && <p role="status">{words.checkDownload}</p>}
      {status.kind !== 'memoryOnly' && (
        <ConflictCopies client={client} editor={editor} download={download} status={status} />
      )}
      {canRetry && <button type="button" disabled={editor.recovering || editor.writing}
        onClick={retry}>{words.retry}</button>}
      {editor.notice && !editor.recovering && (
        <p role="status" tabIndex={-1} ref={node => node?.focus()}>{editor.notice}</p>
      )}
    </div>
  );
}

// 控えに含まれるほかのデッキやルートは取り込まない。
function copyRoute(current: LibraryRecords, incoming: LibraryRecords, id: string) {
  const library = readLibrary(incoming);
  const route = library.routes.find(row => row.id === id);
  const deck = library.decks.find(row => row.draft.deckId === route?.book.deck.deckId);
  if (!route || !deck || route.book.damage) return;
  const environments = library.environments.filter(row => row.id === deck.warnings.environmentId);
  const subset = encodeLibrary({ routes: [route], decks: [deck], environments });
  if (!subset.ok) return subset;
  const rows = previewLibraryImport(current, subset.value);
  const choices = Object.fromEntries(rows.map(row => [row.key, 'copy' as const]));
  return importLibraryRecords(current, subset.value, choices);
}

interface ControlProps {
  editor: Editor;
  cardDb?: CardDb;
}

function Recovery({ editor, cardDb }: ControlProps) {
  const [confirm, ask] = useState<'deck' | 'route'>();
  const { page, report, submit } = editor;
  const route = page.selected!;
  async function recover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    const text = await file.text().catch(() => '');
    if (!editor.isCurrent()) return;
    if (editor.current.current !== page) return report(words.stale);
    const parsed = parseLibraryExport(text);
    if (!parsed.ok) return report(parsed.diagnostic.reason);
    const current = encodeLibrary(page.library);
    if (!current.ok) return report(current.diagnostic.reason);
    const merged = copyRoute(current.value, parsed.value.records, route.id);
    if (!merged) return report(words.missingCopy);
    if (!merged.ok) return report(merged.diagnostic.reason);
    const library = readLibrary(merged.value);
    const copy = library.routes.find(row => !page.library.routes.some(old => row.id === old.id));
    if (!copy || copy.book.damage) return report(words.missingCopy);
    const selection = { deckId: copy.book.deck.deckId, routeId: copy.id,
      branchId: BASELINE_BRANCH_ID };
    submit({ ok: true, value: selectEditorPage(library, selection, library.problems, cardDb) },
      words.openedCopy, merged.value);
  }
  function remove(kind: 'route' | 'deck') {
    ask(undefined);
    const id = kind === 'route' ? route.id : route.book.deck.deckId;
    const result = removeLibraryItem(page.library, { kind, id }, true);
    if (!result.ok) return report(result.diagnostic.reason);
    const encoded = encodeLibrary(result.value);
    if (!encoded.ok) return report(encoded.diagnostic.reason);
    const deckId = kind === 'route' ? page.selection.deckId : null;
    const selection = { deckId, routeId: null, branchId: null };
    const library = readLibrary(encoded.value);
    submit({ ok: true, value: selectEditorPage(library, selection, library.problems, cardDb) },
      words.deleted, encoded.value, { kind, id });
  }
  return (
    <>
      <p>{words.recovery}</p>
      <label>{libraryMessages.copy}<input type="file" accept=".json" onChange={recover} /></label>
      <DeleteItem label={words.removeRoute} remove={() => remove('route')}
        confirm={confirm === 'route'} ask={show => ask(show ? 'route' : undefined)} />
      <DeleteItem label={words.removeDeck} remove={() => remove('deck')}
        confirm={confirm === 'deck'} ask={show => ask(show ? 'deck' : undefined)} />
    </>
  );
}

/** 同じ画面で別の記録に移れるようにし、読み取り専用のルートには復元と削除を用意する。 */
export function EditorControls({ editor, cardDb }: ControlProps) {
  const { page, submit } = editor;
  const { library, selection, problems, selected } = page;
  const routes = library.routes.filter(row => row.book.deck.deckId === selection.deckId);
  const deckNames = distinguish(library.decks.map(deck => deck.name));
  const routeNames = distinguish(routes.map(route => route.title));
  const reasons = new Set(problems.filter(row => row.code !== 'route-edit-unavailable')
    .map(row => row.reason));
  function open(deckId: string | null, routeId: string | null) {
    const value = selectEditorPage(library, { deckId, routeId, branchId: BASELINE_BRANCH_ID },
      problems, cardDb);
    submit({ ok: true, value });
  }
  return (
    <>
      {[...reasons].map(reason => <p className="MoveForm-problem" key={reason}>{reason}</p>)}
      {(library.decks.length > 1 || !page.state) && library.decks.length > 0 && (
        <label>{words.deck}
          <select value={selection.deckId ?? ''} onChange={e => open(e.target.value, null)}>
            {!page.state && <option value="" disabled>{words.deck}</option>}
            {library.decks.map(({ draft }, index) =>
              <option key={draft.deckId} value={draft.deckId}>{deckNames[index]}</option>)}
          </select>
        </label>
      )}
      {routes.length > 0 && (
        <label>{words.route}
          <select value={selection.routeId ?? ''} disabled={!cardDb}
            onChange={e => open(selection.deckId, e.target.value)}>
            {!selected && <option value="" disabled>{words.route}</option>}
            {routes.map(({ id }, index) =>
              <option key={id} value={id}>{routeNames[index]}</option>)}
          </select>
        </label>
      )}
      {selected?.book.damage && <Recovery key={selected.id} editor={editor} cardDb={cardDb} />}
    </>
  );
}

function distinguish(names: readonly string[]) {
  return names.map((name, index) => names.indexOf(name) === names.lastIndexOf(name)
    ? name : words.numbered(name, index));
}
