import type { Diagnostic } from '../judgment/judgment';

const messages = {
  'blank-description': '「{path}」に空白以外の文字を入力してください。',
  'permission-source-mismatch': '「{path}」が、手札からの発動を許可したカードの登場記録と一致しません。',
  'option-choice-invalid': '「{path}」には、この時点で参照できる選択項目を指定してください。「{detail}」からは選択肢を特定できません。',
  'clause-prerequisite-invalid': '「{path}」の節「{detail}」は、この効果の先行する節として参照できません。',
  'simultaneous-group-invalid': '「{path}」の同時処理には、節「{detail}」を含め、同じタイミングの節を 2 つ以上指定してください。',
  'future-set-turn': '「{path}」に記録されたセットのターンが現在のターンより後になっています。',
  'invalid-link-window': '「{path}」の応答の機会が、チェーンまたは直前の手順の記録と合いません。',
  'invalid-identity-layout': '「{path}」の個体候補・結果 ID・デッキ順が盤面の枠と一致しません。',
  'invalid-object': '「{path}」には項目名と値の組が必要です。',
  'invalid-array': '「{path}」には配列が必要です。',
  'invalid-string': '「{path}」には文字列が必要です。',
  'invalid-boolean': '「{path}」には真偽値が必要です。',
  'invalid-integer': '「{path}」には {detail} 以上の整数が必要です。',
  'invalid-choice': '「{path}」に指定できる値は「{detail}」です。',
  'invalid-identifier': '「{path}」には「{detail}」で始まる識別子が必要です。',
  'unexpected-field': 'この記録には「{path}」を指定できません。',
  'cyclic-condition': '「{path}」の条件が上位の条件を参照しています。',
  'duplicate-id': '「{path}」の識別子「{detail}」が重複しています。',
  'unsupported-save-version': '「{path}」には対応する保存形式の版「{detail}」が必要です。',
  'copy-limit-exceeded': '「{path}」の登録枚数がカードの上限（{detail} 枚）を超えています。',
  'main-total-mismatch': '「{path}」の合計とメインデッキの登録枚数（{detail} 枚）が矛盾しています。',
  'registration-mismatch': '「{path}」の登録内容が参照先のデッキの版と一致しません。',
  'missing-catalog-card': '「{path}」が参照するカード（CID {detail}）がカタログにありません。',
  'missing-entry': '「{path}」が参照する記録「{detail}」がありません。',
  'node-id-mismatch': '「{path}」の実行用記録と閲覧用記録で手順の識別子が一致しません。',
  'baseline-tip-mismatch': '「{path}」が比較元のルートの先端と一致しません。',
  'parent-cycle': '「{path}」から親の手順をたどると同じ手順に戻ります。',
  'effect-owner-mismatch': '「{path}」がこの効果を持つカードの CID（{detail}）と一致しません。',
  'choice-bounds': '「{path}」の上限が選択枚数の下限（{detail} 枚）を下回っています。',
} as const;

/** 配列の添字も含め、画面に表示する位置と機械用の位置を同時に返す。 */
export function fail(code: keyof typeof messages, path: Diagnostic['path'], detail?: string) {
  const location = path.reduce<string>((name, part) => {
    if (typeof part === 'number') return `${name}[${part}]`;
    return name ? `${name}.${part}` : part;
  }, '') || '$';
  const reason = messages[code].replace(/\{(path|detail)\}/gu, (_, key) =>
    key === 'path' ? location : detail ?? '');
  const diagnostic: Diagnostic = { code, reason, path };
  if (detail !== undefined) diagnostic.detail = detail;
  return { ok: false, diagnostic } as const;
}
