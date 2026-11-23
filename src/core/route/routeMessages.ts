import type { BranchPremise } from './route';
import { describeAttribute } from '../operations/operationMessages';
import type { NodeId } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';

/** ルートの記録に添える表示文と分岐点の診断。 */
export const routeMessages = {
  'attribute-premise': (id: string, facts: string, sources: string) =>
    `カード（${id}）の${facts}と仮定しています（出典：${sources}）。`,
  'stopped-unexplored': 'この手順は停止。他の応手は未確認',
  'unknown-card-name': 'カード名不明',
  'root-opening-mismatch': (id: string) => `最初の手順（${id}）とルートで指定した初手が一致しません。`,
  'root-opening-unknown': (id: string) => `最初の手順（${id}）に対応する初手を特定できません。`,
  'fork-ancestry-unknown': (id: string) => `手順（${id}）の親をたどれないため、分岐点までの経路を確認できません。`,
  'shared-node-conflict': (id: string) => `同じ識別子の手順（${id}）に異なる記録があります。`,
  'fork-point-invalid': (id: string) => `手順（${id}）で指定した応答の機会または選択を確認できません。`,
  'critical-window-missing': (id: string) => `マスカン候補に指定した応答の機会（${id}）がこのルートにありません。`,
} as const;

/** 自由記述を省いた属性の仮定も、何を仮定したか着地点に表示する。 */
export function describeAttributePremise(
  premise: Extract<BranchPremise, { kind: 'assumeAttributes' }>,
) {
  const notes = premise.assumptions.filter(note => note.trim());
  if (notes.length) return notes;
  const facts = Object.entries(premise.attributes)
    .map(([key, value]) => describeAttribute(key, value));
  const sources = premise.evidenceIds.join('・');
  return [routeMessages['attribute-premise'](premise.instanceId, facts.join('、'), sources)];
}

/** 分岐点やマスカン候補の指定が経路と合わない場合に、その記録の位置を返す。 */
export function failRoute(
  code: Exclude<keyof typeof routeMessages,
    'stopped-unexplored' | 'unknown-card-name' | 'attribute-premise'>,
  path: Diagnostic['path'], nodeId: NodeId, detail: string = nodeId,
) {
  return { ok: false, diagnostic: {
    code, path, nodeId, detail, reason: routeMessages[code](detail),
  } } as const;
}
