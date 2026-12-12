import type { ResponseSearch } from './responseSearch';
import type { Catalog, EffectDefinition } from '../catalog/definitions';
import { checkRestrictions } from '../operations/restrictions';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { GameState } from '../state/gameState';
import type { CardNameResolver } from './activationConditions';
import { judgeActivationContract } from './activationContract';
import type { ExecutableNode } from './history';
import { CURRENT_EVALUATOR_VERSION, isEvaluatorAtLeast } from './history';
import type { Judgment } from '../judgment/judgment';
import { getKnownCardName } from '../state/cardProperties';
import { activationContractMessages, failNode } from './historyMessages';
import type { ChainLink } from './chain';
import { checkLinkTiming } from './responseBinding';
import { checkSharedUsageLimit } from './usageRules';
import { checkResponseWindow } from './checkResponseWindow';

/** 対象や支払い方が決まる前でも、確定時と同じ検査で否定できる発動を返す。 */
export function checkActivationBeforeCosts(state: GameState, effect: EffectDefinition,
  link: ChainLink, catalog: Catalog) {
  const evaluator = CURRENT_EVALUATOR_VERSION;
  if (state.chain && !state.window) {
    return failNode('window-mismatch', link.committedAt, ['lifecycle', 'respondsTo']);
  }
  const { actor, source } = link;
  const blocked = state.window
    ? checkResponseWindow(state, state.window, actor, catalog, source, link.committedAt, link)
    : checkRestrictions(state, catalog, actor, source, 'activate', evaluator);
  if (state.window && blocked?.status === '条件を満たさない') return blocked;
  const timing = checkLinkTiming(state, link, effect, catalog);
  if (timing?.status === '条件を満たさない') return timing;
  const spent = checkSharedUsageLimit(state, link, effect, evaluator);
  if (spent) return spent;
  const contract = judgeActivationContract(state, effect, link, catalog, evaluator);
  const issue = refuseInapplicableActivation(contract) ?? blocked;
  if (issue?.status === '条件を満たさない') return issue;
}

/** 必要な処理を確かめてから、仮に支払った状態を手順の結果として返す。 */
export function stageActivationContract(state: GameState, node: ExecutableNode, catalog: Catalog,
  getName?: CardNameResolver, search?: ResponseSearch) {
  const point = node.lifecycle;
  if (point.kind !== 'activate' || point.link.effect.kind
    || !isEvaluatorAtLeast(node.versions.evaluator, '7')) return;
  const effect = findEffectDefinition(catalog, point.link.effect);
  if (!effect) return;
  if (!effect.activationContract) {
    const name = getName?.({ kind: 'known', konamiId: effect.konamiId })
      ?? getKnownCardName(catalog, effect.konamiId) ?? String(effect.konamiId);
    const judgment: Judgment = { origin: 'recomputed', scope: 'condition', status: '自動判定未対応',
      evidenceIds: effect.evidenceIds, finding: { code: 'activation-contract-missing',
        nodeId: node.id, path: ['lifecycle', 'link', 'effect', 'activationContract'],
        reason: activationContractMessages.missing(name) } };
    return { judge: (tentative?: object) => tentative ? judgment : undefined,
      evidenceIds: effect.evidenceIds };
  }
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
