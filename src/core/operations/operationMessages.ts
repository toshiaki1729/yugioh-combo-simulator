import type { Player } from '../identifiers';
import type { Diagnostic, JudgmentStatus } from '../judgment/judgment';
import type { FieldPlacement } from '../state/cards';
import {
  EXTRA_MONSTER_ZONE_COUNT, MAIN_MONSTER_ZONE_COUNT, SPELL_TRAP_ZONE_COUNT,
} from '../state/locations';

const facts: Record<string, string> = {
  side: 'どちらのプレイヤーの側にあるか', face: '表側か裏側か', konamiIds: 'カード名',
  kinds: 'カードの種類', monsterTypes: 'モンスターの種類', hasCompleteMonsterTypes: 'モンスターの種類',
  archetypes: '属するテーマ', race: '種族', attribute: '属性', level: 'レベル', rank: 'ランク',
  linkArrows: 'リンクマーカー', effectSource: '効果の発動元', triggerSource: '誘発のきっかけになったカード',
  declaredName: '宣言したカード名',
};

/** 自由記述のない仮定でも、属性の名前と値を表示する。 */
export function describeAttribute(key: string,
  value: string | number | boolean | readonly string[]) {
  const names = new Map([['spell', '魔法'], ['trap', '罠'], ['monster', 'モンスター']]);
  let text = String(value);
  if (Array.isArray(value)) {
    text = value.map(entry => key === 'kinds' ? names.get(entry) ?? entry : entry).join('・');
  }
  return `${facts[key]}を「${text}」`;
}

/** 不足している情報を、選んだ個体と一緒に示す。 */
export function describeUnknownFact(id: string, fact: string) {
  return `カード（${id}）について、${facts[fact]}を確認できません。`;
}

