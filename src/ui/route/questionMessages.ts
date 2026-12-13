import type { MoveReason, SummonMethod } from '../../core';
import type { ProcedureKind } from '../../moves';

/** 手順の元になるカードを選ぶ問いの見出し。 */
export const sourceLegends: Record<ProcedureKind, string> = {
  normal: '手札から通常召喚するモンスターを選んでください',
  monsterSet: '手札からセットするモンスターを選んでください',
  spellTrapSet: '手札からセットする魔法・罠を選んでください',
  synchro: 'エクストラデッキからシンクロ召喚するモンスターを選んでください',
  xyz: 'エクストラデッキからエクシーズ召喚するモンスターを選んでください',
  link: 'エクストラデッキからリンク召喚するモンスターを選んでください',
};

/** 範囲か一つの数を、単位を付けて書く。 */
export function countRange(minimum: number, maximum: number, unit: string) {
  return minimum === maximum ? `${minimum} ${unit}` : `${minimum}〜${maximum} ${unit}`;
}

const moveVerbs: Record<MoveReason, (zone: string) => string> = {
  discard: () => '捨てる', send: () => '墓地へ送る', destroy: () => '破壊する',
  release: () => 'リリースする', material: () => '素材にする', addToHand: () => '手札に加える',
  banish: () => '除外する', return: zone => `${zone}に戻す`, place: zone => `${zone}に置く`,
};

const summonVerbs: Record<SummonMethod, string> = {
  normal: '通常召喚する', special: '特殊召喚する', fusion: '融合召喚する',
  synchro: 'シンクロ召喚する', xyz: 'エクシーズ召喚する', link: 'リンク召喚する',
  pendulum: 'ペンデュラム召喚する', ritual: '儀式召喚する',
};

/**
 * 下書きの問いの見出しと、候補・処理の説明に使う語。問いの種類・処理の種類・ゾーン・数から組み立て、
 * カードごとには書かない。
 */
