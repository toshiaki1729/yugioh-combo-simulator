import { expect, it } from 'vitest';
import { encodeLibrary } from '../../src/library/encodeLibrary';
import {
  exportLibrary, MAX_EXPORT_BYTES, MAX_RECORD_BYTES, parseLibraryExport,
} from '../../src/library/envelope';
import { applyLibraryImport } from '../../src/library/importLibrary';
import { valueOf } from '../core/helpers/branchRoute';

const metadata = { exportedAt: '2026-12-13T01:00:00.000Z', appVersion: 'v1.0.0+2' };

it('exports every current-owner record including pending edits and undecodable bytes', () => {
  const records = { pending: '{"note":"保存前の変更"}', broken: ' \r\n{"broken":' };
  const text = valueOf(exportLibrary(records, metadata));
  expect(valueOf(parseLibraryExport(text))).toEqual({ ...metadata, version: '1', records });
});

it('refuses unknown versions before decoding records, and rejects malformed envelopes', () => {
  expect(parseLibraryExport('{"version":"2","records":false}')).toMatchObject({
    ok: false, diagnostic: { code: 'unknown-envelope-version', path: ['version'] },
  });
  for (const text of ['[', 'null', '{}', '{"version":"1"}',
    JSON.stringify({ ...metadata, version: '1', records: { bad: 5 } })]) {
    expect(parseLibraryExport(text).ok).toBe(false);
  }
});

it('accepts exactly the record byte limit and rejects larger records in either direction', () => {
  const exact = 'あ' + 'a'.repeat(MAX_RECORD_BYTES - Buffer.byteLength('あ'));
  const text = valueOf(exportLibrary({ first: exact }, metadata));
  expect(valueOf(parseLibraryExport(text)).records.first).toBe(exact);
  const oversized = { first: exact + 'a' };
  const error = { ok: false, diagnostic: { code: 'record-too-large', path: ['records', 'first'] } };
  expect(exportLibrary(oversized, metadata)).toMatchObject(error);
  const file = JSON.stringify({ ...metadata, version: '1', records: oversized });
  expect(parseLibraryExport(file)).toMatchObject(error);
});

it('imports an export of exactly MAX_EXPORT_BYTES and refuses one extra byte before parsing', () => {
  // 文字列を入れる前の大きさから、必要な文字数を求める。
  const count = Math.ceil(MAX_EXPORT_BYTES / MAX_RECORD_BYTES) + 1;
  function makeRecords(padding: number) {
    const perRecord = Math.floor(padding / count);
    const environments = Array.from({ length: count }, (_, i) => ({
      id: String(i), name: '環境' + 'x'.repeat(perRecord + (i < padding % count ? 1 : 0)),
      revision: 1, cardIds: [],
    }));
    return valueOf(encodeLibrary({ environments, decks: [], routes: [] }));
  }
  const overhead = Buffer.byteLength(valueOf(exportLibrary(makeRecords(0), metadata)));
  const records = makeRecords(MAX_EXPORT_BYTES - overhead);
  const text = valueOf(exportLibrary(records, metadata));
  expect(Buffer.byteLength(text)).toBe(MAX_EXPORT_BYTES);
  const parsed = valueOf(parseLibraryExport(text));
  expect(valueOf(applyLibraryImport({}, parsed.records))).toEqual(records);
  const error = { ok: false, diagnostic: { code: 'export-too-large' } };
  expect(parseLibraryExport(text + '!')).toMatchObject(error);
  expect(exportLibrary(records, { ...metadata, appVersion: metadata.appVersion + 'x' }))
    .toMatchObject(error);
});
