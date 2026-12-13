import { isObject, matchesRecord, type DecodeResult } from '../core';
import { decodeRecord, type DecodedRecord } from './decodeRecord';
import { stringifyRecord } from './encodeLibrary';
import { checkRecordSize } from './envelope';
import { refuseLibrary } from './libraryMessages';
import { parseRecordJson, readRecordKey, recordKey, type LibraryRecords } from './records';

const groupOrder = ['environment', 'deck', 'route', 'unknown'] as const;
const FIRST_COPY_NUMBER = 1;

interface ImportGroup {
  key: string;
  kind: typeof groupOrder[number];
  id: string;
  recordKeys: string[];
}

/** 枝や手順を別のルートに混ぜないように、選択は環境・デッキ・ルート単位で行う。 */
export interface ImportPreviewRow extends ImportGroup {
  dependency?: string;
  status: 'new' | 'present' | 'conflict';
  collisions: { key: string; status: 'present' | 'conflict' }[];
}

/** 選択のキーにはプレビューの行の key を使う。 */
export type ImportDecisions = Readonly<Record<string, 'copy' | 'skip'>>;

function groupRecords(records: LibraryRecords) {
  const groups = new Map<string, ImportGroup>();
  for (const record of Object.keys(records)) {
    const address = readRecordKey(record);
    let kind: ImportGroup['kind'] = 'unknown';
    if (address?.kind === 'environment') kind = 'environment';
    else if (address?.kind === 'deck' || address?.kind === 'deckVersion') kind = 'deck';
    else if (address) kind = 'route';
    const id = address?.scope ?? record;
    const key = kind === 'unknown' ? record : recordKey(kind, id);
    const group = groups.get(key) ?? { key, kind, id, recordKeys: [] };
    group.recordKeys.push(record);
    groups.set(key, group);
  }
  return groups;
}

function getDependency(record: DecodedRecord) {
  if (record.kind === 'route') {
    return recordKey('deck', record.value.opening.deck.deckId);
  }
  if (record.kind === 'deck') {
    const { environmentId } = record.value.warnings;
    if (environmentId !== null) return recordKey('environment', environmentId);
  }
}

function matchesContent(current: string, incoming: string) {
  if (current === incoming) return true;
  const value = parseRecordJson(current);
  return value !== undefined && matchesRecord(value, parseRecordJson(incoming));
}

function planImport(current: LibraryRecords, incoming: LibraryRecords) {
  const existing = groupRecords(current);
  const groups = [...groupRecords(incoming).values()].sort((left, right) =>
    groupOrder.indexOf(left.kind) - groupOrder.indexOf(right.kind));
  const conflicts = new Set<string>();
  const headers = new Map<string, DecodeResult<DecodedRecord>>();
  const rows = groups.map((group): ImportPreviewRow => {
    let dependency: string | undefined;
    if (Object.hasOwn(incoming, group.key)) {
      const header = decodeRecord(group.key, incoming[group.key]);
      headers.set(group.key, header);
      if (header.ok) dependency = getDependency(header.value);
    }
    const collisions: ImportPreviewRow['collisions'] = [];
    for (const key of group.recordKeys) {
      if (!Object.hasOwn(current, key)) continue;
      const equal = matchesContent(current[key], incoming[key]);
      collisions.push({ key, status: equal ? 'present' : 'conflict' });
    }
    let status: ImportPreviewRow['status'] = 'new';
    if (existing.has(group.key)) {
      const equal = collisions.length === group.recordKeys.length
        && collisions.every(item => item.status === 'present');
      status = equal && !(dependency && conflicts.has(dependency)) ? 'present' : 'conflict';
      if (status === 'conflict') conflicts.add(group.key);
    }
    return { ...group, status, collisions, ...(dependency && { dependency }) };
  });
  const reserved = new Set([...existing.values(), ...groups].map(group => group.id));
  return { rows, headers, reserved };
}

/** 見出しが同じでも、中の手順や参照先の違いで別の記録になる場合を含める。 */
export function previewLibraryImport(current: LibraryRecords, incoming: LibraryRecords) {
  return planImport(current, incoming).rows;
}

