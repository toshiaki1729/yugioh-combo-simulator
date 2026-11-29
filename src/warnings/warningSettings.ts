import { refuseRecord, type DecodeResult } from '../core';

/** 同じ誘発の一覧を複数のデッキから参照する。 */
export interface WarningEnvironment {
  readonly id: string;
  readonly name: string;
  readonly cardIds: readonly number[];
  readonly revision: number;
}

/** 環境を選び直しても、このデッキで変更した CID を保つ。 */
export interface DeckWarningSetting {
  readonly environmentId: string | null;
  readonly additions: readonly number[];
  readonly removals: readonly number[];
}

const INITIAL_REVISION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function decodeCardIds(value: unknown, field: string): DecodeResult<number[]> {
  if (!Array.isArray(value)) return refuseRecord('invalid-array', [field]);
  const ids = new Set<number>();
  for (const [index, id] of value.entries()) {
    if (!isPositiveInteger(id)) return refuseRecord('invalid-integer', [field, index], '1');
    if (ids.has(id)) return refuseRecord('duplicate-id', [field, index], String(id));
    ids.add(id);
  }
  return { ok: true, value: [...ids] };
}

/** 保存した環境をデッキの設定とは独立に読み込む。 */
export function decodeWarningEnvironment(value: unknown): DecodeResult<WarningEnvironment> {
  if (!isRecord(value)) return refuseRecord('invalid-object', ['environment']);
  if (!hasText(value.id)) return refuseRecord('blank-description', ['id']);
  if (!hasText(value.name)) return refuseRecord('blank-description', ['name']);
  if (!isPositiveInteger(value.revision)) return refuseRecord('invalid-integer', ['revision'], '1');
  const cards = decodeCardIds(value.cardIds, 'cardIds');
  if (!cards.ok) return cards;
  return { ok: true, value: { id: value.id, name: value.name,
    revision: value.revision, cardIds: cards.value } };
}

/** デッキ固有の追加・解除は、読み込み時点の環境を参照せず復元する。 */
export function decodeDeckWarningSetting(value: unknown): DecodeResult<DeckWarningSetting> {
  if (!isRecord(value)) return refuseRecord('invalid-object', ['deckWarnings']);
  const { environmentId } = value;
  if (environmentId !== null && !hasText(environmentId)) {
    return refuseRecord('invalid-string', ['environmentId']);
  }
  const additions = decodeCardIds(value.additions, 'additions');
  if (!additions.ok) return additions;
  const removals = decodeCardIds(value.removals, 'removals');
  if (!removals.ok) return removals;
  const overlap = additions.value.find(id => removals.value.includes(id));
  if (overlap !== undefined) return refuseRecord('duplicate-id', ['removals'], String(overlap));
  const setting = { environmentId, additions: additions.value, removals: removals.value };
  return { ok: true, value: setting };
}

/** 呼び出し元が用意した新しい ID で環境を作る。 */
export function createWarningEnvironment(id: string, name: string) {
  return decodeWarningEnvironment({ id, name, revision: INITIAL_REVISION, cardIds: [] });
}

/** 誘発の一覧を保持したまま、名前が変わったときだけ版を進める。 */
export function renameWarningEnvironment(environment: WarningEnvironment, name: string):
  DecodeResult<WarningEnvironment> {
  if (!hasText(name)) return refuseRecord('blank-description', ['name']);
  const value = environment.name === name ? environment
    : { ...environment, name, revision: environment.revision + 1 };
  return { ok: true, value };
}

/** 警戒する誘発を環境に追加し、または解除する。 */
export function setEnvironmentWarning(environment: WarningEnvironment, konamiId: number,
  isWarned: boolean): DecodeResult<WarningEnvironment> {
  if (!isPositiveInteger(konamiId)) return refuseRecord('invalid-integer', ['konamiId'], '1');
  if (environment.cardIds.includes(konamiId) === isWarned) return { ok: true, value: environment };
  const cardIds = isWarned ? [...environment.cardIds, konamiId]
    : environment.cardIds.filter(id => id !== konamiId);
  return { ok: true, value: { ...environment, cardIds, revision: environment.revision + 1 } };
}

/** 新しいデッキでは環境も個別の変更も選ばれていない。 */
export function createDeckWarningSetting(): DeckWarningSetting {
  return { environmentId: null, additions: [], removals: [] };
}

/** このデッキの変更は、次の環境でもそのまま適用する。 */
export function selectWarningEnvironment(setting: DeckWarningSetting,
  environment: WarningEnvironment | null): DeckWarningSetting {
  return { ...setting, environmentId: environment?.id ?? null };
}

/** 削除する環境を選んでいたデッキだけを「環境なし」に戻す。 */
export function deleteWarningEnvironment(environments: readonly WarningEnvironment[],
  decks: Readonly<Record<string, DeckWarningSetting>>, id: string) {
  const updated = Object.entries(decks).map(([deckId, setting]) => {
    const value = setting.environmentId === id ? selectWarningEnvironment(setting, null) : setting;
    return [deckId, value] as const;
  });
  return { environments: environments.filter(row => row.id !== id),
    decks: Object.fromEntries(updated) };
}

function getEnvironmentCards(setting: DeckWarningSetting,
  environments: readonly WarningEnvironment[]) {
  return environments.find(row => row.id === setting.environmentId)?.cardIds ?? [];
}

/** 環境・追加の順で重複を除き、デッキで解除した CID を外す。 */
export function getEffectiveWarnings(setting: DeckWarningSetting,
  environments: readonly WarningEnvironment[]): number[] {
  const ids = new Set([...getEnvironmentCards(setting, environments), ...setting.additions]);
  for (const id of setting.removals) ids.delete(id);
  return [...ids];
}

/**
 * このデッキでの追加・解除を取り消し、そのカードは環境の設定に従わせる。環境を選び直して効かなく
 * なった追加・解除も、ほかの CID を足さずに消せる。
 */
export function resetDeckWarning(setting: DeckWarningSetting, konamiId: number):
  DeckWarningSetting {
  if (!setting.additions.includes(konamiId) && !setting.removals.includes(konamiId)) return setting;
  return { ...setting, additions: setting.additions.filter(id => id !== konamiId),
    removals: setting.removals.filter(id => id !== konamiId) };
}

/** 指定したカードだけ、環境との差をデッキに記録する。 */
export function setDeckWarning(setting: DeckWarningSetting,
  environments: readonly WarningEnvironment[], konamiId: number, isWarned: boolean):
  DecodeResult<DeckWarningSetting> {
  if (!isPositiveInteger(konamiId)) return refuseRecord('invalid-integer', ['konamiId'], '1');
  const inherited = getEnvironmentCards(setting, environments).includes(konamiId);
  const shouldAdd = isWarned && !inherited;
  const shouldRemove = !isWarned && inherited;
  if (setting.additions.includes(konamiId) === shouldAdd
    && setting.removals.includes(konamiId) === shouldRemove) return { ok: true, value: setting };
  const additions = setting.additions.filter(id => id !== konamiId);
  const removals = setting.removals.filter(id => id !== konamiId);
  if (shouldAdd) additions.push(konamiId);
  if (shouldRemove) removals.push(konamiId);
  return { ok: true, value: { ...setting, additions, removals } };
}
