import { MAX_RECORD_BYTES } from '../library/envelope';
import { parseRecordJson, readRecordKey } from '../library/records';
import type { PendingChange } from '../library/store';
import type { RemoteImage } from '../library/publication';

/** 本文が欠けていても、削除した記録（null）とは区別して版を保持する。 */
export type Manifest = Map<string, {
  revision: string;
  documentId: string | null;
  editRevision?: string;
}>;

/** ルートまたは単独の記録の索引を複数ページに分けて公開する。 */
export interface Head {
  id: string;
  pages: number;
}

/** 索引が壊れている場合、空のライブラリから上書きすることを防ぐ。 */
export class InvalidManifestError extends Error {}

/** 索引の文書 ID には自動発行した英数字だけを使う。 */
export function isDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]+$/u.test(value);
}

/** 新しい索引のページ番号は毎回 0 から振り直す。 */
export function listPages(head?: Head) {
  return head ? Array.from({ length: head.pages }, (_, index) => `${head.id}-${index}`) : [];
}

/** 本文の形式が変わっても、記録のキーと保存時の版は索引で読める。 */
export function decodeManifest(ids: string[], pages: Map<string, string>): Manifest {
  const manifest: Manifest = new Map();
  const references = new Set<string>();
  for (const id of ids) {
    const rows = parseRecordJson(pages.get(id) ?? '');
    if (!Array.isArray(rows) || !rows.length) throw new InvalidManifestError();
    for (const row of rows) {
      if (!Array.isArray(row) || (row.length !== 3 && row.length !== 4)) {
        throw new InvalidManifestError();
      }
      const [key, revision, documentId, editRevision] = row;
      if (typeof key !== 'string' || !readRecordKey(key) || manifest.has(key)
        || typeof revision !== 'string' || !revision
        || row.length === 4 && (typeof editRevision !== 'string' || !editRevision)
        || documentId !== null && (!isDocumentId(documentId) || references.has(documentId))) {
        throw new InvalidManifestError();
      }
      if (documentId !== null) references.add(documentId);
      manifest.set(key, { revision, documentId, editRevision });
    }
  }
  return manifest;
}

/** 読めない本文は復号せずに渡し、見つからなかった文書のキーも返す。 */
export function collectImage(manifest: Manifest, payloads: Map<string, string>): RemoteImage {
  const records = new Map<string, string>();
  const revisions = new Map<string, string>();
  const editRevisions = new Map<string, string>();
  const missing: string[] = [];
  for (const [key, { revision, documentId, editRevision }] of manifest) {
    revisions.set(key, revision);
    if (editRevision) editRevisions.set(key, editRevision);
    if (documentId === null) continue;
    const payload = payloads.get(documentId);
    if (payload === undefined) missing.push(key);
    else records.set(key, payload);
  }
  return { records: Object.fromEntries(records),
    revisions: Object.fromEntries(revisions), editRevisions: Object.fromEntries(editRevisions),
    missing };
}

function encodePages(manifest: Manifest, id: string) {
  const encoder = new TextEncoder();
  const pages = new Map<string, string>();
  const brackets = '[]'.length;
  let bytes = brackets;
  let rows: string[] = [];
  function finishPage() {
    pages.set(`${id}-${pages.size}`, `[${rows.join(',')}]`);
    bytes = brackets;
    rows = [];
  }
  for (const [key, { revision, documentId, editRevision }] of manifest) {
    const values = [key, revision, documentId];
    if (editRevision) values.push(editRevision);
    const row = JSON.stringify(values);
    const length = encoder.encode(row).length;
    if (length + brackets > MAX_RECORD_BYTES) throw new InvalidManifestError();
    if (bytes + length + 1 > MAX_RECORD_BYTES && rows.length) finishPage();
    bytes += length + (rows.length ? 1 : 0);
    rows.push(row);
  }
  if (!rows.length) throw new InvalidManifestError();
  finishPage();
  return pages;
}

/** 競合相手や同じ変更の再送とも書き込み先を共有しない。 */
export function prepareStage(manifest: Manifest, entries: PendingChange['entries'],
  createId: () => string, changeId: string, guards?: readonly string[]) {
  const next = new Map(manifest);
  const records = new Map<string, string>();
  const superseded: string[] = [];
  for (const { key, value } of entries) {
    const previous = manifest.get(key);
    if (previous?.documentId) superseded.push(previous.documentId);
    const documentId = value === null ? null : createId();
    if (documentId && value !== null) records.set(documentId, value);
    // 別端末で参照先の照合だけが進んだ場合にも、最後に編集した版を受け渡す。
    const editRevision = guards?.includes(key)
      ? previous?.editRevision ?? previous?.revision : undefined;
    next.set(key, { revision: changeId, documentId, editRevision });
  }
  const id = createId();
  const pages = encodePages(next, id);
  return { head: { id, pages: pages.size }, manifest: next, records, pages, superseded };
}
