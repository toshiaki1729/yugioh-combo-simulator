import type { CardData, CardDbFile } from './types';
import vocabulary from './vocabulary.json';

const messages = {
  'invalid-card-file': 'cards.ja.json のファイル形式が正しくありません。',
  'invalid-special-summon-list': 'cards.ja.json から特殊召喚モンスター一覧の確認日時または件数を読み取れません。',
  'invalid-card-id': (position: number) =>
    `cards.ja.json の ${position} 件目のカードから CID を読み取れません。`,
  'invalid-card-field': (cid: number, field: string) =>
    `cards.ja.json のカード（CID ${cid}）から「${field}」を読み取れません。`,
  'duplicate-card-id': (cid: number) => `cards.ja.json で CID ${cid} が重複しています。`,
};

type DecodeResult =
  | { ok: true; value: CardDbFile }
  | { ok: false; code: keyof typeof messages; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasWord(table: object, value: unknown): boolean {
  return typeof value === 'string' && Object.hasOwn(table, value);
}

function isWordList(table: object, value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && new Set(value).size === value.length
    && value.every(word => hasWord(table, word));
}

function hasListMetadata(value: unknown): value is NonNullable<CardDbFile['specialSummonList']> {
  return isRecord(value) && isText(value.checkedAt) && Number.isFinite(Date.parse(value.checkedAt))
    && typeof value.count === 'number' && Number.isSafeInteger(value.count) && value.count > 0;
}

function findInvalidField(card: Record<string, unknown>, hasList: boolean): string | undefined {
  if (!isText(card.name)) return 'name';
  if (!Array.isArray(card.kinds) || card.kinds.length !== 1
    || !hasWord(vocabulary.kinds, card.kinds[0])) return 'kinds';
  const [kind] = card.kinds;
  if (card.monsterTypes !== undefined && card.hasCompleteMonsterTypes !== hasList) {
    return 'hasCompleteMonsterTypes';
  }
  for (const [field, value] of Object.entries(card)) {
    if (['konamiId', 'name', 'kinds'].includes(field)) continue;
    if (field === 'kana' && isText(value)) continue;
    if (field === 'property') {
      if (kind === 'spell' && hasWord(vocabulary.spellProperties, value)) continue;
      if (kind === 'trap' && hasWord(vocabulary.trapProperties, value)) continue;
    }
    if (kind !== 'monster') return field;
    if (field === 'monsterTypes' && isWordList(vocabulary.monsterTypes, value)) {
      if (value.includes('special') && (!hasList || value.length === 1)) return field;
      continue;
    }
    if (field === 'hasCompleteMonsterTypes' && card.monsterTypes !== undefined) continue;
    if (field === 'race' && hasWord(vocabulary.races, value)) continue;
    if (field === 'attribute' && hasWord(vocabulary.attributes, value)) continue;
    if (field === 'linkArrows' && isWordList(vocabulary.linkArrows, value)) continue;
    if ((field === 'level' || field === 'rank') && typeof value === 'number'
      && Number.isSafeInteger(value) && value >= 0) continue;
    return field;
  }
}

/** ファイル全体を検査してから、型の付いたカード一覧を返す。 */
export function decodeCardDb(value: unknown): DecodeResult {
  if (!isRecord(value) || value.version !== vocabulary.version || !isText(value.generatedAt)
    || !Number.isFinite(Date.parse(value.generatedAt)) || !Array.isArray(value.cards)) {
    return { ok: false, code: 'invalid-card-file', reason: messages['invalid-card-file'] };
  }
  const ids = new Set<number>();
  const cards: CardData[] = [];
  let specialRowCount = 0;
  const { specialSummonList } = value;
  if (specialSummonList != null && !hasListMetadata(specialSummonList)) {
    const code = 'invalid-special-summon-list';
    return { ok: false, code, reason: messages[code] };
  }
  for (const [index, card] of (value.cards as unknown[]).entries()) {
    if (!isRecord(card) || typeof card.konamiId !== 'number'
      || !Number.isSafeInteger(card.konamiId) || card.konamiId <= 0) {
      return { ok: false, code: 'invalid-card-id', reason: messages['invalid-card-id'](index + 1) };
    }
    const cid = card.konamiId;
    if (ids.has(cid)) {
      return { ok: false, code: 'duplicate-card-id', reason: messages['duplicate-card-id'](cid) };
    }
    const field = findInvalidField(card, specialSummonList != null);
    if (field !== undefined) {
      const code = 'invalid-card-field';
      return { ok: false, code, reason: messages[code](cid, field) };
    }
    ids.add(cid);
    const decoded = card as unknown as CardData;
    if (decoded.monsterTypes?.includes('special')) specialRowCount++;
    cards.push(decoded);
  }
  if (specialSummonList && specialRowCount > specialSummonList.count) {
    const code = 'invalid-special-summon-list';
    return { ok: false, code, reason: messages[code] };
  }
  const file = { version: vocabulary.version, generatedAt: value.generatedAt, cards,
    ...(specialSummonList !== undefined && { specialSummonList }) };
  return { ok: true, value: file };
}
