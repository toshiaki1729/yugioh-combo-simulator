import {
  useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject,
} from 'react';
import { createDeckDraft } from '../deck';
import {
  createLibraryDeck, encodeLibrary, importLibraryRecords, libraryMessages, listLibraryDecks,
  listLibraryRoutes, parseLibraryExport, previewLibraryImport, readLibrary, recordKey,
  type LibraryRecords,
} from '../library';
import { BASELINE_BRANCH_ID } from '../moves';
import type { CardDb } from './cards/useCardDb';
import { editorMessages as words } from './editorMessages';
import { selectEditorPage } from './editorPage';
import { ItemControls } from './library/ItemControls';
import { distinguishNames, libraryScreenMessages as labels } from './library/libraryScreenMessages';
import { branchScreenMessages as buttons } from './route/branchScreenMessages';
import type { useEditorPage } from './useEditorPage';
import './library/EditorControls.css';

type Editor = ReturnType<typeof useEditorPage>;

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
  const [problem, report] = useState('');
  const { page, submit } = editor;
  const route = page.selected!;
  async function recover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    report('');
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
  return (
    <>
      <p>{words.recovery}</p>
      <label className="EditorControls-recovery">
        {libraryMessages.copy}
        <input type="file" accept=".json" onChange={recover} />
      </label>
      {problem && <p role="alert" className="MoveForm-problem">{problem}</p>}
    </>
  );
}

interface LibraryProps extends ControlProps {
  createDeckId: () => string;
  openingHeading: RefObject<HTMLHeadingElement>;
  children?: ReactNode;
}

function DeckControls({ editor, cardDb, createDeckId }: LibraryProps) {
  const { library, selection, problems } = editor.page;
  const decks = listLibraryDecks(library);
  const deck = decks.find(row => row.id === selection.deckId);
  const names = distinguishNames(decks.map(row => row.name));
  const records = editor.snapshot.current.records;
  const isDraft = deck && !Object.hasOwn(records, recordKey('deck', deck.id));
  function open(deckId: string) {
    const next = { deckId, routeId: null, branchId: null };
    editor.submit({ ok: true, value: selectEditorPage(library, next, problems, cardDb) });
  }
  function create() {
    const deckId = createDeckId();
    const created = createLibraryDeck(library, createDeckDraft(deckId), words.deck);
    if (!created.ok) return editor.report(created.diagnostic.reason);
    const next = { deckId, routeId: null, branchId: null };
    const value = selectEditorPage(created.value, next, problems, cardDb);
    editor.submit({ ok: true, value }, labels.created);
  }
  return (
    <div className="EditorControls-line">
      {isDraft ? <strong>{deck.name}</strong> : decks.length > 0 && (
        <label>{words.deck}
          <select value={selection.deckId ?? ''} onChange={e => open(e.target.value)}>
            {!deck && <option value="" disabled>{words.deck}</option>}
            {decks.map(({ id }, index) => <option key={id} value={id}>{names[index]}</option>)}
          </select>
        </label>
      )}
      {!isDraft && <button type="button" onClick={create}>{labels.newDeck}</button>}
      {deck && (
        <ItemControls key={deck.id} item={{ kind: 'deck', id: deck.id }} name={deck.name}
          editor={editor} cardDb={cardDb} canDelete={!isDraft} />
      )}
    </div>
  );
}

function RouteControls({ editor, cardDb, openingHeading }: LibraryProps) {
  const { library, selected, selection, problems } = editor.page;
  const { deckId } = selection;
  const lockId = useId();
  const picker = useRef<HTMLSelectElement>(null);
  const routes = useMemo(() => {
    if (deckId === null) return [];
    return listLibraryRoutes(library, deckId, cardDb?.getCard ?? (() => undefined));
  }, [library, deckId, cardDb]);
  const names = distinguishNames(routes.map(route => route.title));
  function open(routeId: string) {
    picker.current?.focus();
    const next = { deckId, routeId, branchId: BASELINE_BRANCH_ID };
    editor.submit({ ok: true, value: selectEditorPage(library, next, problems, cardDb) });
  }
  return (
    <>
      <div className="EditorControls-line">
        {routes.length > 0 && (
          <label>{words.route}
            <select ref={picker} value={selection.routeId ?? ''} disabled={!cardDb}
              onChange={e => open(e.target.value)}>
              {!selected && <option value="" disabled>{words.route}</option>}
              {routes.map(({ id }, index) => <option key={id} value={id}>{names[index]}</option>)}
            </select>
          </label>
        )}
        <button type="button" onClick={() => openingHeading.current?.focus()}>
          {labels.newRoute}
        </button>
        {selected && (
          <ItemControls key={selected.id} item={{ kind: 'route', id: selected.id }}
            name={selected.title} editor={editor} cardDb={cardDb} canDelete
            lockId={selected.book.damage ? lockId : undefined} />
        )}
      </div>
      {routes.length > 0 && <ul className="EditorControls-routes">
        {routes.map(({ id, opening, baseline, isLocked }, index) => (
          <li key={id} aria-current={selected?.id === id || undefined}>
            <div className="EditorControls-line">
              <strong>{names[index]}</strong>
              {selected?.id === id ? buttons.isOpen : (
                <button type="button" aria-label={labels.openRoute(names[index])} disabled={!cardDb}
                  onClick={() => open(id)}>{buttons.open}</button>
              )}
              {isLocked && (
                <span id={selected?.id === id ? lockId : undefined}>{labels.locked}</span>
              )}
            </div>
            <p>{labels.hand(opening.hand.map(({ label, use }) =>
              use === 'reserved' ? labels.reserved(label) : label))}</p>
            {baseline && <p>{labels.baseline(baseline.summary)}</p>}
          </li>
        ))}
      </ul>}
      {selected?.book.damage && <Recovery key={selected.id} editor={editor} cardDb={cardDb} />}
    </>
  );
}

/** 開くルートを初手と目標で選び、選択中の項目だけに編集と削除を用意する。 */
export function EditorControls(props: LibraryProps) {
  const heading = useId();
  const { state, problems } = props.editor.page;
  const reasons = new Set(problems.filter(row => row.code !== 'route-edit-unavailable')
    .map(row => row.reason));
  return (
    <section className="EditorControls" aria-labelledby={heading}>
      <h2 id={heading}>{labels.heading}</h2>
      {[...reasons].map(reason => <p className="MoveForm-problem" key={reason}>{reason}</p>)}
      <DeckControls {...props} />
      {state && <RouteControls {...props} />}
      {props.children}
    </section>
  );
}
