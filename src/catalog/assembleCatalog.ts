import type { CardData, createCardDb } from '../carddb';
import type { CardAttributes, CardDefinition, Catalog } from '../core';

const messages = {
  'missing-requested-card': (id: number) =>
    `CID ${id} のカードは、カード定義にも cards.ja.json にも見つかりません。`,
  'authored-card-missing-from-data': (card: CardDefinition) =>
    `「${card.name}」（CID ${card.konamiId}）は cards.ja.json に見つからないため、登録済みの定義を使います。`,
  'authored-fact-mismatch': (card: CardDefinition, field: string, defined: string, data: string) =>
    `「${card.name}」（CID ${card.konamiId}）の「${field}」は、`
      + `カード定義では「${defined}」、cards.ja.json では「${data}」です。`,
};

const comparedFields = ['kinds', 'race', 'attribute', 'level', 'rank'] as const;
type Fact = typeof comparedFields[number];
type CatalogNotice = {
  konamiId: number; code: keyof typeof messages; reason: string; field?: Fact;
};
type CardStatus = { source: 'authored' | 'base' | 'missing'; hasEffectDefinitions: boolean };

function checkAuthoredFacts(card: CardDefinition, data: CardData | undefined): CatalogNotice[] {
  const { konamiId, attributes } = card;
  if (!data) {
    const code = 'authored-card-missing-from-data';
    return [{ konamiId, code, reason: messages[code](card) }];
  }
  const diagnostics: CatalogNotice[] = [];
  for (const field of comparedFields) {
    const defined = attributes[field];
    const fact = data[field];
    if (defined === undefined || fact === undefined) continue;
    if (field === 'kinds') {
      if (!attributes.kinds?.length || attributes.kinds.includes(data.kinds[0])) continue;
    } else if (defined === fact) continue;
    const code = 'authored-fact-mismatch';
    diagnostics.push({ konamiId, code, field,
      reason: messages[code](card, field, String(defined), String(fact)) });
  }
  return diagnostics;
}

/** デッキ外で名前を選んだカードにも、登録時と同じ基礎情報を使う。 */
export function createBaseDefinition(
  data: CardData,
  cardDb: Pick<ReturnType<typeof createCardDb>, 'generatedAt' | 'specialSummonList'>,
): CardDefinition {
  const attributes: CardAttributes = { kinds: data.kinds };
  if (data.kinds[0] === 'monster') {
    attributes.hasCompleteMonsterTypes = cardDb.specialSummonList !== null && !!data.monsterTypes;
  }
  if (data.monsterTypes !== undefined) attributes.monsterTypes = data.monsterTypes;
  if (data.race !== undefined) attributes.race = data.race;
  if (data.attribute !== undefined) attributes.attribute = data.attribute;
  if (data.level !== undefined) attributes.level = data.level;
  if (data.rank !== undefined) attributes.rank = data.rank;
  if (data.linkArrows !== undefined) attributes.linkArrows = data.linkArrows;
  const isQuickPlaySpell = data.kinds[0] === 'spell' && data.property === 'quickPlay';
  return {
    konamiId: data.konamiId, name: data.name, aliases: [], revision: cardDb.generatedAt, attributes,
    ...(isQuickPlaySpell ? { isQuickPlaySpell } : {}),
    ...readTrapSubtype(data),
    effects: [], evidenceIds: [],
  };
}

function readTrapSubtype(data?: CardData): Pick<CardDefinition, 'isCounterTrap'> {
  return data?.kinds[0] === 'trap' && data.property !== undefined
    ? { isCounterTrap: data.property === 'counter' } : {};
}

/** デッキ外を参照する効果も使えるよう、登録済みの全定義に必要なカードの基礎情報を足す。 */
export function assembleCatalog(
  konamiIds: readonly number[], cardDb: ReturnType<typeof createCardDb>, authored: Catalog,
) {
  const cards = authored.cards.map(card => {
    if (!card.attributes.kinds?.includes('trap') || card.isCounterTrap !== undefined) return card;
    const subtype = readTrapSubtype(cardDb.getCard(card.konamiId));
    return subtype.isCounterTrap === undefined ? card : { ...card, ...subtype };
  });
  const definitions = new Map(authored.cards.map(card => [card.konamiId, card]));
  const diagnostics = authored.cards.flatMap(card =>
    checkAuthoredFacts(card, cardDb.getCard(card.konamiId)));
  const requested = new Map<number, CardStatus>();
  for (const konamiId of new Set(konamiIds)) {
    const definition = definitions.get(konamiId);
    if (definition) {
      const hasEffectDefinitions = definition.effects.length > 0;
      requested.set(konamiId, { source: 'authored', hasEffectDefinitions });
      continue;
    }
    const data = cardDb.getCard(konamiId);
    if (data) {
      cards.push(createBaseDefinition(data, cardDb));
      requested.set(konamiId, { source: 'base', hasEffectDefinitions: false });
    } else {
      const code = 'missing-requested-card';
      diagnostics.push({ konamiId, code, reason: messages[code](konamiId) });
      requested.set(konamiId, { source: 'missing', hasEffectDefinitions: false });
    }
  }
  return { catalog: { cards, evidence: authored.evidence }, requested, diagnostics };
}