function allocateCopyId(group: ImportGroup, reserved: Set<string>, incoming: LibraryRecords) {
  const { id } = group;
  // 所属先が違うため読めなかった版を、コピー先で有効にしない。
  if (group.kind === 'deck') {
    for (const key of group.recordKeys) {
      if (key === group.key) continue;
      const row = parseRecordJson(incoming[key]);
      if (isObject(row) && isObject(row.value) && typeof row.value.deckId === 'string') {
        reserved.add(row.value.deckId);
      }
    }
  }
  let number = FIRST_COPY_NUMBER;
  while (reserved.has(`${id}:copy-${number}`)) number++;
  const candidate = `${id}:copy-${number}`;
  reserved.add(candidate);
  return candidate;
}

// 書き換えが必要な記録だけ復号する。手順の原文は壊れていても新しいルートにそのまま移す。
function importRecord(key: string, raw: string, group: ImportGroup, id: string,
  header: DecodeResult<DecodedRecord> | undefined, parentId?: string):
  DecodeResult<[string, string]> {
  if (id === group.id && (parentId === undefined || key !== group.key)) {
    return { ok: true, value: [key, raw] };
  }
  const address = readRecordKey(key);
  const failure = refuseLibrary('import-copy-invalid', ['records', key]);
  if (!address) return failure;
  const { kind } = address;
  if (kind === 'node' || kind === 'branch' || kind === 'card') {
    return { ok: true, value: [recordKey(kind, id, address.id), raw] };
  }
  const decoded = header ?? decodeRecord(key, raw);
  // 読めない版は原文で残し、ほかの版を使うルートの取り込みを続ける。
  if (!decoded.ok && kind === 'deckVersion') {
    return { ok: true, value: [recordKey(kind, id, address.id), raw] };
  }
  if (!decoded.ok) return failure;
  const record = decoded.value;
  if (record.kind !== 'deckVersion') record.id = id;
  switch (record.kind) {
    case 'environment':
      record.value = { ...record.value, id };
      break;
    case 'deck':
      record.value.draft = { ...record.value.draft, deckId: id };
      if (parentId !== undefined) {
        record.value.warnings = { ...record.value.warnings, environmentId: parentId };
      }
      break;
    case 'deckVersion':
      record.value.deckId = id;
      break;
    case 'route':
      if (parentId !== undefined) record.value.opening.deck.deckId = parentId;
      break;
  }
  const target = recordKey(kind, id, record.id);
  const rewritten = stringifyRecord(record);
  const diagnostic = checkRecordSize(target, rewritten);
  if (diagnostic) return { ok: false, diagnostic };
  return { ok: true, value: [target, rewritten] };
}

/** 指定したコピーと重複しない記録を追加する。参照先を見送った記録は既存の別物につなげない。 */
export function applyLibraryImport(current: LibraryRecords, incoming: LibraryRecords,
  choices: ImportDecisions = {}): DecodeResult<LibraryRecords> {
  if (!Object.keys(current).length) return { ok: true, value: incoming };
  const { rows, headers, reserved } = planImport(current, incoming);
  const merged = new Map(Object.entries(current));
  const copied = new Map<string, string>();
  const skipped = new Set<string>();
  for (const row of rows) {
    if (row.status === 'present') continue;
    const choice = choices[row.key];
    if (row.status === 'conflict' && !choice) {
      return refuseLibrary('import-decision-required', ['records', row.key]);
    }
    if (choice === 'skip') {
      skipped.add(row.key);
      continue;
    }
    if (row.dependency && skipped.has(row.dependency)) {
      if (choice === 'copy') return refuseLibrary('import-parent-skipped', ['records', row.key]);
      skipped.add(row.key);
      continue;
    }
    if (row.dependency && !Object.hasOwn(incoming, row.dependency)
      && Object.hasOwn(current, row.dependency)) {
      return refuseLibrary('import-copy-invalid', ['records', row.dependency]);
    }
    const id = row.status === 'conflict' ? allocateCopyId(row, reserved, incoming) : row.id;
    const parent = row.dependency ? copied.get(row.dependency) : undefined;
    if (id !== row.id) copied.set(row.key, id);
    for (const key of row.recordKeys) {
      const result = importRecord(key, incoming[key], row, id, headers.get(key), parent);
      if (!result.ok) return result;
      const [target, raw] = result.value;
      if (merged.has(target)) return refuseLibrary('import-copy-invalid', ['records', target]);
      merged.set(target, raw);
    }
  }
  return { ok: true, value: Object.fromEntries(merged) };
}
