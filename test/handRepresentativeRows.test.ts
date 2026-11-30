import { expect, it } from 'vitest';
import type { InstanceId } from '../src/core';
import type { DraftCandidate, DraftQuestion } from '../src/moves';
import { listCandidateRows } from '../src/ui/route/candidateRows';

// 2 枚の不明なドローで [上級, 上級, 下級] から上級が手札にあると分かるとき、下書きはデッキの上級 2 枚を
// 手札の代表として、ドローの結果 2 枚と並べる（T71）。代表は手札に何枚もあるようには読ませない。
const hand = { zone: 'hand', player: 'self' } as const;
const representatives = ['instance:deck-1', 'instance:deck-2'] as InstanceId[];
const draws = ['instance:draw-one', 'instance:draw-two'] as InstanceId[];
const candidates: DraftCandidate[] = [
  ...representatives.map(id => ({ id, label: '上級', card: { instanceId: id, location: hand } })),
  ...draws.map(id => ({ id, label: '不明なカード', card: { instanceId: id, location: hand },
    match: 'informationMissing' as const })),
];
const context = { getName: () => undefined, canGroup: false,
  isHandRepresentative: (id: InstanceId) => representatives.includes(id) };

function rows(maximum: number) {
  const question: DraftQuestion = { kind: 'cards', minimum: 1, maximum, candidates };
  return listCandidateRows(question, context).map(row => [row.text, row.note]);
}

it('shows guaranteed hand representatives as one drawn card in a single choice', () => {
  expect(rows(1)).toEqual([['上級', '手札・引いたカードのうちの 1 枚'],
    ['不明なカード', '手札・1 枚目'], ['不明なカード', '手札・2 枚目']]);
});

it('keeps each representative selectable in a multiple choice and says it was drawn', () => {
  expect(rows(2)).toEqual([['上級', '手札・引いたカードのうちの 1 枚・1 枚目'],
    ['上級', '手札・引いたカードのうちの 1 枚・2 枚目'],
    ['不明なカード', '手札・1 枚目'], ['不明なカード', '手札・2 枚目']]);
});
