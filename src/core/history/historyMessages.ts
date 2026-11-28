import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { LinkId, NodeId } from '../identifiers';
import type { LinkResolution } from './chain';
import type { OperationFailure } from '../operations/operationMessages';

const hiddenZones: Record<string, string> = {
  hand: '手札', deck: 'デッキ', extra: 'エクストラデッキ', side: 'サイドデッキ',
};

const messages = {
  'description-needs-manual': (name: string) => `「${name}」についてプレイヤーが記述した効果や手順は、手動処理で記録してください。`,
  'description-processed': () => 'プレイヤーが手動で処理しました。',
  'description-restriction': (name: string) => `「${name}」の手動処理では新しい制約を追加できません。`,
  'description-placement': () => '発動する魔法・罠カードを、自分の魔法＆罠ゾーンかフィールドゾーンに表側で置いてください。',
  'permission-condition-unmet': (id: string) => `手順（${id}）は、速攻魔法を手札から発動できる条件を満たしていません。`,
  'permission-condition-manual': (id: string) => `手順（${id}）で速攻魔法を手札から発動できるかは、根拠を確認して手動で記録してください。`,
  'permission-zone-unknown': (zone: string) => `発動条件を確認するには、${hiddenZones[zone]}にあるカードの情報が必要です。`,
  'future-set-turn': (id: string) => `カード（${id}）をセットしたターンが現在のターンより後になっています。`,
  'set-slot-invalid': (id: string) => `セットされたカード（${id}）は、同じゾーンで表側にして発動してください。`,
  'set-turn-invalid': (id: string) => `カード（${id}）はセットしたターンには発動できません。`,
  'set-turn-unknown': (id: string) => `カード（${id}）をセットしたターンが分かりません。`,
  'response-source-invalid': (id: string) => `手順（${id}）では応答できません。直前の効果を発動したカードの所在と表示形式を確認してください。`,
  'grant-source-missing': (id: string) => `カード（${id}）に効果を与えたカードを指定してください。`,
  'manual-required': (key: string) => `節「${key}」は手動処理で結果を記録してください。`,
  'manual-record-invalid': (id: string) => `手順（${id}）の手動処理を確認できません。確定した手順、選んだ内容、根拠を確認してください。`,
  'manual-clause-mismatch': (id: string) => `手順（${id}）で手動処理した節が効果の定義と合いません。`,
  'turn-end-invalid': (id: string) => `手順（${id}）でターンを終了できません。手番と未処理の応答を確認してください。`,
  'usage-transition-invalid': (id: string) => `手順（${id}）の使用回数を変更できません。使用した効果と予約元、変更のタイミングを確認してください。`,
  'usage-limit-reached': (key: string) => `使用回数の制限「${key}」に達しています。`,
  'declaration-repeated': (id: string) => `カード名（CID ${id}）はこの期間にすでに宣言しています。`,
  'target-occurrence-mismatch': (id: string) => `カード（${id}）の所在かフィールドに出た時点が、対象に選んだときの記録と合いません。`,
  'target-occurrence-unknown': (id: string) => `カード（${id}）が対象に選ばれてからフィールドに残り続けたかを記録から確認できません。`,
  'definition-pin-mismatch': (key: string) => `効果「${key}」の参照先が、手順に記録した定義の版と一致しません。`,
  'procedure-not-evaluated': (id: string) => `手順（${id}）で召喚の条件を満たすかどうかは、自動で判定していません。`,
  'binding-complete': (id: string) => `手順（${id}）の選択と処理が効果の定義に合っています。`,
  'binding-unsupported': (key: string) => `節「${key}」の処理は自動で判定していません。`,
  'definition-missing': (key: string) => `効果「${key}」の参照先の版を確認できません。`,
  'definition-ambiguous': (key: string) => `効果「${key}」の現行版が複数あり、再確認に使う版を特定できません。`,
  'clause-unbound': (key: string) => `節「${key}」はこの効果の定義にありません。`,
  'clause-missing': (key: string) => `必須の節「${key}」の結果を記録してください。`,
  'clause-repeated': (key: string) => `節「${key}」の結果が重複しています。`,
  'clause-choice-invalid': (key: string) => `節「${key}」の選択項目か選んだ内容が定義と合いません。`,
  'choice-not-recorded': (key: string, clauseKey?: string) =>
    `節「${clauseKey}」を再確認するには、選択項目「${key}」で選んだ内容が必要です。`,
  'clause-quantity-invalid': (key: string) => `節「${key}」で記録した数が効果で指定された範囲に収まりません。`,
  'clause-operation-invalid': (key: string) => `節「${key}」の操作が効果で指定された処理と合いません。`,
  'effect-timing-invalid': (id: string, clauseKey?: string) => clauseKey
    ? `手順（${id}）のフェイズでは節「${clauseKey}」を適用できません。`
    : `手順（${id}）では、この効果を発動するタイミングを満たしません。`,
  'assumption-invalid': (id: string) => `カード（${id}）の仮定には、既知の情報と両立する属性と出典を指定してください。`,
  'invalid-link-window': (id: string) => `手順（${id}）の応答の機会が、チェーンまたは直前の手順の記録と合いません。`,
  'chain-cleanup-unbound': (id: string) => `カード（${id}）の移動が、チェーン終了時に必要な移動と合いません。`,
  'pass-actor-invalid': (id: string) => `手順（${id}）で最後にパスしたプレイヤーが応答の順番と合いません。`,
  'chain-cleanup-missing': (id: string) => `チェーン終了時に場を離れるカード（${id}）の移動を記録してください。`,
  'history-prefix-invalid': (id: string) => `手順（${id}）がこのルートの直前の手順につながっていません。`,
  'history-phase-invalid': (id: string) => `手順（${id}）のフェイズが現在の盤面と合いません。`,
  'window-mismatch': (id: string) => `手順（${id}）で指定した応答の機会が現在の盤面と合いません。`,
  'link-mismatch': (id: string) => `チェーンリンク（${id}）の発動記録が現在のチェーンと合いません。`,
  'resolution-order-invalid': (id: string) => `チェーンリンク（${id}）は今は解決できません。最後に発動したリンクから順に処理してください。`,
  'chain-close-invalid': (id: string) => `チェーン（${id}）の終了を記録できません。チェーンの識別子と未処理のリンクを確認してください。`,
  'trigger-order-invalid': (id: string) => `手順（${id}）が同時に発動する効果の記録順と合いません。`,
  'history-card-missing': (id: string) => `カード（${id}）をこのルートの記録で確認できません。`,
  'source-mismatch': (id: string) => `カード（${id}）の所在か発動するプレイヤーが記録と合いません。`,
  'premise-card-invalid': (id: string) => `前提に追加するカード（${id}）の識別子か所在を確認してください。`,
  'premise-unsupported': (id: string) => `手順（${id}）に記録された前提の再生にはまだ対応していません。`,
  'clause-phase-invalid': (key: string) => `節「${key}」をこの時点で処理することはできません。`,
  'clause-outcome-invalid': (key: string) => `節「${key}」の結果と、記録した理由・選択・操作が合いません。`,
  'activation-not-evaluated': (id: string) => `手順（${id}）の発動条件は自動で判定していません。`,
  'clause-applied': (key: string) => `節「${key}」を適用しました。`,
  'link-activation-negated': (id: string) => `チェーンリンク（${id}）の発動が無効になりました。`,
  'link-effect-negated': (id: string) => `チェーンリンク（${id}）の効果が無効になりました。`,
  'instance-effects-negated': (id: string) => `発動元のカードの効果が無効のため、チェーンリンク（${id}）の効果を適用しませんでした。`,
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
    reason: messages[code](linkId) };
}

