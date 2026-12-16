import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import type { BranchId, CardDefinition, Catalog } from '../../src/core';
import { createDeckDraft } from '../../src/deck';
import { encodeLibrary, exportLibrary, recordKey, type LibraryRoute } from '../../src/library';
import { createDeckWarningSetting } from '../../src/warnings';
import { valueOf } from '../core/helpers/branchRoute';
import { ash, impermanence } from '../fixtures/trials/trialBook';
import { makeAnnotatedMedius } from './medius';

/** 最初に公開した版で書き出したファイル。公開するまでは、T60 の試験用の書き出しで代用する。 */
export const FROZEN_EXPORT_PATH = path.resolve('test/fixtures/exports/v1-first-deployment.json');

/** 代用の書き出しの目印。公開した版の書き出しに置き換えた後は、代用を作り直さない。 */
export const STAND_IN_VERSION = 'stand-in (T60 test export)';

/** 代用の書き出しに含める、どこからも参照されない読み取れない記録。 */
export const STAND_IN_DAMAGED_KEY = recordKey('environment', 'damaged');

const STAND_IN_DAMAGED_BYTES = ' {"name":"読み取れない環境",\r\n "cardIds": [';
const STAND_IN_TIME = '2026-12-16T00:00:00.000Z';

/** T60 の試験と同じ部品（4 本の枝、目標、メモ、印、着地点を持つメディウスのルート）で作る。 */
export function buildStandInExport(): string {
  // 枝の作成時刻を固定し、作り直しても同じファイルになるようにする。
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(STAND_IN_TIME) });
  try {
    return encodeStandIn();
  } finally {
    vi.useRealTimers();
  }
}

function encodeStandIn() {
  const { book, catalog } = makeAnnotatedMedius();
  const environment = { id: 'md-ranked', name: 'MD ランクマッチ', revision: 1,
    cardIds: [ash, impermanence] };
  const warnings = { ...createDeckWarningSetting(), environmentId: environment.id };
  const records = valueOf(encodeLibrary({
    environments: [environment],
    decks: [{ name: 'メディウスの試験用デッキ', draft: createDeckDraft(book.deck.deckId),
      warnings, revision: '1' }],
    routes: [{ id: 'medius', title: 'メディウスの展開', book, catalog }],
  }));
  return valueOf(exportLibrary({ ...records, [STAND_IN_DAMAGED_KEY]: STAND_IN_DAMAGED_BYTES },
    { exportedAt: STAND_IN_TIME, appVersion: STAND_IN_VERSION }));
}

/** 公開した版の書き出しを上書きしないよう、代用のファイルだけを作り直す。 */
export function writeStandInExport() {
  if (existsSync(FROZEN_EXPORT_PATH)) {
    const current = JSON.parse(readFileSync(FROZEN_EXPORT_PATH, 'utf8')) as { appVersion?: unknown };
    if (current.appVersion !== STAND_IN_VERSION) {
      throw Error('The frozen export is no longer the stand-in; refusing to overwrite it.');
    }
  }
  writeFileSync(FROZEN_EXPORT_PATH, buildStandInExport());
}

// 保存した定義に種類の印が無ければ、カードデータにも種類を足さない（足すと別の事実になる）。
function readProperty(card: CardDefinition): CardData['property'] {
  const kind = card.attributes.kinds?.[0];
  if (kind === 'spell') {
    if (card.isQuickPlaySpell) return 'quickPlay';
    if (card.isFieldSpell !== undefined) return card.isFieldSpell ? 'field' : 'normal';
  }
  if (kind === 'trap' && card.isCounterTrap !== undefined) {
    return card.isCounterTrap ? 'counter' : 'normal';
  }
}

// 試験では生成したカードデータの全体を使わないので、保存時の基礎情報を今のカードデータの代わりにする。
function toCardData(card: CardDefinition): CardData[] {
  const { attributes } = card;
  const kind = attributes.kinds?.[0];
  if (!kind) return [];
  const property = readProperty(card);
  // 保存した基礎情報は、カードデータから作った値なので、同じ語彙に収まる。
  return [<CardData>{
    konamiId: card.konamiId, name: card.name, kinds: [kind],
    ...(attributes.monsterTypes && { monsterTypes: attributes.monsterTypes }),
    ...(attributes.race && { race: attributes.race }),
    ...(attributes.attribute && { attribute: attributes.attribute }),
    ...(attributes.level !== undefined && { level: attributes.level }),
    ...(attributes.rank !== undefined && { rank: attributes.rank }),
    ...(attributes.linkArrows && { linkArrows: attributes.linkArrows }),
    ...(property && { property }),
  }];
}

/** 保存したルートの枝（現在の版）を並べる。 */
export function listBranches(route: LibraryRoute) {
  return Object.keys(route.book.heads) as BranchId[];
}

/** 閲覧画面と同じく、今の登録済みの定義でカタログを組み立てる。 */
export function assembleCurrentCatalog(route: LibraryRoute, authored: Catalog): Catalog {
  const cards = route.catalog.cards.flatMap(toCardData);
  const hasList = route.catalog.cards.some(card => card.attributes.hasCompleteMonsterTypes);
  const cardDb = createCardDb({ version: 1, generatedAt: 'frozen-export-facts',
    specialSummonList: hasList ? { checkedAt: '2026-12-16', count: 0 } : null, cards });
  return assembleCatalog(route.catalog.cards.map(card => card.konamiId), cardDb, authored).catalog;
}
