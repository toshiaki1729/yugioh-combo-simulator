import { routeMessages } from '../core';

/** 目標の編集、着地点の注記、比較に使う表示文。 */
export const goalMessages = {
  defaults: ['理想', '妥協'], any: 'どれか 1 つ', count: '枚数', mark: 'マスカン候補',
  zones: { field: '場', monster: 'モンスターゾーン', spellTrap: '魔法＆罠ゾーン',
    fieldSpell: 'フィールドゾーン', hand: '手札', graveyard: '墓地', banished: '除外',
    extra: 'エクストラデッキ（表側）' },
  headings: { goals: '目標', interruptions: '妨害の内訳', hand: '手札', followUps: '後続',
    differences: '違う領域', draws: '相手に与えたドロー', assumptions: '仮定' },
  players: { self: '自分', opponent: '相手' },
  reached: (tier: string) => `${tier}に届きました`,
  higher: (tier: string, higher: string) => `${tier}に届きました（${higher}は確かめられません）`,
  unreached: 'どの段階にも届きませんでした',
  undecidable: (reason: string) => `確かめられません（${reason.replace(/。$/u, '')}）`,
  unknownCards: (zone: string) => `${zone}に特定できないカードがあります。`,
  'empty-tier': 'この段階に条件を追加してください。',
  'empty-condition': 'この条件にカードの候補を追加してください。',
  'no-landing': 'この枝の着地点は記録されていません。',
  'comparison-no-landing': '比較元の枝に着地点が記録されていないため、差分を表示できません。',
  'comparison-incomplete': '記録の一部を読み取れないため、読み取れた内容だけを表示しています。',
  'comparison-revision-unavailable': '比較元の枝の版を読み取れないため、差分を表示できません。',
  'comparison-number-unavailable': '以前の版を読み取れないため、比較元の版の番号を確認できません。',
  revisionName: (number: number) => `版 ${number}`,
  'no-opponent-reply': '相手の誘発を記録した枝を選んでください。',
  'branch-stopped': 'この枝の停止を解除してから操作してください。',
  'breakdown-too-long': (limit: number) => `妨害の内訳は ${limit} 文字以内で入力してください。`,
  stopped: routeMessages['stopped-unexplored'],
} as const;
