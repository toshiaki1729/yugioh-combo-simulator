import { matchesRecord, refuseRecord, type Catalog, type DecodeResult } from '../core';
import type { CardLookup, DeckDraft } from '../deck';
import {
  BASELINE_BRANCH_ID, finalizeBookRestores, readBookOutcome, refuseDamagedRoute, type RouteBook,
} from '../moves';
import { summarizeOpening } from '../opening';
import { createDeckWarningSetting, type DeckWarningSetting } from '../warnings';
import { decodeRecord } from './decodeRecord';
import { applyLibraryImport, type ImportDecisions } from './importLibrary';
import { hasBookActions } from './operationsMoveLock';
import {
  getDeckVersionId, readRecordKey, recordKey, type Library, type LibraryDeck, type LibraryRecords,
  type LibraryRoute,
} from './records';
import { deleteLibraryRoute, editLibraryRoute, renameLibraryRoute, replaceLibraryOpening }
  from './routeEdits';
import { getSavedRevision } from './savedBranches';
import { checkLibrarySize } from './storeChanges';

const INITIAL_DECK_REVISION = '1';

/** 画面とライブラリで共通の更新拒否理由。 */
export const operationMessages = {
  'stale-route': 'ルートが変わったため、この操作はできません。ルートを開き直してください。',
  'opening-locked': '手順が残っているため、初手の「使わない」は切り替えられません。',
};

/** 名前の変更・削除は、同じ ID の別種の記録に影響させない。 */
export interface LibraryItem {
  kind: 'deck' | 'route';
  id: string;
}

/** 読めるデッキの見出し。下書きは登録前の状態でも残す。 */
export function listLibraryDecks(library: Library) {
  return library.decks.map(({ draft, name }) => ({ id: draft.deckId, name }));
}

/** 下書きの版と初手を作った版を区別し、無誘発ルートの現在の目標を判定する。 */
export function listLibraryRoutes(library: Library, deckId: string, getCard: CardLookup) {
  const draft = library.decks.find(row => row.draft.deckId === deckId)?.draft;
  if (!draft) return [];
  const reference = { deckId, revision: String(draft.revision) };
  return library.routes.filter(route => route.book.deck.deckId === deckId).map(route => {
    const { id, title, book } = route;
    const row = getSavedRevision(route, BASELINE_BRANCH_ID);
    const baseline = row.ok ? readBookOutcome(book, row.value).evaluation : undefined;
    const opening = summarizeOpening(book.opening, reference, getCard);
    return { id, title, opening, baseline, isLocked: !!book.damage };
  });
}

/** 登録できない枚数も含め、最新の下書きから編集を再開する。 */
export function openLibraryDeck(library: Library, id: string): DecodeResult<LibraryDeck> {
  const value = library.decks.find(deck => deck.draft.deckId === id);
  return value ? { ok: true, value } : refuseRecord('missing-entry', ['decks'], id);
}

/** 初手は引き直さず、当時の構築版を含む正本を開く。枝の再生は openSavedBranch が行う。 */
export function openLibraryRoute(library: Library, id: string): DecodeResult<LibraryRoute> {
  const value = library.routes.find(route => route.id === id);
  return value ? { ok: true, value } : refuseRecord('missing-entry', ['routes'], id);
}

/** 新規作成と取り込んだデッキの登録に同じ下書きを使う。 */
export function createLibraryDeck(library: Library, draft: DeckDraft, name: string):
  DecodeResult<Library> {
  const { deckId } = draft;
  const hasHeader = Object.hasOwn(library.preserved ?? {}, recordKey('deck', deckId));
  if (hasHeader || openLibraryDeck(library, deckId).ok) {
    return refuseRecord('duplicate-id', ['decks'], deckId);
  }
  const deck = { draft, name, warnings: createDeckWarningSetting(),
    revision: INITIAL_DECK_REVISION };
  return { ok: true, value: { ...library, decks: [...library.decks, deck] } };
}