const messages = {
  'field-entry-unsupported': (key: string) => `登場時の永続効果「${key}」を記録しました。この効果の適用は自動で判定していません。`,
  'field-entry-record-mismatch': (id: string) => `カード（${id}）の登場時に記録された永続効果が、当時の定義と一致しません。`,
  'field-entry-missing': (id: string) => `場に出たカード（${id}）の永続効果による制約を記録してください。`,
  'restriction-violated': (id: string) => `カード（${id}）には現在の制約が適用されています。この操作はできません。`,
  'restriction-record-invalid': (id: string) => `制約「${id}」の発生元か適用期間が手順の記録と合いません。`,
  'selector-fact-unknown': (description: string) => description,
  'selector-mismatch': (id: string) => `カード（${id}）は効果で指定された選択条件を満たしません。`,
  'reserved-summon-material': (id: string) => `初手で使用しないと指定したカード（${id}）は召喚の素材に使えません。`,
  'reserved-hand-cost': (id: string) => `初手で使用しないと指定したカード（${id}）はコストに使えません。`,
  'reserved-hand-choice': (id: string) => `「使わない」と指定した手札のカード（${id}）は、この手順には使えません。`,
  'replacement-mismatch': (id: string) => `カード（${id}）を捨てた後の行き先か表示形式が、根拠に記載された効果と合いません。`,
  'replacement-not-evaluated': (id: string) => `カード（${id}）を捨てる際に、墓地へ送る代わりに除外する効果が適用されていたかは自動で判定していません。`,
  'layout-history-unknown': (id: string) => `候補の組み合わせが多いため、記録（${id}）と個体の対応を確認できません。`,
  'placement-selector-unknown': (id: string) => `カード（${id}）が移動する効果の指定条件を満たすか分かりません。`,
  'card-owner-unknown': (id: string) => `カード（${id}）の持ち主が分かりません。`,
  'pending-link-missing': (id: string) => `無効にするチェーンリンク（${id}）が解決待ちではありません。`,
  'negation-source-missing': (id: string) => `効果を無効にするカード（${id}）が記録された場所に表側で存在しません。`,
  'deck-size-unknown': (deck: string) => `${deck}の残り枚数が分かりません。`,
  'deck-count-invalid': (count: string) => `デッキの残りは ${count} 枚です。取り出す枚数を確認してください。`,
  'shuffle-order-invalid': (deck: string) => `${deck}の中身か順序がシャッフルの記録と合いません。`,
  'deck-outcome-invalid': (id: string) => `デッキの一番上から取り出せるカードと記録（${id}）が合いません。`,
  'result-id-used': (id: string) => `抽選結果の識別子（${id}）はすでに使われています。`,
  'observation-invalid': (id: string) => `カード（${id}）の候補と公開した個体が合いません。`,
  'observation-missing': (id: string) => `公開したカード（${id}）がどの候補だったか分かりません。`,
  'instance-not-in-origin': (detail: string) => `指定した移動元にカード（${detail}）がありません。`,
  'field-slot-invalid': (description: string) => description,
  'field-slot-occupied': (detail: string) => `指定したゾーンにはすでにカード（${detail}）があります。`,
  'field-occurrence-invalid': (card: string) => `カード（${card}）が場に出たときの識別子が記録と合いません。`,
  'destination-owner-mismatch': (detail: string) => `カード（${detail}）の移動先は持ち主の領域を指定してください。`,
  'location-unchanged': (detail: string) => `カード（${detail}）の移動元と移動先が同じです。`,
  'normal-summon-exhausted': (detail: string) => `カード（${detail}）を通常召喚する回数が残っていません。`,
  'summon-location-invalid': (detail: string) => `カード（${detail}）の召喚元か召喚先のゾーンが正しくありません。`,
  'summon-material-invalid': (detail: string) => `カード（${detail}）を指定した素材として処理できません。`,
  'life-point-payment-invalid': (detail: string) => `指定したライフポイントを支払えません（支払額／残りの LP：${detail}）。`,
  'material-host-invalid': (detail: string) => `素材を重ねるモンスター（${detail}）が指定した状態で場にいません。`,
  'material-not-attached': (detail: string) => `素材（${detail}）は指定したモンスターに重なっていません。`,
  'material-host-left': (detail: string) => `場を離れるモンスターの素材（${detail}）の移動先を指定してください。`,
  'pendulum-must-enter-extra': (detail: string) => `場を離れるペンデュラムモンスター（${detail}）はエクストラデッキに表側で置きます。`,
  'extra-deck-destination-invalid': (detail: string) => `この移動でカード（${detail}）をエクストラデッキに置くことはできません。`,
  'pendulum-type-unknown': (detail: string) => `カード（${detail}）がペンデュラムモンスターかどうか分かりません。`,
  'pendulum-scale-type-invalid': (card: string) =>
    `カード（${card}）はペンデュラムモンスターではないため、ペンデュラムゾーンに置けません。`,
  'replacement-evidence-missing': (card: string) => `カード（${card}）を捨てる際に、墓地へ送る代わりに除外する根拠を確認できません。`,
  'monster-treatment-unconfirmed': (card: string) => `カード（${card}）をモンスターとして特殊召喚する効果の定義を確認できません。`,
  'operation-unsupported': (detail: string) => `操作「${detail}」の再生にはまだ対応していません。`,
  'side-deck-in-duel': (card: string) => `デュエル中は、カード（${card}）をサイドデッキから使うことも、サイドデッキに出し入れすることもできません。`,
  'return-destination-invalid': (card: string) => `カード（${card}）の種類と戻す先が合いません。エクストラデッキのモンスターは裏側でエクストラデッキに戻します。`,
  'extra-deck-type-unknown': (card: string) => `カード（${card}）がエクストラデッキのモンスターかどうか分かりません。`,
  'move-action-invalid': (card: string) => `カード（${card}）の移動元か移動先が、記録された移動の理由と合いません。`,
  'summon-materials-missing': (card: string) => `カード（${card}）の召喚方法に必要な素材が不足しています。`,
  'summon-type-invalid': (card: string) => `カード（${card}）の種類では指定した召喚方法を使えません。`,
  'summon-type-unknown': (card: string) => `カード（${card}）が指定した召喚方法に対応する種類かどうか分かりません。`,
  'material-host-type-invalid': (card: string) => `重ね先のカード（${card}）はエクシーズモンスターではありません。`,
  'material-host-type-unknown': (card: string) => `重ね先のカード（${card}）がエクシーズモンスターかどうか分かりません。`,
  'duel-ended': () => 'LP が 0 になったため、これ以上操作できません。',
} as const;

