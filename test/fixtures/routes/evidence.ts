import type { Evidence, RulesContext } from '../../../src/core';

export const context = { format: 'MD' } as const satisfies RulesContext;
export const unconfirmed = 'マスターデュエルでの再現は未確認です。';

const database = 'https://www.db.yugioh-card.com/yugiohdb/';
const cardUrl = (cid: number) =>
  `${database}card_search.action?ope=2&request_locale=ja&cid=${cid}`;
const supplementUrl = (cid: number) =>
  `${database}faq_search.action?ope=4&cid=${cid}&request_locale=ja`;
const rulingUrl = `${database}faq_search.action?ope=5&fid=20082&request_locale=ja`;

const capture = {
  capturedOn: '2026-11-23',
  context: { format: 'OCG' },
  premises: [],
  isUnconfirmed: false,
  derivedFrom: [],
} as const;

function citeCard(konamiId: number): Evidence {
  return { ...capture, id: `card-${konamiId}`, kind: 'cardText', url: cardUrl(konamiId) };
}

function citeSupplement(konamiId: number): Evidence {
  return {
    ...capture, id: `supplement-${konamiId}`, kind: 'supplement', url: supplementUrl(konamiId),
  };
}

export const mediusEvidence: readonly Evidence[] = [
  ...[21419, 21423, 12950, 11708].map(citeCard),
  ...[21419, 12950, 11708].map(citeSupplement),
  {
    ...capture, id: 'medius-md', kind: 'application', url: cardUrl(21419), context,
    premises: [unconfirmed], isUnconfirmed: true,
    derivedFrom: ['card-21419', 'card-21423', 'supplement-21419'],
  },
];

export const zoodiacEvidence: readonly Evidence[] = [
  ...[12749, 12786, 12789].map(citeCard),
  { ...capture, id: 'qa-20082', kind: 'officialQa', url: rulingUrl },
  {
    ...capture, id: 'zoodiac-md', kind: 'application', url: rulingUrl, context,
    premises: ['モルモラットを 3 枚、ブルホーンを 1 枚採用する想定です。', unconfirmed],
    isUnconfirmed: true, derivedFrom: ['qa-20082', 'card-12749', 'card-12789', 'card-12786'],
  },
];
