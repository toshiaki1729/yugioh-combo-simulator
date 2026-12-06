import type { ResponseSearch } from './responseSearch';
import type { Catalog } from '../catalog/definitions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import type { CardNameResolver } from './activationConditions';
import { judgeActivationContract } from './activationContract';
import type { ExecutableNode } from './history';
import { isEvaluatorAtLeast } from './history';
import type { Judgment } from '../judgment/judgment';

/** 必要な処理を確かめてから、仮に支払った状態を手順の結果として返す。 */
export function stageActivationContract(state: GameState, node: ExecutableNode, catalog: Catalog,
  getName?: CardNameResolver, search?: ResponseSearch) {
  const point = node.lifecycle;
  if (point.kind !== 'activate' || point.link.effect.kind
    || !isEvaluatorAtLeast(node.versions.evaluator, '7')) return;
  const effect = findEffectDefinition(catalog, point.link.effect);
  if (!effect?.activationContract) return;
  const before = { ...state, players: { ...state.players } };
  const evaluator = node.versions.evaluator;
  const judge = (tentative?: { state: GameState; clauses: ExecutableNode['clauses'] }) =>
    judgeActivationContract(before, effect, point.link, catalog, evaluator, tentative,
      getName, search);
  return { judge, evidenceIds: effect.activationContract.evidenceIds };
}

/** 発動に必要な処理ができないと分かったときは、仮の変更を確定しない。 */
export function refuseInapplicableActivation(judgment?: Judgment) {
  if (judgment?.status === '条件を満たさない') return {
    ok: false, status: judgment.status, diagnostic: judgment.finding, judgment,
  } as const;
}
