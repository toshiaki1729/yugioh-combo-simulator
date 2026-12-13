import { createHash } from 'node:crypto';

/** yaml-yugi の取得元。 */
export const cardSource = 'https://dawnbrandbots.github.io/yaml-yugi/cards.json';

const recordedSnapshot = {
  digest: '791667cf60699e88a7893a51019f48e829f9499eff88e96d84d84eb8e0321e47',
  fetchedOn: '2026-11-28',
  effectiveDate: '2026-10-01',
  source: 'https://www.yugioh-card.com/japan/event/limitregulation/?list=202610',
};
const nameLine = /^(?:このカード(?:のカード)?名は(?:ルール上)?|このカードはルール上)「([^」\n]+)」として(も)?扱う。/m;
const limits = { Forbidden: 0, Limited: 1, 'Semi-Limited': 2, 'Not yet released': 0 };
const messages = {
  'rule-name-target-unresolved': (konamiId, name) =>
    `CID ${konamiId} のルール上の名前「${name}」に対応するカードを一意に特定できません。`,
  'conflicting-ocg-limit': konamiId => `CID ${konamiId} の紙の OCG の枚数制限が一致しません。`,
};

function collectNameGroups(rows, cards) {
  const names = new Map();
  for (const card of cards) {
    const ids = names.get(card.name) ?? [];
    ids.push(card.konamiId);
    names.set(card.name, ids);
  }
  const groups = new Map();
  for (const [name, ids] of names) {
    if (ids.length < 2) continue;
    const [nameId, ...otherIds] = ids;
    groups.set(nameId, { nameId, name, samePrintedName: true, aliases: otherIds.map(konamiId => ({
      konamiId, retainsPrintedName: true, passage: name,
      source: `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=${konamiId}&request_locale=ja`,
    })) });
  }
  const runtimeIds = new Set(cards.map(card => card.konamiId));
  for (const raw of rows) {
    const konamiId = raw.konami_id;
    const match = nameLine.exec(raw.text?.ja ?? '');
    if (!match || !runtimeIds.has(konamiId)) continue;
    const [, name, retainsPrintedName] = match;
    const ids = names.get(name);
    if (!ids && retainsPrintedName) continue;
    if (ids?.length !== 1 || ids[0] === konamiId) {
      throw new Error(messages['rule-name-target-unresolved'](konamiId, name));
    }
    const [nameId] = ids;
    const group = groups.get(nameId) ?? { nameId, name, aliases: [] };
    group.aliases.push({ konamiId, retainsPrintedName: Boolean(retainsPrintedName),
      passage: match[0], source: `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=${konamiId}&request_locale=ja` });
    groups.set(nameId, group);
  }
  return [...groups.values()].sort((left, right) => left.nameId - right.nameId)
    .map(group => ({ ...group, aliases: group.aliases.sort(
      (left, right) => left.konamiId - right.konamiId) }));
}

/** 枚数の制限と恒久的なカード名の扱いを、実行時に使うデータとして保存する。 */
export function buildDeckRules(rows, cards, input) {
  const digest = createHash('sha256').update(input).digest('hex');
  const snapshot = digest === recordedSnapshot.digest ? recordedSnapshot : undefined;
  const counts = {};
  const statuses = new Map();
  const runtimeIds = new Set(cards.map(card => card.konamiId));
  for (const raw of rows) {
    const status = raw.limit_regulation?.ocg ?? 'missing';
    counts[status] = (counts[status] ?? 0) + 1;
    if (!runtimeIds.has(raw.konami_id)) continue;
    if (statuses.has(raw.konami_id) && statuses.get(raw.konami_id) !== status) {
      throw new Error(messages['conflicting-ocg-limit'](raw.konami_id));
    }
    statuses.set(raw.konami_id, status);
  }
  const copyLimits = cards.flatMap(({ konamiId }) => {
    const maximum = limits[statuses.get(konamiId)];
    return typeof maximum === 'number' ? [{ konamiId, maximum }] : [];
  });
  return {
    list: `yaml-yugi-ocg-${digest}`,
    listEvidence: { source: cardSource, fetchedOn: snapshot?.fetchedOn ?? null,
      effectiveDate: snapshot?.effectiveDate ?? null, officialSource: snapshot?.source ?? null },
    copyLimits, ruleNameGroups: collectNameGroups(rows, cards), counts,
  };
}
