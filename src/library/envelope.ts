import { isObject, literals, object, readString, type Decoder, type DecodeResult,
  type Diagnostic } from '../core';
import { refuseLibrary } from './libraryMessages';
import { parseRecordJson, type LibraryRecords } from './records';

/** 記録ごとの形式とは別に、ファイル全体の形式を識別する。 */
export const ENVELOPE_VERSION = '1';

const KIBIBYTE = 2 ** 10;

/** 取り込み時にファイル全体をメモリ上で扱えるようにする。 */
export const MAX_EXPORT_BYTES = 32 * KIBIBYTE * KIBIBYTE;

/** Firestore の文書に保存用の付加情報を収める余裕を残す。 */
export const MAX_RECORD_BYTES = 512 * KIBIBYTE;

/** 日時とアプリの版は書き出す側から受け取る。 */
export interface LibraryExport {
  version: typeof ENVELOPE_VERSION;
  exportedAt: string;
  appVersion: string;
  records: LibraryRecords;
}

function exceedsByteLimit(text: string, maximum: number) {
  return text.length > maximum || new TextEncoder().encode(text).byteLength > maximum;
}

/** 保存時とファイルの入出力時で同じ上限を使う。 */
export function checkRecordSize(id: string, raw: string): Diagnostic | undefined {
  if (exceedsByteLimit(raw, MAX_RECORD_BYTES)) {
    return refuseLibrary('record-too-large', ['records', id]).diagnostic;
  }
}

const decodeRecords: Decoder<LibraryRecords> = (input, path = []) => {
  if (!isObject(input)) return refuseLibrary('invalid-export', path);
  for (const [id, raw] of Object.entries(input)) {
    if (typeof raw !== 'string') return refuseLibrary('invalid-export', [...path, id]);
    const diagnostic = checkRecordSize(id, raw);
    if (diagnostic) return { ok: false, diagnostic };
  }
  return { ok: true, value: input as LibraryRecords };
};

const decodeEnvelope: Decoder<LibraryExport> = object({
  version: literals(ENVELOPE_VERSION), exportedAt: readString, appVersion: readString,
  records: decodeRecords,
});

/** 未保存分を含む 1 人分の原文を、復号に失敗した記録も含めて書き出す。 */
export function exportLibrary(records: LibraryRecords,
  metadata: Pick<LibraryExport, 'appVersion' | 'exportedAt'>): DecodeResult<string> {
  for (const [id, raw] of Object.entries(records)) {
    const diagnostic = checkRecordSize(id, raw);
    if (diagnostic) return { ok: false, diagnostic };
  }
  const { exportedAt, appVersion } = metadata;
  const value = JSON.stringify({ version: ENVELOPE_VERSION, exportedAt, appVersion, records });
  if (exceedsByteLimit(value, MAX_EXPORT_BYTES)) return refuseLibrary('export-too-large', []);
  return { ok: true, value };
}

/** 個々の記録は原文のまま残し、ライブラリを開くときに別々に復号する。 */
export function parseLibraryExport(text: string): DecodeResult<LibraryExport> {
  if (exceedsByteLimit(text, MAX_EXPORT_BYTES)) return refuseLibrary('export-too-large', []);
  const input = parseRecordJson(text);
  if (!isObject(input) || !Object.hasOwn(input, 'version')) {
    return refuseLibrary('invalid-export', []);
  }
  if (input.version !== ENVELOPE_VERSION) {
    return refuseLibrary('unknown-envelope-version', ['version']);
  }
  return decodeEnvelope(input);
}
