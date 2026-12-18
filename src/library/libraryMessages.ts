import type { Diagnostic, RecordPath } from '../core';

/** 取り込みの選択肢と、保存した記録を利用できない理由。 */
export const libraryMessages = {
  present: '保存済み',
  copy: 'コピーとして読み込む',
  skip: '読み込まない',
  'invalid-export': 'ファイルの内容を読み取れません。書き出したファイルを選んでください。',
  'unknown-envelope-version': 'このファイルの保存形式には対応していません。',
  'export-too-large': 'ファイルのサイズが上限を超えています。',
  'record-too-large': '1 件の記録のサイズが上限を超えています。',
  'import-decision-required': '同じ ID の記録をコピーとして読み込むか、読み込まないかを選んでください。',
  'import-parent-skipped': '参照先の環境やデッキも一緒に読み込んでください。',
  'import-copy-invalid': '記録の参照先を書き換えられないため、コピーとして読み込めません。',
  'invalid-record': '保存した記録の形式が正しくないため、読み取れません。',
  'record-id-mismatch': '保存先と記録の ID が一致しません。',
  'deck-unavailable': 'デッキの記録を読み取れないため、このルートを開けません。',
  'version-unavailable': '初手を作成したときのデッキの版を読み取れないため、このルートを開けません。',
  'environment-unavailable': '環境を読み取れないため、このデッキで警戒する誘発を確認できません。',
  'branch-unavailable': '枝の記録を読み取れないため、この版を開けません。',
  'replay-unavailable': '再生用の手順を読み取れないため、この枝を再生できません。',
  'view-unavailable': 'この手順を表示するための記録を読み取れません。',
  'card-unavailable': '保存したカードの定義を読み取れないため、この枝を再生できません。',
} as const;

/** 表示する理由と、該当する記録の位置を返す。 */
export function refuseLibrary(code: keyof typeof libraryMessages, path: RecordPath):
  { ok: false; diagnostic: Diagnostic } {
  return { ok: false, diagnostic: { code, reason: libraryMessages[code], path } };
}
