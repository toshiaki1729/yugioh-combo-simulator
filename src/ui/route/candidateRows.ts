import type { Diagnostic, Location } from '../../core';
import type { DraftCandidate, DraftQuestion } from '../../moves';
import { routeScreenMessages as messages } from './routeScreenMessages';
import { questionMessages } from './questionLegends';

/** 画面に出す 1 行。同じ結果になる候補はまとめ、代表の識別子で答える。 */
export interface CandidateRow {
  id: string;
  text: string;
  note: string;
  reason: string;
}

const matchRanks = { matches: 0, informationMissing: 1, doesNotMatch: 2 } as const;
const reservedCodes: readonly string[] = [
  'reserved-hand-choice', 'reserved-hand-cost', 'reserved-summon-material',
];

/** 下書きやコアが受け付けなかった理由。「使わない」の手札は内部 ID を出さない文に置き換える。 */
export function describeDraftReason({ code, reason }: Pick<Diagnostic, 'code' | 'reason'>) {
  return reservedCodes.includes(code) ? messages.reservedHand : reason;
}

/** ゾーンと枠の番号（1 始まり）で、カードの今の場所を示す。 */
export function describePlace(location: Location): string {
  if (location.zone === 'material') return messages.material;
  const zone = messages.zones[location.zone];
  if ('slot' in location) return `${zone} ${location.slot + 1}`;
  if (location.zone === 'extra' || location.zone === 'banished') {
    return location.face === 'up' ? zone : `${zone}・${messages.faces.down}`;
  }
  return zone;
}

function describeCandidate(candidate: DraftCandidate, index: number) {
  const { card, slot, position, face, effect, label } = candidate;
  if (card) return { text: label ?? questionMessages.unnamed, note: describePlace(card.location) };
  if (slot) {
    const zone = messages.zones[slot.zone];
    return { text: 'slot' in slot ? `${zone} ${slot.slot + 1}` : zone, note: '' };
  }
  if (position) {
    const text = position === 'spellTrap' || position === 'pendulum'
      ? messages.faces[face ?? 'down'] : messages.monsterPositions[`${face ?? 'up'}/${position}`];
    return { text: text ?? position, note: '' };
  }
  if (face) return { text: messages.faces[face], note: '' };
  if (effect) {
    return { text: messages.effectOf(label ?? '', candidate.effectLabel ?? effect.printedLabel),
      note: '' };
  }
  if (candidate.number !== undefined) return { text: String(candidate.number), note: '' };
  return { text: label ?? questionMessages.alternative(index + 1), note: '' };
}

// 場のカードは枠ごとに別の答え。場の外で名前・場所・判定が同じなら、どれを選んでも同じ記録になる。
function getGroupKey(candidate: DraftCandidate, text: string, note: string) {
  const location = candidate.card?.location;
  if (!location || 'occurrenceId' in location || location.zone === 'material') return undefined;
  return JSON.stringify([text, note, candidate.match, candidate.diagnostic?.code]);
}

/** 判定が合う候補を先にし、1 つだけ選ぶ問いでは区別できない候補を枚数付きの 1 行にする。 */
export function listCandidateRows(question: DraftQuestion): CandidateRow[] {
  const canGroup = question.maximum === 1;
  const ranked = question.candidates.map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => matchRanks[left.candidate.match ?? 'matches']
      - matchRanks[right.candidate.match ?? 'matches'] || left.index - right.index);
  const rows: (CandidateRow & { count: number; key?: string })[] = [];
  for (const { candidate, index } of ranked) {
    const { text, note } = describeCandidate(candidate, index);
    const key = canGroup ? getGroupKey(candidate, text, note) : undefined;
    const same = key === undefined ? undefined : rows.find(row => row.key === key);
    if (same) {
      same.count++;
      continue;
    }
    const reason = candidate.diagnostic ? describeDraftReason(candidate.diagnostic) : '';
    rows.push({ id: candidate.id, text, note, reason, key, count: 1 });
  }
  return rows.map(({ id, text, note, reason, count }) => ({ id, text, reason,
    note: count > 1 ? `${note}・${messages.copies(count)}` : note }));
}