// 取り込んだデッキの保存の版は任意の文字列。構築版の数字とは別に進める。
function advanceDeck(deck: LibraryDeck) {
  const revision = /^\d+$/u.test(deck.revision)
    ? String(BigInt(deck.revision) + 1n) : `${deck.revision}:1`;
  return { ...deck, revision };
}

/** 既存ルートに固定した構築版には触れない。 */
export function updateLibraryDeck(library: Library, draft: DeckDraft): DecodeResult<Library> {
  const current = openLibraryDeck(library, draft.deckId);
  if (!current.ok) return current;
  if (current.value.draft === draft) return { ok: true, value: library };
  const decks = library.decks.map(deck =>
    deck === current.value ? advanceDeck({ ...deck, draft }) : deck);
  return { ok: true, value: { ...library, decks } };
}

/** 環境の削除時など、警戒設定が変わった全デッキを一括で更新する。 */
export function updateLibraryWarnings(library: Library, warnings: {
  environments: Library['environments'];
  decks: Readonly<Record<string, DeckWarningSetting>>;
}): Library {
  const decks = library.decks.map(deck => {
    const setting = warnings.decks[deck.draft.deckId];
    if (!setting || matchesRecord(setting, deck.warnings)) return deck;
    return advanceDeck({ ...deck, warnings: setting });
  });
  return { ...library, decks, environments: warnings.environments };
}

/** 初手の作成は同じデッキの前のルートを置き換えず、新しい ID に保存する。 */
export function addLibraryRoute(library: Library, route: LibraryRoute): DecodeResult<Library> {
  const { id, book } = route;
  const deck = openLibraryDeck(library, book.deck.deckId);
  if (!deck.ok) return deck;
  const hasHeader = Object.hasOwn(library.preserved ?? {}, recordKey('route', id));
  if (hasHeader || openLibraryRoute(library, id).ok) {
    return refuseRecord('duplicate-id', ['routes'], id);
  }
  const refusal = refuseDamagedRoute(book);
  if (refusal) return refusal;
  const routes = [...library.routes, route];
  if (library.deckVersionIds?.has(book.deck)) {
    return { ok: true, value: { ...library, routes } };
  }
  // 最初にこの構築を使ったルートの ID でタブ間の重複を防ぐ。構築が同じなら保存先を共有する。
  const versions = [...library.deckVersions ?? [], ...library.routes.map(row => row.book.deck)];
  const existing = versions.find(version => matchesRecord(version, book.deck));
  const versionId = existing ? getDeckVersionId(library, existing)
    : JSON.stringify([book.deck.revision, id]);
  const deckVersionIds = new Map(library.deckVersionIds);
  deckVersionIds.set(book.deck, versionId);
  return { ok: true, value: { ...library, deckVersionIds, routes } };
}

function replaceRoute(library: Library, change: DecodeResult<LibraryRoute>): DecodeResult<Library> {
  if (!change.ok) return change;
  const routes = library.routes.map(row => row.id === change.value.id ? change.value : row);
  return { ok: true, value: { ...library, routes } };
}

