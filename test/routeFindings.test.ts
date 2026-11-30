import { describe, expect, it } from 'vitest';
import type { Landing, LandingCard } from '../src/core';
import type { DraftCandidate, DraftQuestion } from '../src/moves';
import {
  CANDIDATE_FILTER_THRESHOLD, canFilterRows, filterCandidateRows,
} from '../src/ui/route/candidateFilter';
import {
  describeDraftReason, listCandidateRows, listDisplayedRows, type CandidateRow, type RowContext,
} from '../src/ui/route/candidateRows';
import { describeQuestion } from '../src/ui/route/questionLegends';
import { listLandingZones } from '../src/ui/route/zoneRows';
import { catalog, db } from './moves/scene';

// 前回の結合確認で見つかった画面側の点（課題 15）を、純粋な表示の関数で確かめる。

const names = { catalog, getCard: db.getCard };

function extraCard(id: string, face: 'up' | 'down'): LandingCard {
  return { instanceId: `instance:${id}`, identity: { kind: 'known', konamiId: 90101 },
    owner: 'self', displayName: 'リンク', location: { zone: 'extra', player: 'self', face } };
}

function landingOf(cards: readonly LandingCard[], faceDownExtraCount?: number): Landing {
  return { cards, usages: [], declarations: [], restrictions: [], manualNodeIds: [],
    interruptionDetails: [], unresolved: [],
    ...(faceDownExtraCount === undefined ? {} : { faceDownExtraCount }) };
}

function readExtraRows(landing: Landing) {
  const zone = listLandingZones(names, landing).find(view => view.zone === 'extra')!;
  return zone.rows.map(row => [row.name, ...row.notes].join('・'));
}

describe('landing Extra Deck line', () => {
  it('adds the face-down count after the face-up cards', () => {
    const landing = landingOf([extraCard('a', 'up'), extraCard('b', 'up')], 3);
    expect(readExtraRows(landing)).toEqual(['リンク・表側・2 枚', '裏側 3 枚']);
  });

  it('shows only the face-down count when no card is face-up', () => {
    expect(readExtraRows(landingOf([], 2))).toEqual(['裏側 2 枚']);
  });

  it('shows nothing (「なし」 on the screen) only when the recorded count is zero', () => {
    expect(readExtraRows(landingOf([], 0))).toEqual([]);
  });

  it('shows the face-up cards only for an older landing without the count', () => {
    expect(readExtraRows(landingOf([extraCard('a', 'up')]))).toEqual(['リンク・表側']);
  });
});

describe('reason of a stopped draft', () => {
  const reason = '「上級」がデッキに何枚残っているか分かりません。このカードをデッキに登録すると、サーチできます。';

  it('puts the word 情報不足 before the reason and the hint', () => {
    expect(describeDraftReason({ code: 'deck-presence-unknown', reason, status: '情報不足' }))
      .toBe(`情報不足: ${reason}`);
  });

  it('keeps other reasons as the draft wrote them', () => {
    expect(describeDraftReason({ code: 'deck-card-absent', reason, status: '条件を満たさない' }))
      .toBe(reason);
    expect(describeDraftReason({ code: 'draft-answer-invalid', reason })).toBe(reason);
  });
});

const context: RowContext = { canGroup: false, getName: () => undefined };

function deckCandidate(id: string, label: string): DraftCandidate {
  return { id, label, card: { instanceId: `instance:${id}`,
    location: { zone: 'deck', player: 'self' } } };
}

function questionOf(maximum: number, candidates: readonly DraftCandidate[],
  groupedCandidates?: readonly DraftCandidate[]): DraftQuestion {
  return { kind: 'cards', minimum: 1, maximum, candidates,
    ...(groupedCandidates && { groupedCandidates }) };
}

describe('grouped deck rows', () => {
  const members = Array.from({ length: 31 }, (_, index) => deckCandidate(`unknown-${index}`,
    '不明なカード'));
  const named = deckCandidate('named', '下級');
  const grouped = [named, { ...members[0], count: 31,
    memberIds: members.map(row => row.card!.instanceId) }];

  it('shows the draft’s grouped row with its count and answers with the representative', () => {
    const rows = listCandidateRows(questionOf(1, [named, ...members], grouped), context);
    expect(rows.map(row => [row.id, row.text, row.note])).toEqual([['named', '下級', 'デッキ'],
      ['unknown-0', '不明なカード（31 枚）', 'デッキ']]);
  });

  it('keeps every copy selectable when several cards may be chosen', () => {
    const rows = listCandidateRows(questionOf(3, [named, ...members], grouped), context);
    expect(rows).toHaveLength(32);
    expect(rows[1]).toMatchObject({ id: 'unknown-0', text: '不明なカード', note: 'デッキ・1 枚目' });
  });

  it('does not merge deck rows that the draft kept apart', () => {
    const apart = [members[0], members[1]];
    const rows = listCandidateRows(questionOf(1, apart, apart),
      { ...context, isAnonymous: () => true });
    expect(rows.map(row => row.text)).toEqual(['不明なカード', '不明なカード']);
  });

  it('writes the screen’s own grouping in the same form', () => {
    const hand = ['a', 'b', 'c'].map(id => ({ id, label: 'その他', card: { instanceId:
      `instance:${id}` as const, location: { zone: 'hand', player: 'self' } as const } }));
    const rows = listCandidateRows(questionOf(1, hand), { ...context, isAnonymous: () => true });
    expect(rows.map(row => [row.text, row.note])).toEqual([['その他（3 枚）', '手札']]);
  });
});

