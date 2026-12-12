import type { InstanceId, NodeId, Player } from '../identifiers';
import type { Diagnostic, JudgmentStatus } from '../judgment/judgment';
import type { CardIdentity, FieldPlacement } from '../state/cards';
import type { GameState } from '../state/gameState';
import { getRecordedOriginals, listUnnamedRecords } from '../state/recordedCards';
import {
  EXTRA_MONSTER_ZONE_COUNT, MAIN_MONSTER_ZONE_COUNT, SPELL_TRAP_ZONE_COUNT,
} from '../state/locations';

const facts: Record<string, string> = {
  zone: 'カードの所在',
  handActivationSource: '手札を離れたカードと発動したカードが同じ 1 枚かどうか',
  side: 'どちらのプレイヤーの側にあるか', face: '表側か裏側か', konamiIds: 'カード名',
  copyUsage: '選んだ個体の使用回数', copyRestriction: '選んだ個体に適用される制約',
  conditionCards: '発動条件に関わるカードの組み合わせ',
  kinds: 'カードの種類', monsterTypes: 'モンスターの種類', hasCompleteMonsterTypes: 'モンスターの種類',
  archetypes: '属するテーマ', race: '種族', attribute: '属性', level: 'レベル', rank: 'ランク',
  linkArrows: 'リンクマーカー', effectSource: '効果の発動元', triggerSource: '誘発のきっかけになったカード',
  declaredName: '宣言したカード名',
};

const attributeNames = new Map([
  ['dark', '闇'], ['light', '光'], ['earth', '地'], ['water', '水'],
  ['fire', '炎'], ['wind', '風'], ['divine', '神'],
]);

/** 自由記述のない仮定でも、属性の名前と値を表示する。 */
export function describeAttribute(key: string,
  value: string | number | boolean | readonly string[]) {
  if (key === 'hasCompleteMonsterTypes') {
    return value ? 'モンスターの種類がすべて判明している' : 'モンスターの種類に未確認のものがあり得る';
  }
  const names = new Map([['spell', '魔法'], ['trap', '罠'], ['monster', 'モンスター']]);
  let text = String(value);
  if (key === 'attribute') text = attributeNames.get(text.toLowerCase()) ?? text;
  else if (Array.isArray(value)) {
    text = value.map(entry => key === 'kinds' ? names.get(entry) ?? entry : entry).join('・');
  }
  const label = key === 'kinds' ? '種類' : facts[key];
  if (!text) return `${label}が指定されていない`;
  if (typeof value === 'number') return `${label}が ${value} である`;
  return `${label}が${/[a-z0-9]/iu.test(text) ? '「' + text + '」' : text}である`;
}

/** 不足している情報を、選んだ個体と一緒に示す。 */
export function describeUnknownFact(card: string, fact: string) {
  return `${card}について、${facts[fact]}を確認できません。`;
}

