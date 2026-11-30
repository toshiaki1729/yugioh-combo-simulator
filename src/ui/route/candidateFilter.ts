import type { CandidateRow } from './candidateRows';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** この数より多い候補を出す問いには、候補を絞り込む欄を付ける。 */
export const CANDIDATE_FILTER_THRESHOLD = 12;

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase();
}

function describeRowZone({ zone }: CandidateRow) {
  if (!zone) return '';
  return zone === 'material' ? messages.material : messages.zones[zone];
}

/** 候補が多く、絞り込む欄を付ける問いか。 */
export function canFilterRows(rows: readonly CandidateRow[]) {
  return rows.length > CANDIDATE_FILTER_THRESHOLD;
}

/**
 * 名前・補足・ゾーンに、空白で区切った語をすべて含む行を残す。選んである行は、選んだことが
 * 見えるように常に残す。語が無ければ全部の行を返す。
 */
export function filterCandidateRows(rows: readonly CandidateRow[], text: string,
  selection: readonly string[]): readonly CandidateRow[] {
  const words = normalize(text).split(/\s+/u).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter(row => {
    if (selection.includes(row.id)) return true;
    const haystack = normalize([row.text, row.note, describeRowZone(row)].join(' '));
    return words.every(word => haystack.includes(word));
  });
}