export const questionMessages = {
  source: sourceLegends,
  activationSource: '効果を発動するカードを選んでください',
  effect: '発動する効果を選んでください',
  tributes: (minimum: number, maximum: number) =>
    `リリースするモンスターを ${countRange(minimum, maximum, '体')}選んでください`,
  materials: (minimum: number, maximum: number) =>
    `素材にするモンスターを ${countRange(minimum, maximum, '体')}選んでください`,
  slotFor: (name: string) => `${name}を置くゾーンを選んでください`,
  slot: 'カードを置くゾーンを選んでください',
  position: '表示形式を選んでください',
  face: '表側か裏側かを選んでください',
  any: (minimum: number, maximum: number) => (maximum === 1
    ? '候補から 1 つ選んでください'
    : `候補から ${countRange(minimum, maximum, '個')}選んでください`),
  unnamed: '名前の分からないカード',
  alternative: (number: number) => `候補 ${number}`,
  cards: (words: { prefix: string; from: string; verb: string; noun: string; count: string }) =>
    `${words.prefix}${words.from}${words.verb}${words.noun}を${words.count}選んでください`,
  cardCount: (minimum: number, maximum: number) =>
    (minimum === 1 && maximum === 1 ? '' : ` ${countRange(minimum, maximum, '枚')}`),
  cost: 'コストとして',
  target: '対象として',
  from: (zones: string) => `${zones}から`,
  nouns: { card: 'カード', monster: 'モンスター', material: '素材' },
  moveVerbs,
  moveByDestination: { graveyard: '墓地へ送る', hand: '手札に加える', banished: '除外する' },
  summonVerbs,
  actionVerbs: { attach: '素材にする', detach: '取り除く', reveal: '公開する',
    negateInstance: '効果を無効にする' },
  draw: (count: number) => `${count} 枚ドローする`,
  /** 手動処理で足した操作の行。どちらのプレイヤーが引くかを先に書く。 */
  drawBy: (player: string, count: number) => `${player}が ${count} 枚ドローする`,
  banishTop: (count: number) => `デッキの上から ${count} 枚除外する`,
  payLifePoints: (amount: number) => `${amount} LP を払う`,
  plainActions: { shuffle: 'デッキをシャッフルする', declareName: 'カード名を宣言する',
    negateActivation: '発動を無効にする', negateEffect: '効果を無効にする',
    checkPresence: 'カードが残っているか確かめる', choose: '処理を選ぶ', restrict: '制約を受ける',
    manual: '手動で処理する' } as Record<string, string>,
  targets: (minimum: number, maximum: number) =>
    `対象にするカードを ${countRange(minimum, maximum, '枚')}選んでください`,
  option: '行う処理を選んでください',
  declareName: '宣言するカード名を選んでください',
  clauseStatus: 'この処理の結果を選んでください',
  clauseStatuses: { apply: '適用した', skip: '適用しなかった', fail: '適用できなかった',
    partial: '一部だけ適用できた' } as Record<string, string>,
  drawMode: { draw: '引いたカードの記録方法を選んでください',
    banishTop: '除外したカードの記録方法を選んでください' },
  drawCard: { draw: '引いたカードを選んでください', banishTop: '除外したカードを選んでください' },
  observedCard: '公開したカードを選んでください',
  partialCards: (minimum: number, maximum: number) =>
    `処理を適用できたカードを ${countRange(minimum, maximum, '枚')}選んでください`,
  host: '素材を重ねるモンスターを選んでください',
  hostFor: (name: string) => `${name}を重ねるモンスターを選んでください`,
  recipient: { reveal: 'カードを見せる相手を選んでください',
    shuffle: 'シャッフルするデッキの持ち主を選んでください', other: 'プレイヤーを選んでください' },
  players: { self: '自分', opponent: '相手' } as Record<string, string>,
  link: 'チェーンから無効にする効果を選んでください',
  windowTiming: '発動するタイミングを選んでください',
  triggerOrder: '発動する誘発効果を順に選んでください',
  triggerHint: '何も選ばなければ、誘発効果は発動しません。',
  triggerRank: (rank: number) => `${rank} 番目`,
  /** 選んだ順に発動したときのチェーン。 */
  triggerChain: (links: readonly string[]) => `この順で発動したときのチェーン: ${links.join('、')}`,
  triggerLink: (number: number, name: string) => `チェーン ${number}: ${name}`,
  auxiliaryEffect: '召喚するカードの条件を確認する場合は、使う定義を選んでください',
  manualClause: '追加する操作を選んでください',
  manualSource: '処理を行うカードを選んでください',
  moveReason: 'カードをどう動かすかを選んでください',
  moveCause: 'コストか、効果の処理かを選んでください',
  summonMethod: '召喚方法を選んでください',
  destination: '移動先を選んでください',
  destinationFor: (name: string) => `${name}の移動先を選んでください`,
  amount: { payLifePoints: '払う LP を入力してください', other: '数を入力してください' },
  manualNotes: '手動処理の説明を入力してください',
  none: '選ばない',
  byName: 'カード名で指定',
  copyOrdinal: (number: number) => `${number} 枚目`,
  /** 行き先を語に含まない処理（破壊など）の選択肢に、行き先を添える。 */
  toDestination: (phrase: string, zone: string) => `${phrase}（${zone}へ）`,
  /**
   * 不明なドローの後で、どの履歴でも手札にあると分かる同名カードの代表の補足。デッキの同名の個体が
   * 代表として並ぶため、手札に何枚もあるようには読ませない。
   */
  drawnCard: '引いたカードのうちの 1 枚',
  /** 区別できない複数枚をまとめた行の名前。 */
  copiesOf: (name: string, count: number) => `${name}（${count} 枚）`,
  mismatched: (count: number) => `条件に合わない候補（${count} 件）`,
  searchLabel: 'カード名で探す',
  noSearchResult: '該当するカードはありません',
  filterLabel: '候補を絞り込む（カード名・ゾーン）',
  filterCount: (shown: number, total: number) => `${total} 件中 ${shown} 件を表示しています`,
  noFilterResult: '絞り込みに合う候補はありません',
  countProblem: (minimum: number, maximum: number) => (maximum === 1
    ? 'どれか 1 つを選んでください。' : `${countRange(minimum, maximum, '個')}選んでください。`),
};
