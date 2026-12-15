import { useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { matchesRecord } from '../../core';
import {
  decodeRecord, importLibraryRecords, libraryMessages, MAX_EXPORT_BYTES, parseLibraryExport,
  previewLibraryImport, readLibrary, recordKey, type ImportDecisions, type ImportPreviewRow,
  type LibraryRecords,
} from '../../library';
import { BASELINE_BRANCH_ID } from '../../moves';
import type { CardDb } from '../cards/useCardDb';
import { selectEditorPage } from '../editorPage';
import { branchScreenMessages } from '../route/branchScreenMessages';
import type { useEditorPage } from '../useEditorPage';
import { importMessages as words } from './importMessages';
import { distinguishNames } from './libraryScreenMessages';
import './ImportLibrary.css';

interface Props {
  editor: ReturnType<typeof useEditorPage>;
  cardDb?: CardDb;
}

interface Preview {
  name: string;
  base: LibraryRecords;
  incoming: LibraryRecords;
  rows: (ImportPreviewRow & { label: string })[];
}

function readName(row: ImportPreviewRow, records: LibraryRecords) {
  if (!Object.hasOwn(records, row.key)) return row.id;
  const decoded = decodeRecord(row.key, records[row.key]);
  if (!decoded.ok) return row.id;
  const record = decoded.value;
  if (record.kind === 'route') return record.value.title;
  if (record.kind === 'deck' || record.kind === 'environment') return record.value.name;
  return row.id;
}

function preparePreview(name: string, base: LibraryRecords, incoming: LibraryRecords): Preview {
  const groups = previewLibraryImport(base, incoming);
  const labels = distinguishNames(groups.map(row =>
    words.item(words.kinds[row.kind], readName(row, incoming))));
  const rows = groups.map((row, index) => ({ ...row, label: labels[index] }));
  return { name, base, incoming, rows };
}

function ImportPreview({ preview, cancel, confirm, isWriting }: {
  preview: Preview; cancel: () => void; confirm: (choices: ImportDecisions) => void;
  isWriting: boolean;
}) {
  const group = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [choices, choose] = useState<ImportDecisions>({});
  useLayoutEffect(() => first.current?.focus(), []);
  const skipped = new Set<string>();
  const heading = words.preview(preview.name);
  return (
    <div role="group" aria-label={heading} className="ImportLibrary-preview">
      <p>{heading}</p>
      <button type="button" ref={first} onClick={cancel} disabled={isWriting}>
        {branchScreenMessages.cancel}
      </button>
      {preview.rows.map((row, index) => {
        const { key, label, dependency, status } = row;
        const isSkipped = dependency !== undefined && skipped.has(dependency);
        if (choices[key] === 'skip' || isSkipped) skipped.add(key);
        if (status !== 'conflict') {
          const action = status === 'present' ? libraryMessages.present : words.add;
          return <p key={key}>{label} {isSkipped ? words.skipChild : action}</p>;
        }
        return (
          <fieldset key={key} disabled={isWriting} className="ImportLibrary-choices">
            <legend>{label}</legend>
            <p>{words.conflict(readName(row, preview.base))}</p>
            {(['copy', 'skip'] as const).map(action => (
              <label key={action}>
                <input type="radio" name={`${group}-${index}`} checked={choices[key] === action}
                  aria-label={words.choice(libraryMessages[action], label)}
                  onChange={() => choose({ ...choices, [key]: action })} />
                {libraryMessages[action]}
              </label>
            ))}
          </fieldset>
        );
      })}
      <button type="button" disabled={isWriting} onClick={() => confirm(choices)}>
        {words.confirm}
      </button>
    </div>
  );
}

/** 空のライブラリに表示中の未登録の下書きは含めず、保存原文に追加する。 */
export function ImportLibrary({ editor, cardDb }: Props) {
  const [preview, show] = useState<Preview>();
  const [problem, report] = useState('');
  const [notice, announce] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const { snapshot } = editor;
  function cancel() {
    show(undefined);
    report('');
    input.current?.focus();
  }
  async function read(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || editor.writing || !editor.isCurrent()) return;
    event.target.value = '';
    const ticket = ++request.current;
    const base = snapshot.current.records;
    show(undefined);
    report('');
    announce('');
    if (file.size > MAX_EXPORT_BYTES) return report(libraryMessages['export-too-large']);
    const contents = await file.text().catch(() => undefined);
    if (!editor.isCurrent() || request.current !== ticket) return;
    if (contents === undefined) return report(words.failed);
    if (!matchesRecord(base, snapshot.current.records)) return report(words.stale);
    const parsed = parseLibraryExport(contents);
    if (!parsed.ok) return report(parsed.diagnostic.reason);
    show(preparePreview(file.name, base, parsed.value.records));
  }
  async function confirm(choices: ImportDecisions) {
    if (!preview || editor.writing || !editor.isCurrent()) return;
    const { base, incoming } = preview;
    if (!matchesRecord(base, snapshot.current.records)) return report(words.stale);
    const merged = importLibraryRecords(base, incoming, choices);
    if (!merged.ok) return report(merged.diagnostic.reason);
    if (Object.keys(base).length === Object.keys(merged.value).length) {
      cancel();
      return announce(words.unchanged);
    }
    const library = readLibrary(merged.value);
    const deck = library.decks.find(row =>
      !Object.hasOwn(base, recordKey('deck', row.draft.deckId)));
    const copy = cardDb && library.routes.find(row =>
      !Object.hasOwn(base, recordKey('route', row.id)));
    const deckId = copy?.book.deck.deckId ?? deck?.draft.deckId ?? library.decks[0]?.draft.deckId;
    const selection = { deckId: deckId ?? null, routeId: copy?.id ?? null,
      branchId: copy ? BASELINE_BRANCH_ID : null };
    const value = selectEditorPage(library, selection, library.problems, cardDb);
    const reason = await editor.submit({ ok: true, value }, words.imported, merged.value);
    if (!editor.isCurrent()) return;
    if (reason) return report(reason);
    show(undefined);
    report('');
  }
  return (
    <div className="ImportLibrary">
      <label>{words.file}
        <input type="file" ref={input} accept=".json" disabled={editor.writing} onChange={read} />
      </label>
      {preview && (
        <ImportPreview key={request.current} preview={preview} cancel={cancel}
          confirm={confirm} isWriting={editor.writing} />
      )}
      {problem && <p role="alert" className="MoveForm-problem">{problem}</p>}
      {notice && <p aria-live="polite">{notice}</p>}
    </div>
  );
}
