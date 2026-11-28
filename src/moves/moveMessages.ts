import type { Diagnostic } from '../core';

/** 手順の操作、確認できた範囲、入力を止めた理由を画面と記録で共有する。 */
export const moveMessages = {
  unknown: '不明なカード',
  unjudged: '自動判定未対応',
  normal: (name: string) => `${name}を通常召喚しました。`,
  monsterSet: (name: string) => `${name}を裏側守備表示でセットしました。`,
  spellTrapSet: (name: string) => `${name}をセットしました。`,
  synchro: (name: string) => `${name}をシンクロ召喚しました。素材の条件は確かめていません。`,
  xyz: (name: string) => `${name}をエクシーズ召喚しました。素材の条件は確かめていません。`,
  link: (name: string) => `${name}をリンク召喚しました。素材の条件は確かめていません。`,
  pass: '両者とも応答しませんでした。',
  checked: {
    normal: 'カードの所在、召喚先の空き、通常召喚の残り回数を確認しました。',
    spellTrapSet: '手札のカードの種類とセット先の空きを確認しました。',
    extra: 'カードと素材の所在、召喚先の空きを確認しました。',
    pass: '応答の機会とパスの順番を確認しました。',
  },
  problems: {
    'empty-route': '手順を 1 つ以上入力してください。',
    'chain-open': 'チェーンを最後まで解決してください。',
    'trigger-pending': '先に、発動順を指定した誘発効果を発動してください。',
    'procedure-source': (name: string) => `${name}の種類または所在が、この手順に合いません。`,
    'set-kind-unknown': (name: string) => `${name}が魔法・罠カードか分かりません。`,
    'material-source': '素材またはリリースするカードは、自分のモンスターゾーンから選んでください。',
    'tribute-count': (name: string) => `${name}のレベルに合う数のモンスターをリリースしてください。`,
    'set-zone': (name: string) => `${name}の種類に合うセット先を選んでください。`,
    'link-position': 'リンクモンスターは攻撃表示で召喚してください。',
  },
} as const;

/** 選んだ手順を組み立てられない場合も、コアと同じ形式で理由を返す。 */
export function refuseMove(code: keyof typeof moveMessages.problems,
  path: Diagnostic['path'], name = '') {
  const message = moveMessages.problems[code];
  const reason = typeof message === 'function' ? message(name) : message;
  return { ok: false, diagnostic: { code, path, reason } } as const;
}
