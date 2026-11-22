import type { Diagnostic, Judgment } from '../judgment/judgment';
import type { LinkId, NodeId } from '../identifiers';
import type { LinkResolution } from './chain';
import type { OperationFailure } from '../operations/operationMessages';

const messages = {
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
  return !recorded || recorded[0] === resolution;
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
  return { ok: false, status: code === 'premise-unsupported' ? '自動判定未対応' : 'ルール上不可能',
    diagnostic: { code, nodeId, path, detail, reason: messages[code](detail),
      ...(clauseKey !== undefined && { clauseKey }) } };
}

/** 当時の記録と別に、自動判定の範囲を返す。 */
export function describeActivation(nodeId: NodeId): Judgment {
  const code = 'activation-not-evaluated';
  return { status: '自動判定未対応', origin: 'recomputed', scope: 'condition', evidenceIds: [],
    finding: { nodeId, code, path: ['lifecycle', 'link'], reason: messages[code](nodeId) } };
}

/** 旧形式で理由が省かれていても、適用した節を表示できる。 */
export function describeAppliedClause(key: string) {
  return messages['clause-applied'](key);
}
