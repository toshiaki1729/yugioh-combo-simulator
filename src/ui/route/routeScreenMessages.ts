import type { FieldPlacement, JudgmentStatus, Location } from '../../core';
import type { ProcedureKind } from '../../moves';
import type { MoveEntry } from './moveFormState';

/** 見出しや場所の説明に名前を出す領域。素材は重ね先のモンスターの下に出す。 */
export type BoardZone = Exclude<Location['zone'], 'material'>;

/** デッキの残りの内訳。src/moves の projectBoard の decks と同じ形。 */
interface DeckCounts {
  total: number | null;
  named: number;
  kindOnly: number;
  other: number;
  unknown: number;
}

const zones: Record<BoardZone, string> = {
  hand: '手札', monster: 'モンスターゾーン', extraMonster: 'エクストラモンスターゾーン',
  spellTrap: '魔法＆罠ゾーン', fieldSpell: 'フィールドゾーン', graveyard: '墓地', banished: '除外',
  extra: 'エクストラデッキ', deck: 'デッキ', side: 'サイドデッキ',
};

/** 展開の入力の画面に出す文言。カード名は盤面と下書きの候補から受け取る。 */
export const routeScreenMessages = {
  heading: '展開の入力',
  boardHeading: '盤面',
  zones,
  /** 相手の領域・場所。盤面の見出しと、候補や操作の場所に使う。 */
  opponentZone: (zone: string) => `相手の${zone}`,
  empty: 'なし',
  notUse: '使わない',
  public: '公開',
  material: '素材',
  slot: (slot: number) => `ゾーン ${slot}`,
  faces: { up: '表側', down: '裏側' } satisfies Record<FieldPlacement['face'], string>,
  monsterPositions: {
    'up/attack': '表側攻撃表示', 'up/defense': '表側守備表示', 'down/defense': '裏側守備表示',
    'down/attack': '裏側攻撃表示',
  } as Record<string, string>,
  pendulumScale: 'ペンデュラムスケール',
  copies: (count: number) => `${count} 枚`,
  /** 着地点のエクストラデッキで、表側のカードの後ろに添える裏側の枚数。 */
  faceDownCount: (count: number) => `裏側 ${count} 枚`,
  deckCount: ({ total, named, kindOnly, other, unknown }: DeckCounts) => (total === null
    ? `残りの枚数は分かりません（名前あり ${named} 枚・種類だけ ${kindOnly} 枚・その他 ${other} 枚）`
    : `残り ${total} 枚（名前あり ${named} 枚・種類だけ ${kindOnly} 枚・その他 ${other} 枚・不明 ${unknown} 枚）`),
  entries: {
    normalOrSet: '通常召喚・セットする', spellTrapSet: '魔法・罠をセットする',
    extraSummon: 'エクストラデッキから召喚する',
    specialProcedure: 'カードに書かれた方法で特殊召喚する', activation: '効果を発動する',
    resolution: 'チェーンを解決する', manual: '手動処理で記録する',
  } satisfies Record<MoveEntry, string>,
  chainActivation: 'チェーンして発動する',
  chainHeading: 'チェーン',
  chainLink: (number: number, effect: string) => `チェーン ${number}: ${effect}`,
  linkStatuses: { resolved: '解決済み', activationNegated: '発動を無効にされました',
    effectNegated: '効果を無効にされました' } as Record<string, string>,
  resolving: (link: string) => `${link}を解決します`,
  processing: (link: string) => `${link}を処理します`,
  cardActivationLink: (name: string, label: string | null | undefined) =>
    (label ? `${name}の発動（${label}の効果）` : `${name}の発動`),
  triggersHeading: '発動を待っている誘発効果',
  grantedFrom: (name: string, label: string | null) =>
    (label ? `${name}から付与された${label}の効果` : `${name}から付与された効果`),
  grantedEffectOf: (name: string) => `${name}に付与された効果`,
  methodLegends: {
    normalOrSet: '通常召喚するか、セットするかを選んでください',
    extraSummon: '召喚方法を選んでください',
  },
  methods: {
    normal: '通常召喚する', monsterSet: '裏側守備表示でセットする', spellTrapSet: 'セットする',
    synchro: 'シンクロ召喚', xyz: 'エクシーズ召喚', link: 'リンク召喚',
  } satisfies Record<ProcedureKind, string>,
  next: '次へ',
  back: '戻る',
  cancel: 'やめる',
  commit: 'この内容で記録する',
  summaryLegend: '記録する内容',
  selectOne: 'どれか 1 つを選んでください。',
  // コアの理由は内部の個体 ID を含むため、「使わない」の手札には画面用の文を出す。
  movesHeading: '手順',
  noMoves: 'まだ手順はありません',
  judgment: (status: JudgmentStatus) => `判定: ${status}`,
  /** 発動に必要な処理を行えないと断ったときに添える、その時点でかかっている制約。 */
  activeRestrictions: (lines: readonly string[]) =>
    `この時点で適用されている制約: ${lines.join('、')}。`,
  /** 記録した手の中で、行われなかった処理とその理由。 */
  skippedClause: (reason: string) => `行われなかった処理: ${reason}`,
  /** 情報が足りずに止めた理由。判定の語を先に出し、理由と案内はそのまま続ける。 */
  informationMissing: (reason: string) => `情報不足: ${reason}`,
  undo: '最後の操作を取り消す',
  recordLanding: '着地点を記録する',
  landingHeading: '着地点',
  manualLanding: '手動処理を含む',
  usagesHeading: '使用回数',
  restrictionsHeading: '制約',
  unresolvedHeading: '未解決の事項',
  effectOf: (name: string, label: string | null | undefined) =>
    (label ? `${name}の${label}の効果` : `${name}の効果`),
  /** 魔法・罠カードの発動。印刷された番号があれば、どの効果の発動かを括弧で添える。 */
  cardActivation: (name: string, label: string | null | undefined) =>
    (label ? `${name}を発動する（${label}の効果）` : `${name}を発動する`),
  usage: (label: string, consumed: number) => `${label}: ${consumed} 回`,
  /** 相手が使った回数に、使った側を添える。 */
  usageOwner: (label: string, player: string) => `${label}（${player}）`,
  /** 制約。同じカードが両者にかける制約を見分けるため、制限を受ける側を括弧で添える。 */
  restriction: (label: string, action: RestrictedAction, player: 'self' | 'opponent') =>
    `${label}による${restrictionActions[action]}（${restrictedPlayers[player]}）`,
  recorded: '手順を記録しました',
  undone: '最後の操作を取り消しました',
  landingRecorded: '着地点を記録しました',
  needsCardData: 'カードデータを読み込めなかったため、展開を入力できません。',
};

/** 制約が制限する操作。target は効果の対象にすること、addToHand は手札に加えること。 */
export type RestrictedAction = 'summon' | 'activate' | 'target' | 'move' | 'addToHand';

const restrictionActions: Record<RestrictedAction, string> = {
  summon: '召喚制限', activate: '効果の発動制限', target: '効果の対象にすることの制限',
  move: 'カードの移動制限', addToHand: '手札に加えることの制限',
};

const restrictedPlayers = { self: '自分が受ける', opponent: '相手が受ける' };
