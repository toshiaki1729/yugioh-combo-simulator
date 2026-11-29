import type { SummonMethod } from '../core';
import { manualMessages } from './manualMessages';

/** 応答の時点・相手の手札・枝の名前に使う表示文。 */
export const forkMessages = {
  card: '相手が発動するカードを選んでください',
  warned: '警戒している誘発',
  defined: '定義のある誘発',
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
  branchName: (name: string, timing: string) => `${name}（${timing}）`,
} as const;
