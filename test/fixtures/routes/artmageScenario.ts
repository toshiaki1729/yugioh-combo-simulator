import type { DeckVersion, Evidence, MemoReference } from '../../../src/core';
import { catalog } from '../../core/helpers/artmageScene';
import { context, unconfirmed } from './evidence';

export const medius = 21419, beast = 21423, diactorus = 21443, academy = 21465;
export const graflare = 21421, burnish = 21469, maecenas = 21486, litera = 21422, fineMelt = 21420;
const main = [medius, beast, academy, graflare, burnish, maecenas, litera, fineMelt, 22520];
const extra = [diactorus, 22138];
const entry = (konamiId: number) => ({ konamiId, copies: 1, certainty: 'minimum' as const });
export const spellTrapIndex = main.length;
export const deck: DeckVersion = {
  deckId: 'artmage-doomz', revision: '1', registration: 'partial', context, mainTotal: 40,
  entries: { main: [...main.map(entry), { attributes: { kinds: ['spell', 'trap'] }, copies: 1, certainty: 'minimum' }],
    extra: extra.map(entry), side: [] },
};

const document = '../Combo Mockup/展開ルートメモ/展開ルートメモ_獄神アルトメギア_メディウス1枚＋魔法罠1枚初動.json';
export function memo(...entries: number[]): MemoReference[] {
  return entries.map(entry => ({ document, entry: String(entry), status: 'recorded' }));
}

export const unresolved = [unconfirmed, 'MD での収録・適用リストと、手札誘発の組み合わせは未確認です。',
  '引いたカードの名前と、妨害を使う順番は未指定です。'];

export const scenario: Evidence = {
  id: 'artmage-medius-md', kind: 'application', context, capturedOn: '2026-11-23',
  url: '../Combo Mockup/concept/メディウスと魔法罠の初動判定.md',
  isUnconfirmed: true, premises: unresolved,
  derivedFrom: [...[...main, ...extra].map(id => `md-application-${id}`),
    'qa-191', 'qa-14253', 'qa-24276', 'field-spell-at-resolution', 'shuffle-after-search', 'confirm-search', 'confirm-before-set'],
};
const cited = [...scenario.derivedFrom, 'supplement-16516', ...[...main, ...extra].flatMap(id => [`card-${id}`, `supplement-${id}`])];
export const evidence = [...catalog.evidence.filter(entry => cited.includes(entry.id)), scenario];

export const mediusWindow = { kind: 'window', nodeId: 'node:medius', windowId: 'window:medius' } as const;