/** 盤面と記録が合わない位置を、その手順の診断として返す。 */
export function failNode(
  code: keyof typeof messages, nodeId: NodeId, path: Diagnostic['path'], detail: string = nodeId,
  clauseKey?: string,
): OperationFailure {
  let status: OperationFailure['status'] = 'ルール上不可能';
  if (code === 'premise-unsupported' || code === 'binding-unsupported'
    || code === 'manual-required' || code === 'description-needs-manual'
    || code === 'permission-condition-manual') status = '自動判定未対応';
  if (code === 'definition-missing' || code === 'definition-ambiguous'
    || code === 'choice-not-recorded' || code === 'target-occurrence-unknown'
    || code === 'set-turn-unknown' || code === 'permission-zone-unknown') status = '情報不足';
  if (code === 'effect-timing-invalid' || code === 'target-occurrence-mismatch'
    || code === 'usage-limit-reached' || code === 'declaration-repeated'
    || code === 'permission-condition-unmet' || code === 'set-turn-invalid'
    || code === 'response-source-invalid') {
    status = '条件を満たさない';
  }
  return { ok: false, status,
    diagnostic: { code, nodeId, path, detail, reason: messages[code](detail, clauseKey),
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
    finding: { nodeId, code, path: ['clauses'], reason: messages[code](nodeId) } };
}

/** 当時の記録と別に、自動判定の範囲を返す。 */
export function describeActivation(nodeId: NodeId, isProcedure = false): Judgment {
  const code = isProcedure ? 'procedure-not-evaluated' : 'activation-not-evaluated';
  return { status: '自動判定未対応', origin: 'recomputed', scope: 'condition', evidenceIds: [],
    finding: { nodeId, code, path: isProcedure ? ['lifecycle'] : ['lifecycle', 'link'],
      reason: messages[code](nodeId) } };
}

/** 旧形式で理由が省かれていても、適用した節を表示できる。 */
export function describeAppliedClause(key: string) {
  return messages['clause-applied'](key);
}