/** カードを指定した操作の診断。所在不明のときも識別子を本文に出さない。 */
export const operationCardMessages = {
  'negated-card-disposal': (card: string) => `発動が無効になった${card}には、この操作はできません。`,
  'field-entry-record-mismatch': (card: string) => `${card}が場に出たときに記録された永続効果が、当時の定義と一致しません。`,
  'field-entry-missing': (card: string) => `場に出た${card}の永続効果による制約を記録してください。`,
  'restriction-violated': (card: string) => `${card}には現在の制約が適用されています。この操作はできません。`,
  'selector-mismatch': (card: string) => `${card}は効果で指定された選択条件を満たしません。`,
  'declaration-name-replaced': (name: string) => `${name}を宣言してください。`,
  'reserved-summon-material': (card: string) => `初手で「使わない」と指定した${card}は、召喚の素材に使えません。`,
  'reserved-hand-cost': (card: string) => `初手で「使わない」と指定した${card}は、コストに使えません。`,
  'reserved-hand-choice': (card: string) => `初手で「使わない」と指定した${card}は、この手順には使えません。`,
  'replacement-mismatch': (card: string) => `${card}を捨てた後の行き先か表示形式が、根拠に記載された効果と合いません。`,
  'replacement-not-evaluated': (card: string) => `${card}を捨てる際に、墓地へ送る代わりに除外する効果が適用されていたかは自動で判定していません。`,
  'placement-selector-unknown': (card: string) => `${card}が、移動する効果の指定条件を満たすか分かりません。`,
  'card-owner-unknown': (card: string) => `${card}の持ち主が分かりません。`,
  'negation-source-missing': (card: string) => `効果を無効にする${card}が、記録された場所に表側で存在しません。`,
  'observation-invalid': (card: string) => `${card}の候補と公開したカードが合いません。`,
  'observation-missing': (card: string) => `公開した${card}がどの候補だったか分かりません。`,
  'deck-selection-unknown': (card: string) => `選んだ 1 枚（${card}）がデッキに残っているか分かりません。`,
  'hand-selection-unknown': (card: string) => `選んだ 1 枚（${card}）が手札にあるか分かりません。`,
  'hand-choice-origin-unknown': () => 'このカードの選択元が、自分の手札・相手の手札・それ以外のどれか分かりません。',
  'deck-choice-origin-unknown': () => 'このカードをデッキから選んだかどうか分かりません。',
  'instance-not-in-origin': (card: string) => `指定した移動元に${card}がありません。`,
  'field-slot-occupied': (card: string) => `指定したゾーンにはすでに${card}があります。`,
  'field-occurrence-invalid': (card: string) => `${card}が場に出た時点が、この手順の記録と合いません。`,
  'destination-owner-mismatch': (card: string) => `${card}の移動先には、持ち主の領域を指定してください。`,
  'location-unchanged': (card: string) => `${card}の移動元と移動先が同じです。`,
  'normal-summon-exhausted': (card: string) => `通常召喚の回数が残っていないため、${card}を通常召喚・セットできません。`,
  'summon-location-invalid': (card: string) => `${card}の召喚元か召喚先のゾーンが正しくありません。`,
  'summon-position-invalid': (card: string) => `${card}の召喚時の表示形式が正しくありません。`,
  'summon-policy-violated': (card: string) => `${card}はこの方法では特殊召喚できません。`,
  'summon-limit-reached': (card: string) => `${card}は特殊召喚の回数が上限に達しています。`,
  'fusion-materials-mismatch': (card: string) => `選んだ素材では${card}を融合召喚できません。`,
  'summon-link-type-unknown': (card: string) => `${card}がリンクモンスターかどうか不明なため、守備表示で特殊召喚できるか確認できません。`,
  'extra-deck-main-zone-invalid': (card: string) => `${card}はエクストラデッキのモンスターであるため、手札やメインデッキには存在できません。`,
  'summon-material-invalid': (card: string) => `${card}を指定した素材として処理できません。`,
  'material-host-invalid': (card: string) => `素材を重ねる先の${card}が、指定した状態で場にいません。`,
  'material-not-attached': (card: string) => `${card}は、指定したモンスターの素材ではありません。`,
  'material-host-left': (card: string) => `場を離れるモンスターに重なっている${card}の移動先を指定してください。`,
  'pendulum-must-enter-extra': (card: string) => `場を離れる${card}はペンデュラムモンスターのため、エクストラデッキに表側で置きます。`,
  'extra-deck-destination-invalid': (card: string) => `この移動で${card}をエクストラデッキに置くことはできません。`,
  'pendulum-type-unknown': (card: string) => `${card}がペンデュラムモンスターかどうか分かりません。`,
  'pendulum-scale-type-invalid': (card: string) => `${card}はペンデュラムモンスターではないため、ペンデュラムゾーンに置けません。`,
  'replacement-evidence-missing': (card: string) => `${card}を捨てる際に、墓地へ送る代わりに除外する根拠を確認できません。`,
  'monster-treatment-unconfirmed': (card: string) => `${card}をモンスターとして特殊召喚する効果の定義を確認できません。`,
  'side-deck-in-duel': (card: string) => `デュエル中は、${card}をサイドデッキから使うことも、サイドデッキに出し入れすることもできません。`,
  'return-destination-invalid': (card: string) => `${card}の種類と戻す先が合いません。エクストラデッキのモンスターは裏側でエクストラデッキに戻します。`,
  'extra-deck-type-unknown': (card: string) => `${card}がエクストラデッキのモンスターかどうか分かりません。`,
  'move-action-invalid': (card: string) => `${card}の移動元か移動先が、記録された移動の理由と合いません。`,
  'summon-materials-missing': (card: string) => `${card}の召喚方法に必要な素材が不足しています。`,
  'summon-type-invalid': (card: string) => `${card}の種類では指定した召喚方法を使えません。`,
  'summon-type-unknown': (card: string) => `${card}が指定した召喚方法に対応する種類かどうか分かりません。`,
  'material-host-type-invalid': (card: string) => `素材を重ねる先の${card}はエクシーズモンスターではありません。`,
  'material-host-type-unknown': (card: string) => `素材を重ねる先の${card}がエクシーズモンスターかどうか分かりません。`,
};

