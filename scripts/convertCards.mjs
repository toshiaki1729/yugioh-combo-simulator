import { createRequire } from 'node:module';

const vocabulary = createRequire(import.meta.url)('../src/carddb/vocabulary.json');
function invertTranslations(table) {
  return new Map(Object.entries(table).map(([output, input]) => [input, output]));
}
const kinds = invertTranslations(vocabulary.kinds);
const races = invertTranslations(vocabulary.races);
const monsterTypes = invertTranslations(vocabulary.monsterTypes);
// 「特殊召喚」の確認には公式の一覧を使う。
monsterTypes.delete(vocabulary.monsterTypes.special);
const attributes = invertTranslations(vocabulary.attributes);
const linkArrows = invertTranslations(vocabulary.linkArrows);
const spellProperties = invertTranslations(vocabulary.spellProperties);
const trapProperties = invertTranslations(vocabulary.trapProperties);

function decodeEntities(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decoded = text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return entities[entity] ?? match;
    const isHex = entity[1].toLowerCase() === 'x';
    const point = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    if (point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return '\uFFFD';
    return String.fromCodePoint(point);
  });
  if (!decoded.includes('\uFFFD')) return decoded.trim();
}

function readName(source, warn) {
  if (typeof source !== 'string') return {};
  const ruby = /<ruby>([^<>]+)<rt>([^<>]*)<\/rt><\/ruby>/gi;
  const base = source.replace(ruby, '$1');
  if (/<\/?[a-z][^>]*>/i.test(base)) return {};
  const name = decodeEntities(base);
  if (base === source) return { name };
  const kana = decodeEntities(source.replace(ruby, '$2'));
  if (!kana || /<rt>\s*<\/rt>/i.test(source)) {
    warn('unreadable-kana');
    return { name };
  }
  return { name, kana };
}

function translateList(source, table) {
  if (!Array.isArray(source) || !source.length) return undefined;
  const translated = source.map(value => table.get(value));
  if (translated.includes(undefined) || new Set(translated).size !== translated.length) {
    return undefined;
  }
  return translated;
}

function readMonsterFacts(raw, card, warn) {
  const line = raw.monster_type_line;
  if (typeof line === 'string' && line.trim()) {
    const [race, ...types] = line.split('/').map(part => part.trim());
    if (races.has(race)) card.race = races.get(race);
    else warn('unknown-race');
    const translated = translateList(types, monsterTypes);
    if (translated) card.monsterTypes = translated;
    else warn('unreadable-monster-types');
  } else warn('unreadable-monster-type-line');
  if (attributes.has(raw.attribute)) card.attribute = attributes.get(raw.attribute);
  else warn('unknown-attribute');

  const isXyz = card.monsterTypes?.includes('xyz');
  const isLink = card.monsterTypes?.includes('link');
  for (const field of ['level', 'rank']) {
    const value = raw[field];
    if (value === undefined) continue;
    const hasConflict = isLink || (field === 'level' && isXyz)
      || (!isXyz && raw.level !== undefined && raw.rank !== undefined);
    if (!hasConflict && Number.isSafeInteger(value) && value >= 0) card[field] = value;
    else warn('unreadable-' + field);
  }
  const hasLinkData = isLink || raw.link_arrows !== undefined;
  if (!hasLinkData && raw.level === undefined && raw.rank === undefined) {
    warn('missing-level-or-rank');
  }
  if (raw.link_arrows !== undefined || isLink) {
    const arrows = translateList(raw.link_arrows, linkArrows);
    if (arrows) card.linkArrows = arrows;
    else warn('unreadable-link-arrows');
  }
}

function readPrinting(raw, stats, warn) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    stats.otherSkips++;
    return;
  }
  const { name, kana } = readName(raw.name?.ja, warn);
  if (!name) {
    stats.skippedWithoutJapaneseName++;
    return;
  }
  if (!Number.isSafeInteger(raw.konami_id) || raw.konami_id <= 0) {
    stats.skippedWithoutCid++;
    return;
  }
  const kind = kinds.get(raw.card_type);
  if (!kind) {
    stats.otherSkips++;
    warn('unknown-card-type');
    return;
  }
  const card = { konamiId: raw.konami_id, name, kinds: [kind] };
  if (kana) card.kana = kana;
  if (kind === 'monster') readMonsterFacts(raw, card, warn);
  else {
    const properties = kind === 'spell' ? spellProperties : trapProperties;
    if (properties.has(raw.property)) card.property = properties.get(raw.property);
    else warn('unknown-property');
  }
  return card;
}

function agreeOnFact(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return left === right;
  return left.length === right.length && left.every(value => right.includes(value));
}

function mergePrintings(printings, warn) {
  const card = { ...printings[0] };
  const fields = new Set(printings.flatMap(printing => Object.keys(printing)));
  for (const field of fields) {
    if (printings.every(printing => agreeOnFact(card[field], printing[field]))) continue;
    delete card[field];
    warn('conflicting-' + field);
  }
  return card;
}

/** 同じ CID の印刷を照合し、確認できた事実だけを CID 順に返す。 */
export function convertCards(rows, generatedAt, list) {
  const groups = new Map();
  const stats = {
    converted: 0, skippedWithoutJapaneseName: 0, skippedWithoutCid: 0,
    otherSkips: 0, warningCounts: {},
  };
  function warn(code) {
    stats.warningCounts[code] = (stats.warningCounts[code] ?? 0) + 1;
  }
  for (const raw of rows) {
    const card = readPrinting(raw, stats, warn);
    if (!card) continue;
    const printings = groups.get(card.konamiId);
    if (printings) printings.push(card);
    else groups.set(card.konamiId, [card]);
  }
  const cards = [];
  const missingRows = new Set(list?.cids);
  const nonMonsters = [];
  for (const printings of groups.values()) {
    const card = printings.length === 1 ? printings[0] : mergePrintings(printings, warn);
    if (!card.name || !card.kinds) {
      stats.otherSkips += printings.length;
      continue;
    }
    const isListed = missingRows.delete(card.konamiId);
    if (isListed && card.kinds[0] !== 'monster') nonMonsters.push(card.konamiId);
    if (card.monsterTypes) {
      if (isListed) card.monsterTypes.push('special');
      card.hasCompleteMonsterTypes = Boolean(list);
    }
    cards.push(card);
  }
  cards.sort((left, right) => left.konamiId - right.konamiId);
  stats.converted = cards.length;
  if (list) stats.ignoredSpecialSummonCids = { missingRows: [...missingRows], nonMonsters };
  const specialSummonList = list ? { checkedAt: list.checkedAt, count: list.cids.length } : null;
  return { file: { version: vocabulary.version, generatedAt, specialSummonList, cards }, stats };
}
