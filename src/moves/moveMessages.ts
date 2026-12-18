import { routeMessages, type Diagnostic } from '../core';

/** 手順の操作、確認できた範囲、入力を止めた理由を画面と記録で共有する。 */
export const moveMessages = {
  unknown: routeMessages['unknown-card-name'],
  unnamedDeckMove: (number: number, summary: string) => `${number} 手目「${summary}」`,
  landingRecordInvalid: '手順の記録を読み込めないため、着地点を記録できません。',
  unjudged: '自動判定未対応',
  drawMode: { draw: '引いたカードを指定する', banishTop: '除外するカードを指定する',
    unknown: '不明のままにする' },
  grantedEffect: '付与された効果',
  specialProcedureSource: '特殊召喚するモンスターを選んでください',
  placementQuestion: (name: string) => `${name}を置く場所を選んでください`,
  automaticPlacement: (name: string, place: string) =>
    `置ける場所が 1 か所しかないため、${name}を「${place}」に置きます。`,
  cardActivationCandidate: (name: string) => `${name}を発動する`,
  fieldSpellSent: (name: string) => `フィールドゾーンの${name}をルールで墓地へ送りました。`,
  windowTiming: { respond: 'この機会に発動する', pass: '両者がパスした後に発動する' },
  triggerOrder: '発動する誘発効果を順に選んでください',
  otherTriggers: 'ほかのカードの誘発効果も選ぶ',
  auxiliaryEffect: '召喚するカードの条件を確認する場合は、使う定義を選んでください',
  manualClause: 'この効果には自動で処理できない部分があります。手動処理で記録してください。',
  clauseReasons: {
    'addition-prohibited': '現在の制約により、デッキからカードを手札に加えられません。',
    'condition-skipped': '先に選んだ内容または処理結果により、この処理は行いません。',
    'optional-declined': '任意の処理を行わないことを選びました。',
    'clause-failed': 'この処理をすべては適用できませんでした。',
  },
  draftProblems: {
    'draft-answer-invalid': (name: string) => name
      ? `「${name}」の処理では、表示された候補から指定された数だけ選んでください。`
      : '表示された候補から、指定された数だけ選んでください。',
    'draft-no-candidate': (name: string) => name ? `「${name}」の処理に必要な候補が足りません。`
      : 'この操作に必要な候補が足りません。',
    'manual-choice-empty': () => '「何をしたか」を入力してください。',
    'manual-basis-empty': () => '「根拠」を入力してください。',
    'draft-link-missing': () => '解決する効果のリンクが見つかりません。',
    'draft-definition-missing': () => 'この効果の定義が見つかりません。',
    'draft-option-labels': () => '効果の選択肢を区別できません。効果の定義に、それぞれの選択肢の表示名を付けてください。',
  },
  activate: (name: string, label: string | null) =>
    `${name}の${label ? label + 'の' : ''}効果を発動しました。`,
  resolve: (name: string, label: string | null) =>
    `${name}の${label ? label + 'の' : ''}効果を解決しました。`,
  activateCard: (name: string, label: string | null) =>
    `${name}を発動しました${label ? `（${label}の効果）` : ''}。`,
  resolveCard: (name: string, label: string | null) =>
    `${name}の発動を処理しました${label ? `（${label}の効果）` : ''}。`,
  addToHand: (name: string) => `${name}を手札に加えました。`,
  authoredSummon: {
    special: (name: string) => `${name}を特殊召喚しました。`,
    xyz: (name: string) => `${name}をエクシーズ召喚しました。`,
    synchro: (name: string) => `${name}をシンクロ召喚しました。`,
    link: (name: string) => `${name}をリンク召喚しました。`,
  },
  closeChain: 'チェーンの処理が終わりました。',
  negatedCardSent: (name: string) => `発動が無効になった${name}をルールで墓地へ送りました。`,
  deckSlotUnknown: (name: string) => `デッキに「${name}」の枠が残っているか分かりません。`,
  assumeDeckIdentity: '「その他」の 1 枚がこのカードだったと仮定して続ける',
  finishDeckSelection: '選んだ枚数で続ける',
  deckRegistrationHint: 'このカードをデッキに登録すると、サーチできます。',
  normal: (name: string) => `${name}を通常召喚しました。`,
  monsterSet: (name: string) => `${name}を裏側守備表示でセットしました。`,
  spellTrapSet: (name: string) => `${name}をセットしました。`,
  synchro: (name: string) => `${name}をシンクロ召喚しました。素材の条件は確かめていません。`,
  xyz: (name: string) => `${name}をエクシーズ召喚しました。素材の条件は確かめていません。`,
  link: (name: string) => `${name}をリンク召喚しました。素材の条件は確かめていません。`,
  pass: '両者とも応答しませんでした。',
  checked: {
    closeChain: 'リンクの解決と、場に残ったカードの終了時の処理を確認しました。',
    effect: '定義に記録された処理とカードの所在を確認しました。',
    normal: 'カードの所在、召喚先の空き、通常召喚の残り回数を確認しました。',
    spellTrapSet: '手札のカードの種類とセット先の空きを確認しました。',
    extra: 'カードと素材の所在、召喚先の空きを確認しました。',
    pass: '応答の機会とパスの順番を確認しました。',
  },
  problems: {
    'route-edit-unavailable': 'このルートには読み取れない記録があるため、この操作はできません。',
    'archive-unavailable': 'このルートには読み取れない記録があるため、すべての枝をまとめて取得できません。',
    'response-card-data-missing': (name: string) => `「${name}」のカード情報を読み込めないため、発動を記録できません。`,
    'undo-at-fork': '分岐点までの操作は、この枝では取り消せません。直すときは、分岐元の枝で「この操作を直す」を使ってください。',
    'undo-shared-action': 'この操作から分かれた枝があるため、取り消せません。直すときは「この操作を直す」を使ってください。',
    'delete-baseline': '無誘発ルートは削除できません。',
    'trigger-phase-invalid': (name: string) => `「${name}」のこの誘発効果は、現在のフェイズでは発動できません。`,
    'empty-route': '手順を 1 つ以上入力してください。',
    'chain-open': 'チェーンを最後まで解決してください。',
    'trigger-pending': '先に、発動順を指定した誘発効果を発動してください。',
    'procedure-source': (name: string) => `${name || 'このカード'}の種類または所在が、この手順に合いません。`,
    'set-kind-unknown': (name: string) => `${name}が魔法・罠カードか分かりません。`,
    'material-source': (name: string) => `「${name}」は素材またはリリースに使えません。自分のモンスターゾーンのカードを選んでください。`,
    'tribute-count': (name: string) => `${name}のレベルに合う数のモンスターをリリースしてください。`,
    'set-zone': (name: string) => `${name}の種類に合うセット先を選んでください。`,
    'card-activation-face-up': (name: string) => `「${name}」はすでに場に表側表示で存在するため、発動できません。`,
    'link-position': (name: string) => `「${name}」はリンクモンスターのため、攻撃表示で召喚してください。`,
  },
} as const;

/** 選んだ手順を組み立てられない場合も、コアと同じ形式で理由を返す。 */
export function refuseMove(code: keyof typeof moveMessages.problems,
  path: Diagnostic['path'], name = '') {
  const message = moveMessages.problems[code];
  const reason = typeof message === 'function' ? message(name) : message;
  return { ok: false, diagnostic: { code, path, reason } } as const;
}
