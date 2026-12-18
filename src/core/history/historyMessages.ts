import type { ClauseOutcome, ExecutableNode } from './history';
import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { LinkId, NodeId } from '../identifiers';
import type { Selector } from '../catalog/definitions';
import type { Location } from '../state/cards';
import type { LinkResolution } from './chain';
import type { OperationFailure } from '../operations/operationMessages';
import { responseMessages } from './responseMessages';

const zones: Record<Location['zone'], string> = {
  hand: '手札', deck: 'デッキ', extra: 'エクストラデッキ', side: 'サイドデッキ',
  monster: 'モンスターゾーン', extraMonster: 'エクストラモンスターゾーン', spellTrap: '魔法＆罠ゾーン',
  fieldSpell: 'フィールドゾーン', graveyard: '墓地', banished: '除外', material: 'エクシーズ素材',
};

/** 現行の効果を特定できなくても、記録から分かるカード名を示す。 */
export const rejudgmentMessages = {
  'definition-missing': (name: string) => `この手順で使った「${name}」の効果には、現在の定義がありません。`,
  'definition-ambiguous': (name: string) => `この手順で使った「${name}」の効果には現在の定義が複数あり、再確認に使う定義を特定できません。`,
};

/** 発動元の所在・表示形式が違うときだけ、必要な所在を理由に示す。 */
export const activationConditionMessages = {
  unmet(name: string | undefined, location: Location, selector: Selector | undefined,
    isCard: boolean) {
    const card = name ? `「${name}」` : 'このカード';
    if (selector?.relation === 'effectSource' && (!selector.zones.includes(location.zone)
      || (selector.face && 'face' in location && location.face !== selector.face))) {
      const zone = selector.zones.map(zone => zones[zone]).join('か');
      const faces = { up: '表側表示で', down: '裏側表示で' };
      const face = selector.face ? faces[selector.face] : '';
      return `${card}が${zone}に${face}存在しないため、${isCard ? '' : 'この効果は'}発動できません。`;
    }
    return `発動条件を満たしていないため、${card}${isCard ? 'は' : 'の効果は'}発動できません。`;
  },
  hidden: (zone: string) => `発動条件を確認するには、${zones[zone as Location['zone']]}にあるカードの情報が必要です。`,
  unsupported: () => 'この手順の発動条件は自動で判定していません。',
  unreadSource: (name: string, sourceText: string) =>
    `「${name}」の発動に関わる本文「${sourceText}」は、自動判定に対応していません。`,
};

/** 発動の取り決めで確認した結果を発動元の名前とともに示す。 */
export const activationContractMessages = {
  choiceSequence: '発動の取り決めだけでは、カードを選ぶ時点とそのカードを使う時点の盤面を確認できません。',
  unmet: (name: string) => `「${name}」の発動に必要な処理を行えません。`,
  unsupported: (name: string, reason?: string) => reason
    ? `「${name}」の発動に必要な処理を自動で判定できません。${reason}`
    : `「${name}」の発動に必要な処理を自動で判定できません。`,
  missing: (name: string) => `「${name}」には、発動に必要な処理の判定ルールが登録されていません。`,
  timing: (name: string) => `「${name}」の発動タイミングを自動で判定できません。`,
  requiredTarget: '対象が選ばれていません。条件を満たすカードを対象に選んでください。',
};

/** カード名が分かる場合は、その名前を理由に使う。 */
export const historyCardMessages = {
  'monster-response-forbidden': (card: string) => `${card}の発動にチェーンしてモンスター効果を発動することはできません。`,
  'response-priority-required': (card: string) => `${card}を発動できる順番ではありません。チェーンの処理後は、ターンプレイヤーが先に発動するかどうかを決め、見送った場合にだけ相手が発動できます。`,
  'trap-hand-method-excluded': (card: string) => `${card}はこの時点では手札から発動できません。`,
  'trap-hand-method-unknown': (card: string) => `${card}を手札から発動できるか、カードの定義とこれまでの手順からは確かめられません。`,
  'hand-activation-placement': (card: string) => `手札から${card}を発動するときは、自分の手札から自分の魔法＆罠ゾーンかフィールドゾーンに表側表示で置いてください。`,
  'pendulum-zone-required': (card: string) => `${card}はペンデュラムゾーンで発動してください。`,
  'description-needs-manual': (card: string) => `${card}についてプレイヤーが記述した効果や手順は、手動処理で記録してください。`,
  'description-restriction': (card: string) => `${card}の手動処理では新しい制約を追加できません。`,
  'future-set-turn': (card: string) => `${card}をセットしたターンが現在のターンより後になっています。`,
  'set-slot-invalid': (card: string) => `セットした${card}は、同じゾーンで表側にして発動してください。`,
  'set-turn-invalid': (card: string) => `${card}はセットしたターンには発動できません。`,
  'set-turn-unknown': (card: string) => `${card}をセットしたターンが分かりません。`,
  'grant-source-missing': (card: string) => `${card}に効果を与えたカードを指定してください。`,
  'declaration-repeated': (card: string) => `${card}の名前は、この期間にすでに宣言しています。`,
  'target-occurrence-mismatch': (card: string) => `${card}の所在または場に出た時点が、対象に選んだときの記録と合いません。`,
  'target-occurrence-unknown': (card: string) => `${card}が対象に選ばれてから場に残り続けたかを記録から確認できません。`,
  'assumption-invalid': (card: string) => `${card}の仮定には、既知の情報と両立する属性と出典を指定してください。`,
  'chain-cleanup-unbound': (card: string) => `${card}の移動が、チェーン終了時に必要な移動と合いません。`,
  'chain-cleanup-missing': (card: string) => `チェーン終了時に場を離れる${card}の移動を記録してください。`,
  'history-card-missing': (card: string) => `${card}をこのルートの記録で確認できません。`,
  'source-mismatch': (card: string) => `${card}の所在または発動するプレイヤーが、記録と合いません。`,
  'card-activation-face-up': (card: string) => `${card}はすでに場に表側表示で存在するため、発動できません。`,
  'premise-card-invalid': (card: string) => `前提に追加する${card}の所在と、記録に同じカードがないかを確認してください。`,
};

