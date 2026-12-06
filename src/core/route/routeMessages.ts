import type { BranchPremise } from './route';
import { describeAttribute } from '../operations/operationMessages';
import type { NodeId, Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';

/** ルートの記録に添える表示文と分岐点の診断。 */
export const routeMessages = {
  'deck-identity-premise': (name: string) => `仮定:「その他」の 1 枚が${name}`,
  'attribute-premise': (_id: string, facts: string, _sources?: string) =>
    `このカードの${facts}と仮定しています。`,
  'stopped-unexplored': 'この手順は停止。他の応手は未確認',
  'unknown-card-name': '不明なカード',
  'landing-viewer-mismatch': '2 つの着地点は見る側が異なるため、比較できません。',
  'landing-projection-missing': (_id: string) => 'この手順の着地点には、指定した側から見た盤面が保存されていません。',
  'awaiting-recheck': (_id: string) => '先の手順の結果が確定するまで、この手順の再確認を保留します。',
  'draw-correction-recheck': (move: number, draw: number, player: Player) =>
    `${move} 手目（${player === 'opponent' ? '相手の ' : ''}${draw} 回目のドロー）` +
    'を修正したため、この手順で使うカードを選び直してください。',
  'replayed-without-judgment': (_id: string) => 'この手順を再生しました。個別の判定はありません。',
  'move-not-evaluated': (_id: string) => 'この手順は自動で判定していません。',
  'edit-parent-mismatch': (_id: string) => 'この手順の直前の手順が訂正箇所の直前の手順と一致しません。',
  'edit-target-unused': (_id: string) => 'この手順を通る現行のルートがありません。',
  'root-opening-mismatch': (_id: string) => '最初の手順と、ルートで指定した初手が一致しません。',
  'root-opening-unknown': (_id: string) => '最初の手順に対応する初手を特定できません。',
  'fork-ancestry-unknown': (_id: string) => 'この手順の直前の手順をたどれないため、分岐点までの経路を確認できません。',
  'shared-node-conflict': (_id: string) => 'この手順に異なる内容が重複して記録されています。',
  'fork-point-invalid': (_id: string) => 'この手順で指定した応答の機会または選択を確認できません。',
  'critical-window-missing': (_id: string) => 'マスカン候補に指定した応答の機会がこのルートにありません。',
} as const;

/** 自由記述を省いた属性の仮定も、何を仮定したか着地点に表示する。 */
export function describeAttributePremise(
  premise: Extract<BranchPremise, { kind: 'assumeAttributes' }>,
) {
  const notes = premise.assumptions.filter(note => note.trim());
  if (notes.length) return notes;
  const sentences = Object.entries(premise.attributes).map(([key, value]) =>
    routeMessages['attribute-premise'](premise.instanceId, describeAttribute(key, value)));
  return [sentences.join('')];
}

/** 分岐点やマスカン候補の指定が経路と合わない場合に、その記録の位置を返す。 */
export function failRoute(
  code: Exclude<keyof typeof routeMessages,
    'stopped-unexplored' | 'unknown-card-name' | 'attribute-premise' | 'deck-identity-premise'
    | 'landing-viewer-mismatch' | 'draw-correction-recheck'>,
  path: Diagnostic['path'], nodeId: NodeId, detail: string = nodeId,
) {
  return { ok: false, diagnostic: {
    code, path, nodeId, detail, reason: routeMessages[code](detail),
  } } as const;
}
