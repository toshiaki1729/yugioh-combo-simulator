import type { Catalog, ClauseAction } from '../catalog/definitions';
import type { InstanceId, Player } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import type { CardIdentity, LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { matchesLocatedOccurrence, matchesLocation, permitsMonsterForm } from '../state/locations';
import { failOperation, unnamedCardsDiagnostic } from './operationMessages';
import type { RecordedOperation } from './operations';
import { getReleasedMaterialDestination } from './attachedMaterials';
import { matchInstances } from '../state/instanceAssignments';

/** 融合先に記載された素材の組み合わせを読む。 */
function findFusionRecipe(catalog: Catalog, identity: CardIdentity) {
  if (identity.kind !== 'known') return;
  return catalog.cards.find(card => card.konamiId === identity.konamiId)
    ?.effects.find(effect => effect.fusionMaterials);
}

/** 素材の並べ方にかかわらず、各枠を異なる個体で満たす。 */
function matchesFusionMaterials(state: GameState, catalog: Catalog, actor: Player,
  target: InstanceId, materials: readonly InstanceId[]) {
  const monster = state.cards.find(card => card.instanceId === target);
  const recipe = monster && findFusionRecipe(catalog, monster.identity)?.fusionMaterials;
  if (!recipe) return;
  if (recipe.length !== materials.length || materials.includes(target)) return false;
  const slots = recipe.map(selector => materials.map(id => {
    const card = state.cards.find(candidate => candidate.instanceId === id);
    const issue = card && checkSelector(state, { ...selector, side: 'either',
      zones: [card.location.zone], forOwnFaceDownMaterial: true }, card, catalog, actor);
    return { id, certain: !!card && !issue, possible: issue?.status === '情報不足' };
  }));
  const eligible = slots.map(slot => slot.filter(row => row.certain).map(row => row.id));
  if (matchInstances(eligible)) return true;
  const possible = slots.map(slot => slot.filter(row => row.certain || row.possible)
    .map(row => row.id));
  if (!matchInstances(possible)) return false;
}

function checkFusionPlacement(state: GameState,
  operation: Extract<RecordedOperation, { kind: 'summon' }>) {
  const { to, materials, card } = operation;
  if (to.face !== 'up' || !permitsMonsterForm(to, false)) {
    return failOperation('summon-position-invalid', card.instanceId, ['to']);
  }
  // 融合モンスターで両方のエクストラモンスターゾーンを占めることはできない。
  if (to.zone === 'extraMonster' && state.cards.some(row =>
    row.location.zone === 'extraMonster' && row.location.controller === to.controller
    && !materials.some(material => material.card.instanceId === row.instanceId))) {
    return failOperation('summon-location-invalid', card.instanceId, ['to']);
  }
}

/** 融合先の素材指定を、発動する効果とは独立して確認する。 */
export function checkFusionRecipe(state: GameState, catalog: Catalog, actor: Player,
  operation: Extract<RecordedOperation, { kind: 'summon' }>) {
  const { materials, card } = operation;
  const ids = materials.map(row => row.card.instanceId);
  const result = matchesFusionMaterials(state, catalog, actor, card.instanceId, ids);
  if (result === undefined) {
    const target = state.cards.find(row => row.instanceId === card.instanceId);
    if (!target || !findFusionRecipe(catalog, target.identity)) {
      return failOperation('operation-unsupported', card.instanceId, ['materials']);
    }
    return { ok: false as const, status: '情報不足' as const,
      diagnostic: unnamedCardsDiagnostic(state, ids) };
  }
  if (!result) return failOperation('fusion-materials-mismatch', card.instanceId, ['materials']);
  return checkFusionPlacement(state, operation);
}

type Requirements = NonNullable<Extract<ClauseAction, { kind: 'summon' }>['materials']>;

/** 発動元は同じ登場のまま素材になる必要があり、行き先は場を離れる直前に決まる。 */
export function checkMaterialRequirements(state: GameState, catalog: Catalog, actor: Player,
  requirements: Requirements, operation: Extract<RecordedOperation, { kind: 'summon' }>,
  source: LocatedCard | undefined, evaluator: string) {
  if (!requirements.requiresSource && !requirements.releaseAsFusionMaterial) return;
  const { materials, card } = operation;
  if (requirements.requiresSource && (!source
    || !materials.some(row => matchesLocatedOccurrence(row.card, source, evaluator)))) {
    return failOperation('fusion-materials-mismatch', card.instanceId, ['materials']);
  }
  const issue = requirements.requiresSource ? checkFusionRecipe(state, catalog, actor, operation)
    : checkFusionPlacement(state, operation);
  if (issue) return issue;
  for (const [index, material] of materials.entries()) {
    const id = material.card.instanceId;
    const current = state.cards.find(row => row.instanceId === id);
    if (!current?.owner || !matchesLocation(material.to,
      getReleasedMaterialDestination(current, catalog, state))) {
      return failOperation('summon-material-invalid', id, ['materials', index, 'to']);
    }
  }
}