type FailureStatus = Extract<JudgmentStatus, '情報不足' | '自動判定未対応' | 'ルール上不可能' | '条件を満たさない'>;

/** 操作を適用できなかった箇所と判定。 */
export interface OperationFailure {
  ok: false;
  status: FailureStatus;
  diagnostic: Diagnostic;
  missingChoiceKey?: string;
}

/** 呼び出し側で、操作内の位置に節や手順の位置を付け足せる。 */
export function failOperation(
  code: keyof typeof messages, detail: string, path: Diagnostic['path'] = [], description = detail,
): OperationFailure {
  let status: FailureStatus = 'ルール上不可能';
  if (code.endsWith('-unknown') || code === 'observation-missing') status = '情報不足';
  if (code === 'replacement-evidence-missing' || code === 'monster-treatment-unconfirmed') {
    status = '情報不足';
  }
  if (code === 'restriction-violated' || code === 'selector-mismatch'
    || code === 'reserved-hand-cost' || code === 'reserved-hand-choice'
    || code === 'reserved-summon-material') status = '条件を満たさない';
  if (code === 'operation-unsupported' || code === 'replacement-not-evaluated'
    || code === 'field-entry-unsupported') status = '自動判定未対応';
  const reason = messages[code](description);
  return { ok: false, status, diagnostic: { code, reason, detail, path } };
}

/** 表示文が変わっても、不明だった条件を再判定で照合できるようにする。 */
export function failUnknownFact(id: string, factKey: string, path: Diagnostic['path']) {
  const description = describeUnknownFact(id, factKey);
  const failure = failOperation('selector-fact-unknown', id, path, description);
  return { ...failure, diagnostic: { ...failure.diagnostic, factKey } };
}

/** 診断の詳細には持ち主の識別子を残し、表示にはプレイヤーが使う呼び方を使う。 */
export function failDeckOperation(
  code: 'deck-size-unknown' | 'shuffle-order-invalid', player: Player,
  path: Diagnostic['path'] = [],
) {
  const decks = { self: '自分のデッキ', opponent: '相手のデッキ' };
  return failOperation(code, player, path, decks[player]);
}

/** 位置の記録は診断の詳細に残し、表示には該当する配置ルールを使う。 */
export function failPlacement(field: FieldPlacement) {
  const zones = { monster: 'メインモンスターゾーン', extraMonster: 'エクストラモンスターゾーン',
    spellTrap: '魔法＆罠ゾーン', fieldSpell: 'フィールドゾーン' } as const;
  const rules = {
    monster: `メインモンスターゾーンは自分から見て左から 1〜${MAIN_MONSTER_ZONE_COUNT} 番目を指定してください。`,
    extraMonster: `エクストラモンスターゾーンは盤面共通の ${EXTRA_MONSTER_ZONE_COUNT} か所から選んでください。`,
    spellTrap: `魔法＆罠ゾーンは自分から見て左から 1〜${SPELL_TRAP_ZONE_COUNT} 番目を指定してください。`,
  };
  let reason;
  if (field.zone === 'fieldSpell' || ('player' in field && field.player !== field.controller)) {
    reason = `${zones[field.zone]}は、そのカードをコントロールするプレイヤーの側を指定してください。`;
  } else if (field.position === 'pendulum') {
    reason = 'ペンデュラムゾーンには、魔法＆罠ゾーンの左端か右端にカードを表側で置きます。';
  } else {
    reason = rules[field.zone];
  }
  return failOperation('field-slot-invalid', JSON.stringify(field), ['to'], reason);
}
