import path from 'node:path';
import { createCardDb, type CardData } from '../../src/carddb';
import { assembleCatalog } from '../../src/catalog/assembleCatalog';
import type { BranchId, CardDefinition, Catalog } from '../../src/core';
import type { LibraryRoute } from '../../src/library';

/** 最初に公開した版で書き出したファイル。試験用の記録だけを入れた、空のブラウザで作った。 */
export const FROZEN_EXPORT_PATH = path.resolve('test/fixtures/exports/v1-first-deployment.json');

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