const messages = {
  ...historyCardMessages,
  'description-processed': () => 'プレイヤーが手動で処理しました。',
  'description-placement': () => '発動する魔法・罠カードを、自分の魔法＆罠ゾーンかフィールドゾーンに表側で置いてください。',
  'permission-condition-unmet': () => 'この手順では、速攻魔法を手札から発動できる条件を満たしていません。',
  'permission-condition-manual': () => 'この手順で速攻魔法を手札から発動できるかは、根拠を確認して手動で記録してください。',
  'permission-zone-unknown': activationConditionMessages.hidden,
  'response-source-invalid': () => 'この手順では応答できません。直前の効果を発動したカードの所在と表示形式を確認してください。',
  'manual-required': () => 'この効果には自動で処理できない部分があります。その部分の結果を手動処理で記録してください。',
  'manual-record-invalid': () => 'この手順の手動処理を確認できません。記録した手順と「何をしたか」「根拠」を確認してください。',
  'manual-clause-mismatch': () => 'この手順で手動処理した部分が、効果の定義と合いません。',
  'turn-end-invalid': () => 'この手順でターンを終了できません。手番と未処理の応答を確認してください。',
  'usage-transition-invalid': () => 'この手順で使用回数を変更できません。使った効果と、回数を数えるタイミングを確認してください。',
  'usage-limit-reached': () => 'この効果は使用回数の上限に達しています。',
  'response-originals-refused': () => responseMessages['response-originals-refused'],
  'definition-pin-mismatch': () => 'この効果の定義の版が、この手順に記録した版と一致しません。',
  'procedure-not-evaluated': () => 'この手順で召喚の条件を満たすかどうかは、自動で判定していません。',
  'binding-complete': () => 'この手順の選択と処理が効果の定義に合っています。',
  'binding-unsupported': () => 'この効果の該当する部分は、自動で判定していません。',
  'definition-missing': () => 'この手順で使う効果の定義の版を確認できません。',
  'definition-ambiguous': () => 'この効果には現行の定義が複数あり、再確認に使う版を特定できません。',
  'clause-unbound': () => '記録された処理が、この効果の定義にありません。',
  'clause-missing': () => 'この効果で必要な処理の結果を記録してください。',
  'clause-repeated': () => 'この効果の同じ処理の結果が重複しています。',
  'clause-choice-invalid': () => 'この手順で選んだ項目かその内容が、効果の定義と合いません。',
  'choice-not-recorded': () => 'この手順を再確認するには、効果の処理で選んだ内容の記録が必要です。',
  'clause-quantity-invalid': () => 'この手順で記録した数が、効果で指定された範囲に収まりません。',
  'clause-operation-invalid': () => 'この手順で記録した操作が、効果で指定された処理と合いません。',
  'effect-timing-invalid': (_detail: string, clauseKey?: string) => clauseKey
    ? 'この手順のフェイズでは、効果の該当する部分を適用できません。'
    : 'この手順では、この効果を発動できません。発動のタイミングを確認してください。',
  'invalid-link-window': () => 'この手順の応答の機会が、チェーンまたは直前の手順の記録と合いません。',
  'pass-actor-invalid': () => 'この手順で最後にパスしたプレイヤーが応答の順番と合いません。',
  'history-prefix-invalid': () => 'この手順は、このルートの直前の手順につながっていません。',
  'history-phase-invalid': () => 'この手順のフェイズが現在の盤面と合いません。',
  'window-mismatch': () => 'この手順で指定した応答の機会が現在の盤面と合いません。',
  'link-mismatch': () => 'この手順の発動記録が現在のチェーンと合いません。',
  'resolution-order-invalid': () => 'この手順では、選んだ効果をまだ解決できません。最後に発動した効果から順に処理してください。',
  'chain-close-invalid': () => 'この手順ではチェーンを終了できません。処理中のチェーンと、未解決の効果を確認してください。',
  'trigger-order-invalid': () => 'この手順は、同時に発動する効果の記録順と合いません。',
  'premise-unsupported': () => 'この手順に記録された前提の再生にはまだ対応していません。',
  'deck-identity-invalid': () => '自分のデッキの指定した「その他」の枠は、このカードと仮定できません。',
  'clause-phase-invalid': () => 'このタイミングでは、効果の該当する部分を処理できません。',
  'clause-outcome-invalid': () => '効果の処理結果と、記録した理由・選択・操作が合いません。',
  'activation-not-evaluated': activationConditionMessages.unsupported,
  'clause-applied': () => '効果の該当する部分を適用しました。',
  'link-activation-negated': () => 'この手順で解決する効果は、発動が無効になりました。',
  'link-effect-negated': () => 'この手順で解決する効果は無効になりました。',
  'instance-effects-negated': () => '発動元のカードの効果が無効のため、この手順では効果を適用しませんでした。',
};