const messages = {
  ...operationCardMessages,
  'field-entry-unsupported': () => '場に出たときの永続効果を記録しました。この効果の適用は自動で判定していません。',
  'restriction-record-invalid': () => '制約の発生元か適用期間が、この手順の記録と合いません。',
  'selector-fact-unknown': (description: string) => description,
  'layout-history-unknown': () => '候補の組み合わせが多いため、記録に対応するカードを特定できません。',
  'pending-link-missing': () => '無効にする効果は、解決待ちのチェーンにありません。',
  'deck-size-unknown': (deck: string) => `${deck}の残り枚数が分かりません。`,
  'deck-count-invalid': (count: string) => `デッキの残りは ${count} 枚です。取り出す枚数を確認してください。`,
  'shuffle-order-invalid': (deck: string) => `${deck}の中身か順序がシャッフルの記録と合いません。`,
  'deck-outcome-invalid': () => '記録した結果が、デッキの一番上から取り出せるカードと合いません。',
  'result-id-used': () => 'デッキの一番上から取り出した結果が、すでに記録されています。',
  'field-slot-invalid': (description: string) => description,
  'life-point-payment-invalid': (detail: string) => `指定したライフポイントを支払えません（支払額／残りの LP：${detail}）。`,
  'operation-unsupported': () => 'この操作の再生にはまだ対応していません。',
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
  code: keyof typeof messages, detail: string,
  path: Diagnostic['path'] = [], description?: string,
): OperationFailure {
  let status: FailureStatus = 'ルール上不可能';
  if (code.endsWith('-unknown') || code === 'observation-missing') status = '情報不足';
  if (code === 'replacement-evidence-missing' || code === 'monster-treatment-unconfirmed') {
    status = '情報不足';
  }
  if (code === 'restriction-violated' || code === 'selector-mismatch'
    || code === 'summon-policy-violated' || code === 'summon-limit-reached'
    || code === 'fusion-materials-mismatch'
    || code === 'declaration-name-replaced'
    || code === 'reserved-hand-cost' || code === 'reserved-hand-choice'
    || code === 'reserved-summon-material') status = '条件を満たさない';
  if (code === 'operation-unsupported' || code === 'replacement-not-evaluated'
    || code === 'field-entry-unsupported') status = '自動判定未対応';
  const subject = description ?? (code in operationCardMessages ? 'このカード' : detail);
  const reason = messages[code](subject);
  return { ok: false, status, diagnostic: { code, reason, detail, path } };
}

