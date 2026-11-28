import type { Evidence } from '../../core';
import { countRange } from './questionMessages';

/** 手動処理で記録する内容の種類。チェーンを組んでいる間は手順を選べない。 */
export type ManualKind = 'monster' | 'spellTrapCard' | 'spellTrapStay' | 'spellTrapEffect'
  | 'procedure';

/** 手動処理の入力に出す文言。操作の種類と理由の語は、下書きの候補の表示名を使う。 */
export const manualScreenMessages = {
  startLegend: '手動処理で記録する内容を選んでください',
  kinds: {
    monster: 'モンスターの効果を発動する',
    spellTrapCard: '魔法・罠カードを発動する（処理の後に墓地へ送る）',
    spellTrapStay: '魔法・罠カードを発動する（処理の後も場に残る）',
    spellTrapEffect: '魔法・罠の効果を発動する（カードの発動ではない）',
    procedure: 'チェーンを作らない手順として記録する',
  } satisfies Record<ManualKind, string>,
  startNotice: 'カードや効果の発動はチェーンに積まれます。解決したときの操作は「チェーンを解決する」で入力します。',
  labelField: '効果の名前（任意）',
  labelHint: 'チェーンの表示に使います（例: ①）。',
  operationsHeading: '追加した操作',
  previewHeading: '操作した後の盤面',
  playerChoice: '何をしたか',
  evidenceNote: '根拠',
  remainingUnknowns: '残った不明点（任意）',
  unknownsHint: '1 行に 1 つずつ書いてください。',
  evidence: (count: number) => `出典を選ぶ（任意・${count} 件）`,
  evidenceKinds: {
    cardText: 'カードの本文', supplement: '補足', officialQa: '公式 Q&A',
    application: '適用の判断', mdObservation: 'MD での確認',
  } satisfies Record<Evidence['kind'], string>,
  amountField: 'LP',
  amountProblem: (minimum: number, maximum: number) =>
    `${countRange(minimum, maximum, 'の')}整数を入力してください。`,
  cost: 'コスト',
  arrow: (from: string, to: string) => `${from} → ${to}`,
  hostOf: (name: string) => `${name}の素材`,
  expireRestriction: '制約の適用が終わる',
  operation: (verb: string, subject: string, detail: string) =>
    [verb, subject].filter(Boolean).join(': ') + (detail ? `（${detail}）` : ''),
};