/** 操作開始時のルートと現在のルートを照合し、初手の切り替えでは目標や採番を維持する。 */
export function updateLibraryBook(library: Library, base: LibraryRoute, book: RouteBook,
  catalog: Catalog, kind: 'edit' | 'toggle' = 'edit'): DecodeResult<Library> {
  const result = openLibraryRoute(library, base.id);
  if (!result.ok) return result;
  const current = result.value;
  const path = ['routes', base.id];
  const refusal = refuseDamagedRoute(current.book) ?? refuseDamagedRoute(book);
  if (refusal) return refusal;
  if (current !== base || book.opening.id !== current.book.opening.id
    || !matchesRecord(current.book.deck, book.deck)
    || kind === 'edit' && !matchesRecord(current.book.opening, book.opening)) {
    const code = 'stale-route';
    return { ok: false, diagnostic: { code, reason: operationMessages[code], path } };
  }
  if (kind === 'edit') {
    const prepared = finalizeBookRestores(current.book, book, current.catalog);
    if (!prepared.ok) return prepared;
    const definitions = prepared.value === book ? catalog : current.catalog;
    // 同じ構築を複製した編集結果でも、保存先を特定する元の構築版を引き継ぐ。
    const pinned = prepared.value.deck === current.book.deck
      ? prepared.value : { ...prepared.value, deck: current.book.deck };
    return replaceRoute(library, editLibraryRoute(current, route => ({
      ok: true, value: { ...route, book: pinned, catalog: definitions },
    })));
  }
  if (hasBookActions(current.book)) {
    const code = 'opening-locked';
    return { ok: false, diagnostic: { code, reason: operationMessages[code], path } };
  }
  const replacement = { ...current.book, opening: book.opening };
  return replaceRoute(library, replaceLibraryOpening(current, replacement));
}

/** デッキ名の変更では構築の版を進めず、ルート名の変更では読み取り専用の制限を守る。 */
export function renameLibraryItem(library: Library, { kind, id }: LibraryItem, name: string):
  DecodeResult<Library> {
  if (kind === 'route') {
    const route = openLibraryRoute(library, id);
    if (!route.ok) return route;
    return replaceRoute(library, renameLibraryRoute(route.value, name));
  }
  const current = openLibraryDeck(library, id);
  if (!current.ok) return current;
  const decks = library.decks.map(deck =>
    deck === current.value ? advanceDeck({ ...deck, name }) : deck);
  return { ok: true, value: { ...library, decks } };
}

/** 確認後、デッキを削除するときは構築版とその全ルートも外す。 */
export function removeLibraryItem(library: Library, { kind, id }: LibraryItem,
  isConfirmed: boolean): DecodeResult<Library> {
  if (!isConfirmed) return { ok: true, value: library };
  if (kind === 'route') {
    const route = openLibraryRoute(library, id);
    if (!route.ok) return route;
    return { ok: true, value: deleteLibraryRoute(library, id) };
  }
  const deck = openLibraryDeck(library, id);
  if (!deck.ok) return deck;
  const targets = new Set(library.routes.filter(row => row.book.deck.deckId === id)
    .map(row => row.id));
  // 構築版を読めなくても、見出しが読めるルートなら所属先を特定できる。
  for (const [key, raw] of Object.entries(library.preserved ?? {})) {
    if (readRecordKey(key)?.kind !== 'route') continue;
    const record = decodeRecord(key, raw);
    if (record.ok && record.value.kind === 'route'
      && record.value.value.opening.deck.deckId === id) targets.add(record.value.id);
  }
  const rest = [...targets].reduce(deleteLibraryRoute, library);
  const deckVersionIds = new Map(rest.deckVersionIds);
  for (const version of deckVersionIds.keys()) {
    if (version.deckId === id) deckVersionIds.delete(version);
  }
  const preserved = Object.fromEntries(Object.entries(rest.preserved ?? {}).filter(([key]) => {
    const address = readRecordKey(key);
    return address?.kind !== 'deckVersion' || address.scope !== id;
  }));
  return { ok: true, value: { ...rest, preserved, deckVersionIds,
    decks: rest.decks.filter(row => row !== deck.value),
    deckVersions: rest.deckVersions?.filter(row => row.deckId !== id) } };
}

/** コピー先で ID が長くなる場合も、全記録を書き出せることを確認して取り込む。 */
export function importLibraryRecords(current: LibraryRecords, incoming: LibraryRecords,
  choices?: ImportDecisions): DecodeResult<LibraryRecords> {
  const merged = applyLibraryImport(current, incoming, choices);
  if (!merged.ok) return merged;
  const diagnostic = checkLibrarySize(merged.value);
  return diagnostic ? { ok: false, diagnostic } : merged;
}
