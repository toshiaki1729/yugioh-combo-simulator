import type { Diagnostic, InstanceId, JudgmentStatus, Location } from '../../core';
import type { DraftCandidate, DraftQuestion, DraftRequest } from '../../moves';
import { describeOptionParts } from './actionWords';
import { editScreenMessages } from './editScreenMessages';
import { isOpponentSide } from './zoneRows';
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
  /** 中身の分からない相手のカード（相手が引いたカード）か。「その他」ではなく「不明なカード」と呼ぶ。 */
  isUnknownOpponent?: (instanceId: InstanceId) => boolean;
  /**
   * 手札の候補のうち、盤面では手札にない個体（不明なドローの後に、手札にあると分かる同名カードの
   * 代表として下書きが並べたデッキの個体）か。
   */
  isHandRepresentative?: (instanceId: InstanceId) => boolean;
}

const matchRanks = { matches: 0, informationMissing: 1, doesNotMatch: 2 } as const;
// 下書きが識別子だけを渡す候補の表示名。
const fixedLabels: Partial<Record<DraftQuestion['kind'], Record<string, string>>> = {
  clauseStatus: questionMessages.clauseStatuses, recipient: questionMessages.players,
};

/**
 * フォームと候補の行に、下書きが返した理由を表示する。情報が足りずに止めた理由には、
 * 判定の語「情報不足」を先に付ける。
 */
export function describeDraftReason({ reason, status }: Pick<Diagnostic, 'code' | 'reason'>
  & { status?: JudgmentStatus }) {
  return status === '情報不足' ? messages.informationMissing(reason) : reason;
}

/** ゾーンと枠の番号（1 始まり）で、カードの今の場所を示す。 */
export function describePlace(location: Location): string {
  if (location.zone === 'material') return messages.material;
  const name = messages.zones[location.zone];
  const zone = isOpponentSide(location) ? messages.opponentZone(name) : name;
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
    // チェーンのリンクは、チェーンの表示と同じ書き方にする（カードの発動は「…の発動」）。
    const name = context.getName(candidate.card?.instanceId) ?? candidate.label ?? '';
    const link = candidate.isCardActivation ? messages.cardActivationLink(name, effect.printedLabel)
      : messages.effectOf(name, effect.printedLabel);
    return messages.chainLink(candidate.number, link);
  }
  if (candidate.grantSource) {
    return messages.grantedFrom(candidate.label ?? '', effect.printedLabel);
  }
  const label = candidate.effectLabel ?? effect.printedLabel;
  // カードの発動かどうかは下書きの印だけで決め、カードの種類からは推し量らない。
  if (candidate.isCardActivation) return messages.cardActivation(candidate.label ?? '', label);
  return messages.effectOf(candidate.label ?? '', label);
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
  context: RowContext): { text: string; note: string; isRepresentative?: boolean } {
  const { card, label, description } = candidate;
  const details = description?.length ? describeOptionParts(description) : '';
  if (candidate.effect) {
    const place = card && candidate.number === undefined ? describePlace(card.location) : '';
    return { text: describeEffect(candidate, context), note: joinNotes(place, details) };
  }
  if (card) {
    const text = context.isUnknownOpponent?.(card.instanceId) ? editScreenMessages.unknownCard
      : label ?? questionMessages.unnamed;
    const place = describePlace(card.location);
    if (card.location.zone === 'hand' && context.isHandRepresentative?.(card.instanceId)) {
      return { text, note: joinNotes(place, questionMessages.drawnCard), isRepresentative: true };
    }
    return { text, note: place };
  }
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

// 1 つだけ選ぶ問いでは、下書きがまとめたデッキの行を使う。複数選ぶ問いでは 1 枚ずつ選べるよう、
// まとめない候補のまま出す。
function readListedCandidates(question: DraftQuestion) {
  return question.maximum === 1 && question.groupedCandidates ? question.groupedCandidates
    : question.candidates;
}

// 下書きがデッキの候補をまとめた問いでは、デッキの行を画面側でまとめ直さない。手札の同名の代表は、
// どれを選んでも同じ記録になるため、1 つだけ選ぶ問いでは 1 行にする。
function canGroupHere(question: DraftQuestion, candidate: DraftCandidate, context: RowContext,
  isRepresentative = false) {
  if (question.maximum !== 1 || !candidate.card) return false;
  if (isRepresentative) return true;
  if (question.groupedCandidates && candidate.card.location.zone === 'deck') return false;
  return context.canGroup || context.isAnonymous?.(candidate.card.instanceId) === true;
}

// 拒否の理由を先に、選べるが確かめられなかった理由を次に出す。
function readCandidateReason({ diagnostic, finding }: DraftCandidate) {
  const reason = diagnostic ?? finding;
  return reason ? describeDraftReason(reason) : '';
}

/**
 * 判定が合う候補を先にし、まとめられる問いでは区別できない候補を枚数付きの 1 行にする。
 * 1 つだけ選ぶ問いでは、名前の分からない枠も、名前・場所・判定が同じなら 1 行にまとめる。
 */
export function listCandidateRows(question: DraftQuestion, context: RowContext): CandidateRow[] {
  const canGroup = context.canGroup && question.maximum === 1;
  const ranked = readListedCandidates(question).map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => matchRanks[left.candidate.match ?? 'matches']
      - matchRanks[right.candidate.match ?? 'matches'] || left.index - right.index);
  const rows: (CandidateRow & { count: number; key?: string })[] = [];
  for (const { candidate, index } of ranked) {
    const { text, note, isRepresentative } = describeCandidate(candidate, index, question.kind,
      context);
    // 代表をまとめた行には枚数を付けない（手札に何枚あるかは代表の数では決まらない）。
    const count = isRepresentative ? 0 : candidate.count ?? 1;
    const key = canGroupHere(question, candidate, context, isRepresentative)
      ? getGroupKey(candidate, text, note) : undefined;
    const same = key === undefined ? undefined : rows.find(row => row.key === key);
    if (same) {
      same.count += count;
      continue;
    }
    rows.push({ id: candidate.id, text, note, reason: readCandidateReason(candidate), key, count,
      zone: candidate.card?.location.zone, isMismatch: candidate.match === 'doesNotMatch' });
  }
  const listed = rows.map(({ count, key, ...row }) => ({ ...row,
    text: count > 1 ? questionMessages.copiesOf(row.text, count) : row.text }));
  return canGroup ? listed : numberCopies(listed);
}

