import { matchesRecord, type Catalog, type DeckVersion, type Diagnostic, type NodeId }
  from '../core';
import type { ReplacementOwner } from './catalogCards';
import type { DeckDraft } from '../deck';
import type { RouteBook } from '../moves';
import type { DeckWarningSetting, WarningEnvironment } from '../warnings';

/** ファイル全体の版とは独立して記録を移行する。 */
export const RECORD_VERSION = '1';

/** 訂正後の手順には新しい ID を割り当てるので、同じ手順は更新しない。 */
export const NODE_REVISION = '1';

/** 各値は保存したままの JSON。個々の復号結果から原文を作り直さない。 */
export type LibraryRecords = Readonly<Record<string, string>>;

/** 警戒設定や名前だけを変えたときも、下書きとは別に版を進める。 */
export interface LibraryDeck {
  name: string;
  draft: DeckDraft;
  warnings: DeckWarningSetting;
  revision: string;
}

/** 盤面は保存せず、保存時の定義と正本から再生する。 */
export interface LibraryRoute {
  id: string;
  title: string;
  book: RouteBook;
  catalog: Catalog;
  recovery?: RouteRecovery;
}

/** 編集可能な正本から外した部分も、閲覧と再保存に必要な参照を残す。 */
export interface RouteRecovery {
  replacementOwners: readonly ReplacementOwner[];
  missingHeads: RouteBook['heads'];
  revisionKeys: string[];
  cardIds: number[];
  missingViews: Set<NodeId>;
  missingExecutables: Set<NodeId>;
  blocked: Map<string, Diagnostic>;
}

/** 版を共有するルートが複数あっても構築は一度だけ保存する。 */
export interface Library {
  environments: readonly WarningEnvironment[];
  decks: readonly LibraryDeck[];
  routes: readonly LibraryRoute[];
  deckVersions?: readonly DeckVersion[];
  /** 初手を作った構築版の保存先。下書きの版番号は別のタブでも同じ値になり得る。 */
  deckVersionIds?: ReadonlyMap<DeckVersion, string>;
  preserved?: LibraryRecords;
  /** 一部を読めないときも、変更のない記録を元の項目順と空白で書き出す。 */
  originals?: LibraryRecords;
  /** 読み取り専用のルートを古い編集結果で置き換えないための読み込み時の参照。 */
  lockedRoutes?: ReadonlyMap<string, LibraryRoute>;
}

/** 読めない原文も含めて、次の保存に引き継ぐ。 */
export interface ReadLibrary extends Library {
  problems: Diagnostic[];
  preserved: LibraryRecords;
  deckVersions: DeckVersion[];
}

const kinds = ['environment', 'deck', 'deckVersion', 'route', 'branch', 'node', 'card'] as const;

/** 版や手順の ID は所属先と組にして区別する。 */
export type RecordKind = typeof kinds[number];

/** 区切り文字を含む ID も一意になるよう組をそのまま符号化する。 */
export function recordKey(kind: RecordKind, scope: string, id = scope) {
  return JSON.stringify([kind, scope, id]);
}

/** 構築全体で同じ版を探す。同一内容の保存先が複数あるときは、読み込んだ参照を優先する。 */
export function getDeckVersionId(library: Library, deck: DeckVersion, firstRouteId?: string) {
  const pins = library.deckVersionIds;
  const original = pins?.get(deck);
  if (original !== undefined) return original;
  for (const [version, id] of pins ?? []) {
    if (version.deckId === deck.deckId && version.revision === deck.revision
      && matchesRecord(version, deck)) return id;
  }
  // 保存先を分ける前の記録は、構築版の番号をそのまま使う。
  if (firstRouteId === undefined || library.deckVersions?.some(row => matchesRecord(row, deck))
    || library.routes.some(row => matchesRecord(row.book.deck, deck))) return deck.revision;
  return JSON.stringify([deck.revision, firstRouteId]);
}

/** デッキや環境と同じ ID でも、ルートに属する記録だけを区別する。 */
export function getRecordRoute(key: string) {
  const address = readRecordKey(key);
  if (address && ['route', 'branch', 'node', 'card'].includes(address.kind)) return address.scope;
}

/** 競合の判定とサーバーへの公開では、手順、枝、使用カードをルートと一緒に扱う。 */
export function getScope(key: string) {
  const id = getRecordRoute(key);
  return id === undefined ? key : recordKey('route', id);
}

/** 本文の破損とは独立に、記録の所属先を特定する。 */
export function readRecordKey(key: string) {
  const parts = parseRecordJson(key);
  if (!Array.isArray(parts)) return;
  const [tag, scope, id] = parts;
  const kind = kinds.find(candidate => candidate === tag);
  if (!kind || typeof scope !== 'string' || typeof id !== 'string') return;
  if (recordKey(kind, scope, id) !== key) return;
  if (['environment', 'deck', 'route'].includes(kind) && scope !== id) return;
  return { kind, scope, id };
}

/** 読めない原文は呼び出し元で個別に保持する。 */
export function parseRecordJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

/** 項目の並びが変わっても、読み取れる記録は JSON の値で比較する。 */
export function matchesRecordContent(current: string, incoming: string) {
  if (current === incoming) return true;
  const value = parseRecordJson(current);
  return value !== undefined && matchesRecord(value, parseRecordJson(incoming));
}
