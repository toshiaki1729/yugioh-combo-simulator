import type { DraftRequest, RouteSession } from '../../moves';
import type { ManualKind } from './manualScreenMessages';

type ManualRequest = Extract<DraftRequest, { kind: 'manualActivation' | 'manualProcedure' }>;
type Description = Extract<ManualRequest, { kind: 'manualActivation' }>['description'];

// 発動として記録する種類と、下書きに渡す効果の領域。手順はチェーンを作らない。
const descriptions: Record<Exclude<ManualKind, 'procedure'>, Description> = {
  monster: { domain: 'monster' },
  spellTrapCard: { domain: 'spellTrap', activation: 'sendToGraveyard' },
  spellTrapStay: { domain: 'spellTrap', activation: 'stayOnField' },
  spellTrapEffect: { domain: 'spellTrap', activation: 'effect' },
};

const activationKinds = Object.keys(descriptions) as Exclude<ManualKind, 'procedure'>[];

/** 今選べる種類。チェーンを組んでいる間は、チェーンに積む発動だけを選べる。 */
export function listManualKinds(session: RouteSession): readonly ManualKind[] {
  return session.state.chain ? activationKinds : [...activationKinds, 'procedure'];
}

function isManualKind(session: RouteSession, id: string | undefined): id is ManualKind {
  return listManualKinds(session).some(kind => kind === id);
}

/** 選んだ種類と効果の名前から、発動元のカードを尋ねる下書きの依頼を作る。 */
export function buildManualRequest(session: RouteSession, id: string | undefined,
  label: string): ManualRequest | undefined {
  if (!isManualKind(session, id)) return undefined;
  const name = label.trim();
  const named = name ? { label: name } : {};
  if (id === 'procedure') return { kind: 'manualProcedure', ...named };
  return { kind: 'manualActivation', description: descriptions[id], ...named };
}

/** 下書きの依頼から、選んでいた種類と効果の名前を読み戻す。 */
export function readManualRequest(request: DraftRequest) {
  if (request.kind === 'manualProcedure') {
    return { kind: 'procedure' as const, label: request.label ?? '' };
  }
  if (request.kind !== 'manualActivation') return undefined;
  const { description } = request;
  const kind = activationKinds.find(id => {
    const entry = descriptions[id];
    return entry.domain === description.domain && (entry.domain === 'monster'
      || (description.domain === 'spellTrap' && entry.activation === description.activation));
  });
  return kind && { kind, label: request.label ?? '' };
}
