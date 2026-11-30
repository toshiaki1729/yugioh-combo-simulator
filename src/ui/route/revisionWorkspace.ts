import { branchKey, type BranchId, type DecodeResult } from '../../core';
import {
  actionEditMessages, getBookRevision, listBookRevisions, renameBookBranch, restoreBookRevision,
  type BookHistoryEntry, type RouteBook,
} from '../../moves';
import { openBranchInBook, type BookWorkspace } from './bookWorkspace';
import { editScreenMessages as words } from './editScreenMessages';

/** 版の一覧の 1 行。number は古い版から数えた番号で、name はその呼び名（「版 1」など）。 */
export interface RevisionRow {
  readonly revision: string;
  readonly number: number;
  readonly name: string;
  readonly description: string;
  readonly createdAt: number;
  readonly isCurrent: boolean;
}

const timeFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'short', timeStyle: 'short' });

/** 版を作った日時。 */
export function formatRevisionTime(createdAt: number) {
  return timeFormat.format(createdAt);
}

/** 版の一覧の 1 行の文（版の呼び名・何をした版か・日時）。 */
export function describeRevisionRow(row: RevisionRow) {
  return words.revisionRow(row.name, row.description, formatRevisionTime(row.createdAt));
}

// 復元した版の説明は、正本の版の識別子ではなく、一覧の呼び名で元の版を示す。復元した後に足した・
// 取り消した操作の数（「、操作を 1 件追加」）は、src/moves の説明のまま残す。
function describeEntry(entry: BookHistoryEntry, numbers: ReadonlyMap<string, number>) {
  const { change } = entry;
  if (change.kind !== 'restore') return entry.description;
  const source = numbers.get(change.source.revision);
  if (!source) return entry.description;
  const original = actionEditMessages.changes.restore(change.source.revision);
  return entry.description.replace(original, words.restoredFrom(source));
}

/** 枝の版を新しい順に並べる。版の呼び名は古い版から「版 1」「版 2」と数える。 */
export function listRevisionRows(book: RouteBook, id: BranchId):
  DecodeResult<readonly RevisionRow[]> {
  const listed = listBookRevisions(book, id);
  if (!listed.ok) return listed;
  const entries = listed.value;
  const numbers = new Map(entries.map((entry, index) =>
    [entry.revision, entries.length - index]));
  return { ok: true, value: entries.map(entry => {
    const number = numbers.get(entry.revision)!;
    return { revision: entry.revision, number, name: words.revisionName(number),
      description: describeEntry(entry, numbers), createdAt: entry.createdAt,
      isCurrent: entry.isCurrent };
  }) };
}

/**
 * 前の版に戻す。戻した版は新しい版として作り、置き換えた版も一覧に残す。手で付けた名前は版の中身では
 * なく利用者が決めたものなので、戻す前の名前を引き継ぐ。分岐したときの名前は、戻した版の中身に従う。
 */
export function restoreInBook(workspace: BookWorkspace, revision: string):
  DecodeResult<BookWorkspace> {
  const id = workspace.history?.id;
  if (!id) return { ok: true, value: workspace };
  const { book } = workspace.editor;
  const current = getBookRevision(book, id);
  if (!current.ok) return current;
  const restored = restoreBookRevision(book, { id, revision });
  if (!restored.ok) return restored;
  const archived = book.revisions[branchKey({ id, revision })];
  let next = restored.value;
  if (archived && archived.customName !== current.value.customName) {
    const renamed = renameBookBranch(next, id, current.value.customName ?? '');
    if (renamed.ok) next = renamed.value;
  }
  return { ok: true, value: openBranchInBook({ ...workspace, history: undefined }, id, next) };
}
