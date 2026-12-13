import type { SummonMethod } from '../core';
import { manualMessages } from './manualMessages';

/** 応答の時点・相手の手札・枝の名前に使う表示文。 */
export const forkMessages = {
  card: '相手が発動するカードを選んでください',
  warned: '警戒している誘発',
  defined: '定義のある誘発',
  undecidable: '確かめられない誘発',
  search: '名前で探す',
  manual: '手動処理で記録する',
  manualMonster: 'モンスターの効果を発動する',
  manualCard: '魔法・罠カードを発動する（処理の後に墓地へ送る）',
  manualStay: '魔法・罠カードを発動する（処理の後も場に残る）',
  manualEffect: '魔法・罠の効果を発動する（カードの発動ではない）',
  hand: (name: string) => `相手の手札に「${name}」があると仮定します。`,
  effect: (name: string, label: string | null) => `${name}の${label ? label + 'の' : ''}効果`,
  cardActivation: (name: string) => `${name}の発動`,
  onEffect: (effect: string) => `${effect}の発動に`,
  onAction: (action: string) => `${action}に`,
  summon: (name: string, method: SummonMethod) => `${name}の${manualMessages.methods[method]}後`,
  procedure: '手順の後',
  afterChain: 'チェーンの処理後',
  baseline: '無誘発ルート',
  branch: '枝',
  triggerBranch: (names: string) => `誘発効果の発動順: ${names}`,
  decisionProblems: {
    'decision-unavailable': 'ここでは自分の操作や誘発効果の発動順を選べません。',
    'decision-unchanged': '元の手順とは別の操作を選ぶか、誘発効果の発動順を変えてください。',
    'decision-order-invalid': '同時に発動する自分の誘発効果をすべて、発動順に 1 回ずつ選んでください。',
  },
  branchName: (name: string, timing: string) => `${name}（${timing}）`,
  searchBranch: (name: string) => `別のサーチ先: ${name}`,
  choiceBranch: (description: string) => `別の選択: ${description}`,
  choiceProblems: {
    'choice-only-value': (name: string) => `「${name}」のこの処理では、ほかの選択肢がありません。`,
    'choice-by-opponent': (name: string) => `「${name}」のこの処理では相手が選択したため、ここからは分岐できません。`,
    'choice-unchanged': (name: string) => `「${name}」のこの処理では、元の手順とは別の選択肢を選んでください。`,
    'choice-origin-unavailable': (name: string) => `「${name}」の記録から、選択した時点を再現できません。`,
  },
  choices: { cards: 'カードを選ぶ', targets: '対象を選ぶ', option: '処理を選ぶ',
    declareName: 'カード名を宣言する' },
} as const;
