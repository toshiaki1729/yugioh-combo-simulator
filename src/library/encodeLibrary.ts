import {
  matchesRecord, refuseRecord, SAVE_FORMAT_VERSION, type DecodeResult, type DeckVersion,
} from '../core';
import { findArchiveBaseline, refuseDamagedRoute } from '../moves';
import { listReplacementOwners } from './catalogCards';
import { checkRecordSize } from './envelope';
import {
  getDeckVersionId, NODE_REVISION, parseRecordJson, recordKey, RECORD_VERSION, type Library,
  type LibraryRecords, type LibraryRoute, type RecordKind,
} from './records';

/** 枚数の入力欄で使う NaN などを JSON の null と区別する。 */
export function stringifyRecord<T extends { kind: RecordKind }>(row: T): string {
  if (row.kind !== 'deck') return JSON.stringify(row);
  return JSON.stringify(row, (key, value) => {
    if (key !== 'copies' && key !== 'partialMainSize') return value;
    if (typeof value !== 'number') return value;
    if (Object.is(value, -0)) return '-0';
    return Number.isFinite(value) ? value : String(value);
  });
}

function pack(kind: RecordKind, scope: string, id: string, revision: string, value: unknown) {
  const raw = stringifyRecord({ kind, id, recordVersion: RECORD_VERSION, revision, value });
  return [recordKey(kind, scope, id), raw] as const;
}

function* encodeRoute({ book, id, catalog, title }: LibraryRoute, deckVersionId: string) {
  const { deck, nodes, revisions, damage, ...fields } = book;
  const found = findArchiveBaseline(book);
  const baseline = found.ok ? found.value : null;
  // 復元後に訂正元の版と表示部が両方欠けても、再確認待ちの手順を実行しない。
  const held = Object.values(nodes).flatMap(({ historical }) =>
    historical.operationsApplied === false
      ? [{ id: historical.nodeId, reason: historical.judgment.finding }] : []);
  const replacementOwners = listReplacementOwners(catalog);
  const catalogEvidence = matchesRecord(book.evidence, catalog.evidence)
    ? undefined : catalog.evidence;
  yield pack('route', id, id, book.saveRevision, {
    ...fields, held, title,
    ...(deckVersionId !== deck.revision && { deckVersionId }),
    saveFormatVersion: SAVE_FORMAT_VERSION, baseline, catalogEvidence, replacementOwners,
    nodeIds: Object.keys(nodes), revisionKeys: Object.keys(revisions),
    cardIds: catalog.cards.map(card => card.konamiId),
  });
  for (const card of catalog.cards) {
    yield pack('card', id, String(card.konamiId), card.revision, card);
  }
  for (const [key, row] of Object.entries(revisions)) {
    yield pack('branch', id, key, row.branch.revision, row);
  }
  for (const node of Object.values(nodes)) {
    yield pack('node', id, node.executable.id, NODE_REVISION, node);
  }
}

function* encodeEntries(library: Library, versions: Iterable<DeckVersion>) {
  for (const row of library.environments) {
    yield pack('environment', row.id, row.id, String(row.revision), row);
  }
  for (const { revision, ...row } of library.decks) {
    const id = row.draft.deckId;
    yield pack('deck', id, id, revision, row);
  }
  for (const version of versions) {
    const id = getDeckVersionId(library, version);
    yield pack('deckVersion', version.deckId, id, version.revision, version);
  }
  for (const route of library.routes) {
    if (!route.book.damage) yield* encodeRoute(route, getDeckVersionId(library, route.book.deck));
  }
}

/** 同じ構築版の食い違いや ID の衝突は上書きせず、保存全体を拒否する。 */
export function encodeLibrary(library: Library): DecodeResult<LibraryRecords> {
  for (const route of library.routes) {
    const locked = library.lockedRoutes?.get(route.id);
    if (locked && route.book === locked.book && route.title === locked.title
      && route.catalog === locked.catalog) continue;
    const refusal = refuseDamagedRoute(locked?.book ?? route.book);
    if (refusal) return refusal;
  }
  const versions = new Map<string, DeckVersion>();
  for (const deck of [...library.deckVersions ?? [], ...library.routes.map(row => row.book.deck)]) {
    const key = recordKey('deckVersion', deck.deckId, getDeckVersionId(library, deck));
    const previous = versions.get(key);
    if (previous && !matchesRecord(previous, deck)) {
      return refuseRecord('duplicate-id', ['deckVersions'], key);
    }
    if (!previous) versions.set(key, deck);
  }
  const records = { ...library.preserved };
  for (const [key, raw] of encodeEntries(library, versions.values())) {
    if (Object.hasOwn(records, key)) return refuseRecord('duplicate-id', ['records'], key);
    const diagnostic = checkRecordSize(key, raw);
    if (diagnostic) return { ok: false, diagnostic };
    const original = library.originals?.[key];
    const unchanged = original && matchesRecord(parseRecordJson(original), parseRecordJson(raw));
    records[key] = unchanged ? original : raw;
  }
  return { ok: true, value: records };
}
