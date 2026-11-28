import type { Diagnostic, InstanceId, Location } from '../../core';
import type { DraftCandidate, DraftQuestion, DraftRequest } from '../../moves';
import { describeOptionParts } from './actionWords';
import { questionMessages } from './questionMessages';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 画面に出す 1 行。同じ結果になる候補はまとめ、代表の識別子で答える。 */
export interface CandidateRow {
  id: string;
  text: string;
  note: string;
  reason: string;
  /** 候補のカードの今のゾーン。発動するカードを選ぶ問いでは、ゾーンごとに並べる。 */
  zone?: Location['zone'];
  /** 下書きが条件に合わないと判定した候補。選べるが、まとめて後ろに出す。 */
  isMismatch: boolean;
}

/** 候補の文を組み立てるのに使うもの。 */
export interface RowContext {
  /** 同じ結果になる候補を 1 行にまとめるか。手順の入力だけでまとめる。 */
  canGroup: boolean;
  getName: (instanceId: InstanceId | undefined) => string | undefined;
  /** 名前の分からない枠（「その他」・種類だけの枠）の個体か。どれを選んでも同じ記録になる。 */
  isAnonymous?: (instanceId: InstanceId) => boolean;
}

const matchRanks = { matches: 0, informationMissing: 1, doesNotMatch: 2 } as const;
const reservedCodes: readonly string[] = [
  'reserved-hand-choice', 'reserved-hand-cost', 'reserved-summon-material',
];
// 下書きが識別子だけを渡す候補の表示名。
const fixedLabels: Partial<Record<DraftQuestion['kind'], Record<string, string>>> = {
  clauseStatus: questionMessages.clauseStatuses, recipient: questionMessages.players,
};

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

function joinNotes(...notes: string[]) {
  return notes.filter(Boolean).join('・');
}

function describeEffect(candidate: DraftCandidate, context: RowContext) {
  const effect = candidate.effect!;
  if (candidate.number !== undefined) {
    const name = context.getName(candidate.card?.instanceId) ?? candidate.label ?? '';
    return messages.chainLink(candidate.number, messages.effectOf(name, effect.printedLabel));
  }
  if (candidate.grantSource) {
    return messages.grantedFrom(candidate.label ?? '', effect.printedLabel);
  }
  return messages.effectOf(candidate.label ?? '', candidate.effectLabel ?? effect.printedLabel);
}

function describePlacement({ slot, position, face }: DraftCandidate) {
  if (slot) {
    const zone = messages.zones[slot.zone];
    return 'slot' in slot ? `${zone} ${slot.slot + 1}` : zone;
  }
  if (position) {
    const text = position === 'spellTrap' || position === 'pendulum'
      ? messages.faces[face ?? 'down'] : messages.monsterPositions[`${face ?? 'up'}/${position}`];
    return text ?? position;
  }
  if (face) return messages.faces[face];
}

function describeCandidate(candidate: DraftCandidate, index: number, kind: DraftQuestion['kind'],
  context: RowContext) {
  const { card, label, description } = candidate;
  const details = description?.length ? describeOptionParts(description) : '';
  if (candidate.effect) {
    const place = card && candidate.number === undefined ? describePlace(card.location) : '';
    return { text: describeEffect(candidate, context), note: joinNotes(place, details) };
  }
  if (card) return { text: label ?? questionMessages.unnamed, note: describePlace(card.location) };
  const placement = describePlacement(candidate);
  if (placement) return { text: placement, note: '' };
  if (candidate.number !== undefined) return { text: String(candidate.number), note: '' };
  if (candidate.konamiId !== undefined) return { text: label ?? '', note: questionMessages.byName };
  const text = label ?? fixedLabels[kind]?.[candidate.id];
  if (text) return { text, note: details };
  return { text: details || questionMessages.alternative(index + 1), note: '' };
}