describe('candidate reasons and link labels', () => {
  it('shows a trigger’s finding as the row reason and keeps the row selectable', () => {
    const finding = { code: 'condition-unknown', reason: '「下級」の条件を確かめられません。',
      path: [] };
    const rows = listCandidateRows({ kind: 'triggerOrder', minimum: 0, maximum: 2,
      candidates: [{ id: 'trigger', label: '下級', finding }] }, context);
    expect(rows).toMatchObject([{ id: 'trigger', reason: finding.reason, isMismatch: false }]);
  });

  it('names a card activation link in the chain the way the chain view does', () => {
    const effect = { konamiId: 90004, effectKey: 'activate', revision: '1', printedLabel: null,
      domain: 'spellTrap' } as const;
    const card = { instanceId: 'instance:field', location: { zone: 'fieldSpell', player: 'self',
      controller: 'self', occurrenceId: 'occurrence:1', face: 'up', position: 'spellTrap' } } as const;
    const question: DraftQuestion = { kind: 'link', minimum: 1, maximum: 1, candidates: [
      { id: 'link-1', effect, card, number: 1, isCardActivation: true,
        label: 'フィールド魔法を発動する' },
      { id: 'link-2', effect: { ...effect, effectKey: 'second', printedLabel: '②' }, card,
        number: 2, label: 'フィールド魔法' }] };
    const rows = listCandidateRows(question, { ...context, getName: () => 'フィールド魔法' });
    expect(rows.map(row => row.text)).toEqual(['チェーン 1: フィールド魔法の発動',
      'チェーン 2: フィールド魔法の②の効果']);
  });
});

describe('legends from the draft', () => {
  it('uses the placement legend the draft wrote', () => {
    const question: DraftQuestion = { kind: 'slot', minimum: 1, maximum: 1, candidates: [],
      legendText: '魔法を置く場所を選んでください' };
    expect(describeQuestion(question, { phase: 'activation', clause: undefined,
      getName: () => '魔法' })).toBe('魔法を置く場所を選んでください');
  });
});

function row(id: string, text: string, note: string, zone?: CandidateRow['zone']): CandidateRow {
  return { id, text, note, reason: '', isMismatch: false, ...(zone && { zone }) };
}

describe('candidate filter', () => {
  const rows = [row('1', '下級', '手札', 'hand'), row('2', 'その他', '手札・1 枚目', 'hand'),
    row('3', 'その他', '手札・2 枚目', 'hand'), row('4', 'その他', 'デッキ・1 枚目', 'deck'),
    row('5', 'リンク', 'エクストラデッキ・裏側', 'extra'), row('6', '素材の下級', '', 'material')];

  it('is offered only above the named threshold', () => {
    const many = Array.from({ length: CANDIDATE_FILTER_THRESHOLD + 1 }, (_, index) =>
      row(String(index), '下級', ''));
    expect(canFilterRows(many.slice(1))).toBe(false);
    expect(canFilterRows(many)).toBe(true);
  });

  it('matches card names and zones, with every word required', () => {
    expect(filterCandidateRows(rows, 'その他', []).map(entry => entry.id)).toEqual(['2', '3', '4']);
    expect(filterCandidateRows(rows, 'その他 デッキ', []).map(entry => entry.id)).toEqual(['4']);
    expect(filterCandidateRows(rows, '素材', []).map(entry => entry.id)).toEqual(['6']);
    expect(filterCandidateRows(rows, 'エクストラ', []).map(entry => entry.id)).toEqual(['5']);
  });

  it('ignores the width of letters and digits and keeps every row for empty text', () => {
    const wide = [row('a', 'ＬＩＮＫ', ''), row('b', 'Link 2', '')];
    expect(filterCandidateRows(wide, 'link', []).map(entry => entry.id)).toEqual(['a', 'b']);
    expect(filterCandidateRows(wide, '２', []).map(entry => entry.id)).toEqual(['b']);
    expect(filterCandidateRows(rows, '  ', [])).toBe(rows);
  });

  it('keeps the selected rows visible', () => {
    expect(filterCandidateRows(rows, 'リンク', ['1']).map(entry => entry.id)).toEqual(['1', '5']);
  });

  it('counts only the rows the list shows when the candidates are listed by zone', () => {
    const source: DraftQuestion = { kind: 'source', minimum: 1, maximum: 1, candidates: [] };
    const listed = [...rows, row('7', '下級', 'デッキ', 'deck'),
      { ...row('8', '罠', 'デッキ', 'deck'), isMismatch: true }];
    expect(listDisplayedRows(source, listed, true).map(entry => entry.id))
      .toEqual(['1', '2', '3', '5', '6', '8']);
    expect(listDisplayedRows(source, listed, false)).toBe(listed);
  });
});