/** 表示文が変わっても、不明だった条件を再判定で照合できるようにする。 */
export function failUnknownFact(id: string, factKey: string, path: Diagnostic['path']) {
  const description = describeUnknownFact('このカード', factKey);
  const failure = failOperation('selector-fact-unknown', id, path, description);
  return { ...failure, diagnostic: { ...failure.diagnostic, factKey } };
}

/** 枚数や所在を確かめるために名前が必要な記録を挙げる。 */
export function unnamedCardsDiagnostic(state: GameState, ids: readonly InstanceId[],
  path: Diagnostic['path'] = [], describeMove?: (nodeId: NodeId) => string | undefined) {
  const remaining = new Set(listUnnamedRecords(state, new Set(ids)));
  const unnamedCardIds = [...remaining];
  const counts = { self: { draw: 0, banishTop: 0 }, opponent: { draw: 0, banishTop: 0 } };
  const knowsOrdinals = !state.history?.some(step => !step.recordsDeckActions);
  const labels: string[] = [];
  for (const { player, kind, results, nodeId } of state.recordedDeckActions ?? []) {
    const number = ++counts[player][kind];
    const action = kind === 'draw' ? 'ドロー' : 'デッキの上からの除外';
    const whose = player === 'opponent' ? '相手の' : '';
    results.forEach((id, index) => {
      if (!id || !remaining.delete(id)) return;
      const card = results.length > 1 ? `の ${index + 1} 枚目` : '';
      const ordinal = knowsOrdinals ? `${whose ? ' ' : ''}${number} 回目の` : '';
      const result = `${whose}${ordinal}${action}${card}`;
      const move = nodeId && describeMove?.(nodeId);
      labels.push(move ? `${move}（${result}）` : result);
    });
  }
  const originals = state.identitySources ?? state.cards;
  const anonymous = new Set([...remaining].filter(id =>
    originals.some(card => card.instanceId === id && card.identity.kind === 'anonymous')));
  const other = anonymous.size ? `「その他」${anonymous.size} 枚` : undefined;
  if (other) labels.push(other);
  const where = labels.length ? `（${labels.join('、')}）` : '';
  const canAssume = !!anonymous.size && state.cards.some(card => card.location.zone === 'deck'
    && getRecordedOriginals(card).some(id => anonymous.has(id)));
  const assumption = canAssume ? 'サーチでデッキの「その他」の名前を仮定できる場合があります。' : '';
  const reason = `カード名が未確定です${where}。名前を指定すると判定できます。${assumption}`;
  return { code: 'unnamed-cards', detail: unnamedCardIds.join('、'), path, reason, unnamedCardIds };
}

/** 今の盤面を指さなくなった結果は、名前を確定する手順まで案内する。 */
export function checkRetiredDeckResults(state: GameState, ids: readonly InstanceId[],
  path: Diagnostic['path'] = []): OperationFailure | undefined {
  const results = state.retiredDeckResults;
  if (!results?.length) return;
  const retired = ids.filter(id => results.includes(id));
  if (retired.length) return { ok: false, status: '情報不足',
    diagnostic: unnamedCardsDiagnostic(state, retired, path) };
}

/** 名前や属性を問う選択では、不明だったカードの記録まで案内する。 */
export function describeUnnamedSelection(state: GameState, card: { instanceId: InstanceId;
  identity: CardIdentity }, failure: OperationFailure | undefined) {
  const printedFacts = ['konamiIds', 'kinds', 'monsterTypes', 'hasCompleteMonsterTypes',
    'archetypes', 'race', 'attribute', 'level', 'rank', 'linkArrows', 'identity'];
  if (card.identity.kind === 'known' || failure?.diagnostic.code !== 'selector-fact-unknown'
    || !printedFacts.includes(failure.diagnostic.factKey ?? '')) return failure;
  const { reason, unnamedCardIds } = unnamedCardsDiagnostic(state, [card.instanceId]);
  return { ...failure, diagnostic: { ...failure.diagnostic,
    reason: failure.diagnostic.reason + reason, unnamedCardIds } };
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