// 場のカードは枠ごとに別の答え。場の外で名前・場所・判定が同じなら、どれを選んでも同じ記録になる。
function getGroupKey(candidate: DraftCandidate, text: string, note: string) {
  const location = candidate.card?.location;
  if (!location || 'occurrenceId' in location || location.zone === 'material') return undefined;
  return JSON.stringify([text, note, candidate.match, candidate.diagnostic?.code]);
}

// 名前も場所も同じ候補は、下書きが渡した順に「1 枚目」「2 枚目」と番号を付けて区別する。
function numberCopies(rows: CandidateRow[]) {
  const keyOf = (row: CandidateRow) => JSON.stringify([row.text, row.note]);
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(keyOf(row), (totals.get(keyOf(row)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return rows.map(row => {
    const key = keyOf(row);
    if (totals.get(key)! < 2) return row;
    const number = (seen.get(key) ?? 0) + 1;
    seen.set(key, number);
    return { ...row, note: joinNotes(row.note, questionMessages.copyOrdinal(number)) };
  });
}

/**
 * 判定が合う候補を先にし、まとめられる問いでは区別できない候補を枚数付きの 1 行にする。
 * 1 つだけ選ぶ問いでは、名前の分からない枠も、名前・場所・判定が同じなら 1 行にまとめる。
 */
export function listCandidateRows(question: DraftQuestion, context: RowContext): CandidateRow[] {
  const canGroup = context.canGroup && question.maximum === 1;
  const ranked = question.candidates.map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => matchRanks[left.candidate.match ?? 'matches']
      - matchRanks[right.candidate.match ?? 'matches'] || left.index - right.index);
  const rows: (CandidateRow & { count: number; key?: string })[] = [];
  for (const { candidate, index } of ranked) {
    const { text, note } = describeCandidate(candidate, index, question.kind, context);
    const isAnonymous = question.maximum === 1 && candidate.card !== undefined
      && context.isAnonymous?.(candidate.card.instanceId) === true;
    const key = canGroup || isAnonymous ? getGroupKey(candidate, text, note) : undefined;
    const same = key === undefined ? undefined : rows.find(row => row.key === key);
    if (same) {
      same.count++;
      continue;
    }
    const reason = candidate.diagnostic ? describeDraftReason(candidate.diagnostic) : '';
    rows.push({ id: candidate.id, text, note, reason, key, count: 1,
      zone: candidate.card?.location.zone, isMismatch: candidate.match === 'doesNotMatch' });
  }
  const listed = rows.map(({ count, key, ...row }) => ({ ...row,
    note: count > 1 ? `${row.note}・${messages.copies(count)}` : row.note }));
  return canGroup ? listed : numberCopies(listed);
}

/** 名前の検索で見つかったカードを、下書きの候補にない行として加える。 */
export function listSearchRows(question: DraftQuestion, text: string): CandidateRow[] {
  const listed = new Set(question.candidates.map(candidate => candidate.id));
  return (question.search?.(text) ?? []).filter(candidate => !listed.has(candidate.id))
    .map(candidate => ({ id: candidate.id, text: candidate.label ?? '', note: '', reason: '',
      isMismatch: false }));
}

// カードを選ぶ問いのうち、候補がいくつものゾーンにまたがるものはゾーンごとに分けて出す。
const zoneGroupedKinds: readonly DraftQuestion['kind'][] = ['operand', 'cards', 'targets',
  'materials'];

/**
 * 候補をゾーンの見出しの下に分けて出すか。発動するカードを選ぶ問いは常に分け、カードを選ぶほかの
 * 問いは、条件に合う候補が 2 つ以上のゾーン（名前の行はデッキとして数える）にまたがるときに分ける。
 */
export function shouldGroupByZone(question: DraftQuestion, rows: readonly CandidateRow[],
  phase: DraftRequest['kind']) {
  if (question.kind === 'source') return phase !== 'procedure';
  if (!zoneGroupedKinds.includes(question.kind)) return false;
  const zones = new Set(rows.filter(row => !row.isMismatch).map(row => row.zone ?? 'deck'));
  return zones.size > 1;
}