/** 名前の検索で見つかったカードを、下書きの候補にない行として加える。 */
export function listSearchRows(question: DraftQuestion, text: string): CandidateRow[] {
  const listed = new Set(question.candidates.map(candidate => candidate.id));
  return (question.search?.(text) ?? []).filter(candidate => !listed.has(candidate.id))
    .map(candidate => ({ id: candidate.id, text: candidate.label ?? '', note: '', reason: '',
      isMismatch: false }));
}

// 発動するカードを探すゾーンの順。デッキとサイドデッキのカードは候補に出さない。
const sourceZones: readonly Location['zone'][] = ['hand', 'monster', 'extraMonster', 'spellTrap',
  'fieldSpell', 'material', 'graveyard', 'banished', 'extra'];
// ほかのカードを選ぶ問いでは、デッキとサイドデッキを最後に出す。
const cardZones: readonly Location['zone'][] = [...sourceZones, 'deck', 'side'];

/** ゾーンごとに分けて出すときの、ゾーンの順。ここに無いゾーンの候補は出さない。 */
export function listZoneOrder(question: DraftQuestion) {
  return question.kind === 'source' ? sourceZones : cardZones;
}

/**
 * 一覧に実際に出る行。ゾーンごとに分けるときは、条件に合う行のうち出すゾーンの行（名前の行は
 * デッキとして数える）と、条件に合わない行のすべて。
 */
export function listDisplayedRows(question: DraftQuestion, rows: readonly CandidateRow[],
  isByZone: boolean) {
  if (!isByZone) return rows;
  const zones = listZoneOrder(question);
  return rows.filter(row => row.isMismatch || zones.includes(row.zone ?? 'deck'));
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
