import {
  doc, documentId, getDocs, query, where, writeBatch, type CollectionReference,
} from 'firebase/firestore/lite';
import { InvalidManifestError } from './firebaseRecords';

/** 文書 ID と参照先の検索に使う in クエリの上限。 */
export const READ_BATCH = 30;
const WRITE_BATCH = 8;
const DELETE_BATCH = 400;

/** 索引の指す文書だけを読み、公開前の変更には触れない。 */
export async function readPayloads(collection: CollectionReference, ids: string[]) {
  const result = new Map<string, string>();
  for (let index = 0; index < ids.length; index += READ_BATCH) {
    const group = ids.slice(index, index + READ_BATCH);
    const matches = await getDocs(query(collection, where(documentId(), 'in', group)));
    for (const row of matches.docs) {
      const payload: unknown = row.get('payload');
      if (typeof payload !== 'string') throw new InvalidManifestError();
      result.set(row.id, payload);
    }
  }
  return result;
}

/** この試行だけが使う文書に、先頭を変更せずに書き込む。 */
export async function writePayloads(collection: CollectionReference, values: Map<string, string>) {
  const entries = [...values];
  for (let index = 0; index < entries.length; index += WRITE_BATCH) {
    const batch = writeBatch(collection.firestore);
    for (const [id, payload] of entries.slice(index, index + WRITE_BATCH)) {
      batch.set(doc(collection, id), { payload });
    }
    await batch.commit();
  }
}

/** 先頭の切り替え前に各文書の原文を照合する。 */
export async function verifyPayloads(collection: CollectionReference, values: Map<string, string>) {
  const saved = await readPayloads(collection, [...values.keys()]);
  for (const [id, payload] of values) {
    if (saved.get(id) !== payload) throw new InvalidManifestError();
  }
}

/** 放棄した試行か、新しい索引が参照しなくなった文書だけを明示的に削除する。 */
export async function deletePayloads(collection: CollectionReference, ids: string[]) {
  for (let index = 0; index < ids.length; index += DELETE_BATCH) {
    const batch = writeBatch(collection.firestore);
    for (const id of ids.slice(index, index + DELETE_BATCH)) batch.delete(doc(collection, id));
    await batch.commit();
  }
}
