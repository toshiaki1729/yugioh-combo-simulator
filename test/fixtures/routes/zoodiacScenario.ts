import artmage from '../../../data/catalog/artmage.json';
import zoodiac from '../../../data/catalog/zoodiac.json';
import {
  decodeCatalog, type DeckVersion, type EffectReference, type Evidence,
} from '../../../src/core';
import { valueOf } from '../../core/helpers/branchRoute';
import { context, unconfirmed } from './evidence';

export const catalog = valueOf(decodeCatalog({
  cards: [...artmage.cards, ...zoodiac.cards], evidence: [...artmage.evidence, ...zoodiac.evidence],
}));

export const rat = 12749;
export const ram = 12753;
export const wildbow = 12789;
export const broadbull = 12786;
export const suen = 21780;
export const ogre = 11708;

export const effects = {
  send: { konamiId: rat, effectKey: 'on-normal-summon', revision: '2', domain: 'monster', printedLabel: '①' },
  grant: { konamiId: rat, effectKey: 'granted-summon', revision: '3', domain: 'granted', printedLabel: null },
  wildbow: { konamiId: wildbow, effectKey: 'overlay-procedure', revision: '2', domain: 'procedure', printedLabel: null },
  broadbull: { konamiId: broadbull, effectKey: 'overlay-procedure', revision: '2', domain: 'procedure', printedLabel: null },
  search: { konamiId: broadbull, effectKey: 'search-beast-warrior', revision: '2', domain: 'monster', printedLabel: '②' },
  ogre: { konamiId: ogre, effectKey: 'quick-response', revision: '3', domain: 'monster', printedLabel: '①' },
} as const satisfies Record<string, EffectReference>;

export const deck: DeckVersion = {
  deckId: 'zoodiac-glossary', revision: '1', context, registration: 'partial', mainTotal: 40,
  entries: {
    main: [{ konamiId: rat, copies: 3, certainty: 'exact' }, { konamiId: ram, copies: 1, certainty: 'minimum' },
      { konamiId: suen, copies: 1, certainty: 'minimum' }],
    extra: [{ konamiId: wildbow, copies: 1, certainty: 'minimum' }, { konamiId: broadbull, copies: 1, certainty: 'exact' }],
    side: [],
  },
};

export const historicalPremise = '用語集で検討した当時の MD の構築を想定し、モルモラットを 3 枚、ブルホーンを 1 枚採用します。';
export const revisedDeck: DeckVersion = { ...deck, revision: '2', entries: { ...deck.entries,
  main: deck.entries.main.map(entry => 'konamiId' in entry && entry.konamiId === ram
    ? { ...entry, copies: 2 } : entry) } };
export const ogrePremise = '相手の手札に《幽鬼うさぎ》があると仮定します。';
export const goal = {
  description: '先攻ターン中に絢嵐展開へ接続する。たとえば《スエン》を手札に加えた時点では保留。その効果で次に発動できる《絢嵐たる献詠》を手札に加えれば達成。別経路で《メガラ》の効果から《クローゼア》を特殊召喚できた場合も達成',
  deadline: '先攻ターン中', result: 'unreached',
} as const;

const scenario: Evidence = {
  id: 'zoodiac-glossary-md', kind: 'application', context, capturedOn: '2026-11-23',
  url: '../Combo Mockup/concept/先攻展開の用語集.md',
  premises: [historicalPremise, unconfirmed], isUnconfirmed: true,
  derivedFrom: [...zoodiac.evidence.map(entry => entry.id), 'card-11708', 'supplement-11708',
    'confirm-search', 'shuffle-after-search'],
};

export const evidence = [...catalog.evidence.filter(entry =>
  scenario.derivedFrom.includes(entry.id) || entry.id === 'md-application-11708'), scenario];