const negations = {
  activationNegated: 'link-activation-negated', effectNegated: 'link-effect-negated',
  instanceNegated: 'instance-effects-negated',
} as const;

/** 保存された無効の理由を、表示文に依存せず現在のリンクと照合する。 */
export function matchesNegationReason(code: string, resolution?: LinkResolution) {
  const recorded = Object.entries(negations).find(([, value]) => value === code);
  if (resolution && resolution !== 'normal') return recorded?.[0] === resolution;
  return !recorded;
}

/** 解決する節のない発動でも、無効になった箇所と理由を表示できる。 */
export function describeNegation(
  resolution: Exclude<LinkResolution, 'normal'>, nodeId: NodeId, linkId: LinkId,
): Diagnostic {
  const code = negations[resolution];
  return { code, nodeId, detail: linkId, path: ['lifecycle', 'linkId'],
    reason: messages[code]() };
}

/** 盤面と記録が合わない位置を、その手順の診断として返す。 */
export function failNode(
  code: keyof typeof messages, nodeId: NodeId,
  path: Diagnostic['path'], detail: string = nodeId, clauseKey?: string, cardSubject = 'このカード',
): OperationFailure {
  let status: OperationFailure['status'] = 'ルール上不可能';
  if (code === 'premise-unsupported' || code === 'binding-unsupported'
    || code === 'manual-required' || code === 'description-needs-manual'
    || code === 'permission-condition-manual') status = '自動判定未対応';
  if (code === 'definition-missing' || code === 'definition-ambiguous'
    || code === 'choice-not-recorded' || code === 'target-occurrence-unknown'
    || code === 'trap-hand-method-unknown'
    || code === 'set-turn-unknown' || code === 'permission-zone-unknown') status = '情報不足';
  if (code === 'effect-timing-invalid' || code === 'target-occurrence-mismatch'
     || code === 'usage-limit-reached' || code === 'response-originals-refused'
      || code === 'declaration-repeated'
    || code === 'permission-condition-unmet' || code === 'set-turn-invalid'
    || code === 'monster-response-forbidden' || code === 'response-priority-required'
    || code === 'response-source-invalid' || code === 'hand-activation-placement'
    || code === 'pendulum-zone-required' || code === 'trap-hand-method-excluded') {
    status = '条件を満たさない';
  }
  const reason = messages[code](code in historyCardMessages ? cardSubject : detail, clauseKey);
  return { ok: false, status,
    diagnostic: { code, nodeId, path, detail, reason,
      ...(clauseKey !== undefined && { clauseKey }) } };
}

/** プレイヤーの記述には自動で合法とする判定を付けない。 */
export function describePlayerProcessing(nodeId: NodeId, evidenceIds: readonly string[]): Judgment {
  const code = 'description-processed';
  return { status: '自動判定未対応', origin: 'manual', scope: 'move', evidenceIds,
    finding: { nodeId, code, path: ['processing'], reason: messages[code]() } };
}

/** 照合できた節に範囲を限って根拠と再判定を返す。 */
export function describeBinding(nodeId: NodeId, evidenceIds: string[]): Judgment {
  const code = 'binding-complete';
  return { status: '合法', origin: 'recomputed', scope: 'clause', evidenceIds,
    finding: { nodeId, code, path: ['clauses'], reason: messages[code]() } };
}

/** 当時の記録と別に、自動判定の範囲を返す。 */
export function describeActivation(nodeId: NodeId, isProcedure = false): Judgment {
  const code = isProcedure ? 'procedure-not-evaluated' : 'activation-not-evaluated';
  return { status: '自動判定未対応', origin: 'recomputed', scope: 'condition', evidenceIds: [],
    finding: { nodeId, code, path: isProcedure ? ['lifecycle'] : ['lifecycle', 'link'],
      reason: messages[code]() } };
}

/** 旧形式で理由が省かれていても、適用した節を表示できる。 */
export function describeAppliedClause(_key: string) {
  return messages['clause-applied']();
}

/** 操作や選択で発生した診断を、入力した手順の位置に戻す。 */
export function locateFailure(failure: OperationFailure, node: ExecutableNode,
  clause: ClauseOutcome, path: Diagnostic['path']) {
  return { ...failure, diagnostic: { ...failure.diagnostic, nodeId: node.id,
    clauseKey: clause.clauseKey, path: [...path, ...failure.diagnostic.path] } };
}
