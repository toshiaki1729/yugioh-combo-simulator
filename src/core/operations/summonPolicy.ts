import type { Catalog, ClauseAction, EffectReference, Selector } from '../catalog/definitions';
import type { ClauseOutcome } from '../history/history';
import { getRelevantUsages, getSubject, matchesUsageSubject } from '../history/usageSubject';
import type { Player } from '../identifiers';
import { extraDeckTypes } from '../state/cardProperties';
import type { CardIdentity } from '../state/cards';
import type { GameState } from '../state/gameState';
import { findEffectDefinition } from './effectPlacement';
import { checkFusionRecipe } from './fusionMaterials';
import { failOperation } from './operationMessages';
import type { RecordedOperation } from './operations';

type Summon = Extract<RecordedOperation, { kind: 'summon' }>;

/** 操作に書かれた方法だけでなく、実際に照合した節を参照する。 */
export interface SummonAuthority {
  summonEffect?: EffectReference;
  summonAction?: Extract<ClauseAction, { kind: 'summon' }>;
  describedMaterialSelector?: Selector;
}

/** 召喚方法に共通の制限と、カード自身の手順を同じ定義から引く。 */
export function findSummonPolicy(catalog: Catalog, identity: CardIdentity) {
  if (identity.kind !== 'known') return;
  const card = catalog.cards.find(entry => entry.konamiId === identity.konamiId);
  const definition = card?.effects.find(effect => effect.summonPolicy);
  if (!definition?.summonPolicy) return;
  const { procedureKey, usage, methods } = definition.summonPolicy;
  const procedure = card?.effects.find(effect => effect.domain === 'procedure'
    && effect.timing.opportunity === 'procedure' && effect.effectKey === procedureKey);
  return { definition, procedure, usage, methods };
}

/** 成功した召喚について、召喚方法と素材の扱いを別々に読み取る。 */
export function getSummonFacts(operation: Summon, catalog: Catalog, identity: CardIdentity) {
  const method = operation.treatedAs ?? operation.method;
  const isFusionSummon = method === 'fusion';
  const procedure = method === 'special' && findSummonPolicy(catalog, identity)?.procedure;
  const usesFusionMaterials = isFusionSummon || (procedure && procedure.clauses.some(entry =>
    entry.capability === 'supported' && entry.action.kind === 'summon'
    && entry.action.materials?.releaseAsFusionMaterial));
  const isProperSummon = !!procedure || method === 'ritual'
    || extraDeckTypes.some(type => type === method);
  const fusionMaterials = usesFusionMaterials ? operation.materials.map(row => row.card) : [];
  return { isProperSummon, isFusionSummon, fusionMaterials };
}

/** 召喚方法をまたぐ回数は、素材の処理と召喚先への配置が成功した時点で使う。 */
export function prepareSummonUsage(state: GameState, operation: Summon, catalog: Catalog,
  actor: Player, evaluator: string, isManualFusion: boolean, phase?: ClauseOutcome['phase'],
  authority?: SummonAuthority) {
  const { card, to } = operation;
  const source = state.cards.find(row => row.instanceId === card.instanceId);
  const policy = source && findSummonPolicy(catalog, source.identity);
  if (!policy) return;
  const { definition, procedure, usage } = policy;
  const { summonEffect, summonAction } = authority ?? {};
  const method = operation.treatedAs ?? operation.method;
  const isBound = summonAction && (summonAction.treatedAs ?? summonAction.method) === method;
  const isAllowedEffect = phase === 'resolution' && policy.methods.includes(method)
    && (isBound || isManualFusion);
  const isOwnProcedure = method === 'special' && phase === 'procedure' && procedure
    && isBound && summonEffect && findEffectDefinition(catalog, summonEffect) === procedure;
  if (card.location.zone !== 'extra' || card.location.face !== 'down'
    || card.location.player !== actor || to.controller !== actor
    || (!isAllowedEffect && !isOwnProcedure)) {
    return failOperation('summon-policy-violated', card.instanceId);
  }
  if (to.face !== 'up') return failOperation('summon-position-invalid', card.instanceId, ['to']);
  if (operation.method === 'fusion' && !summonAction?.materials?.requiresSource) {
    const issue = checkFusionRecipe(state, catalog, actor, operation);
    if (issue) return issue;
  }
  const subject = getSubject(state, { actor }, usage, definition, card, evaluator);
  if (!subject) return failOperation('summon-policy-violated', card.instanceId);
  const relevant = getRelevantUsages(state, subject, usage, evaluator);
  const occupied = relevant.reduce((sum, row) => sum + row.consumed + row.reservations.length, 0);
  if (occupied >= usage.limit) return failOperation('summon-limit-reached', card.instanceId);
  const current = relevant.find(row => row.turn === state.turn
    && matchesUsageSubject(state, subject, row.subject, evaluator));
  const usages = current
    ? state.usages.map(row => row === current ? { ...row, consumed: row.consumed + 1 } : row)
    : [...state.usages, { subject, turn: state.turn, consumed: 1, reservations: [] }];
  return { ok: true as const, usages };
}
