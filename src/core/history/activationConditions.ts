import type { Catalog, ClauseAction, EffectClause, EffectDefinition } from '../catalog/definitions';
import type { Player } from '../identifiers';
import type { Diagnostic } from '../judgment/judgment';
import { nameDiagnosticCard } from '../judgment/nameDiagnosticCard';
import { findEffectDefinition } from '../operations/effectPlacement';
import type { CardIdentity, LocatedCard } from '../state/cards';
import { getKnownCardName } from '../state/cardProperties';
import type { GameState } from '../state/gameState';
import type { ChainLink } from './chain';
import { evaluateConditions } from './evaluateConditions';
import { CURRENT_EVALUATOR_VERSION, type ExecutableNode } from './history';
import { activationConditionMessages, historyCardMessages } from './historyMessages';
import { getActivationSource } from './responseBinding';
import { sharesSlot, isField } from '../state/locations';
import { isEvaluatorAtLeast } from './history';

const activationConditionsVersion = 5;

/** カードの発動のために発動元を場に置く節を選ぶ。 */
export function isActivationPlacement(clause: EffectClause): clause is EffectClause & {
  capability: 'supported'; action: Extract<ClauseAction, { kind: 'move' }>;
} {
  return clause.phase === 'activation'
    && clause.capability === 'supported' && clause.action.kind === 'move'
    && clause.action.selector.relation === 'effectSource' && clause.action.reason === 'place'
    && clause.action.cause === 'rule' && clause.action.destinationFace !== 'down'
    && (clause.action.to === 'spellTrap' || clause.action.to === 'fieldSpell');
}

/** 発動時にルールで発動元を表側で魔法＆罠ゾーンかフィールドゾーンに置く定義を識別する。 */
export function isCardActivation(effect: EffectDefinition) {
  return effect.clauses.some(isActivationPlacement);
}

/** ルートに取り込んだカード情報を含む表示名の照会。 */
export type CardNameResolver = (identity: CardIdentity) => string;

type ActivationConditionResult =
  | { kind: 'satisfied' }
  | { kind: 'disproved'; status: '条件を満たさない'; finding: Diagnostic }
  | { kind: 'undecidable'; status: '情報不足' | '自動判定未対応'; finding: Diagnostic };

/** 発動元（付与効果なら使う側）のコスト支払い前の盤面で、効果を選べるか調べる。 */
export function checkActivationConditions(state: GameState, catalog: Catalog,
  effect: EffectDefinition, actor: Player, source: LocatedCard,
  triggerSource: LocatedCard | null | undefined,
  options: { evaluator?: string; declaredName?: number; getName?: CardNameResolver;
    recordedSourceFlips?: ReadonlySet<string> } = {},
): ActivationConditionResult {
  if (effect.domain === 'pendulum' && !isCardActivation(effect)
    && (source.location.zone !== 'spellTrap' || source.location.position !== 'pendulum')) {
    const code = 'pendulum-zone-required';
    const finding = { code, detail: source.instanceId, path: ['lifecycle', 'link', 'source'],
      reason: historyCardMessages[code]('このカード') };
    return { kind: 'disproved', status: '条件を満たさない',
      finding: nameDiagnosticCard(finding, state, catalog, options.getName) };
  }
  const result = evaluateConditions(state, catalog, effect, actor, source,
    options.evaluator ?? CURRENT_EVALUATOR_VERSION,
    { triggerSource, declaredName: options.declaredName,
      recordedSourceFlips: options.recordedSourceFlips });
  if (result.kind === 'satisfied') return result;
  const path = ['lifecycle', 'link', 'effect', 'conditions'];
  if (result.kind === 'disproved') {
    const identity = state.cards.find(card => card.instanceId === source.instanceId)?.identity;
    const name = identity && (options.getName?.(identity)
      ?? (identity.kind === 'known' ? getKnownCardName(catalog, identity.konamiId) : undefined));
    const reason = activationConditionMessages.unmet(name, source.location, result.selector,
      isCardActivation(effect));
    const at = result.code ? ['lifecycle', 'link', 'source', 'location', 'face'] : path;
    return { kind: 'disproved', status: '条件を満たさない', finding: {
      code: result.code ?? 'activation-condition-unmet', detail: source.instanceId,
      reason, path: at } };
  }
  if (result.cause === 'unsupported') {
    const name = options.getName?.({ kind: 'known', konamiId: effect.konamiId })
      ?? getKnownCardName(catalog, effect.konamiId, String(effect.konamiId))!;
    const reason = result.sourceText
      ? activationConditionMessages.unreadSource(name, result.sourceText)
      : activationConditionMessages.unsupported();
    return { kind: 'undecidable', status: '自動判定未対応', finding: {
      code: 'activation-not-evaluated', reason, path } };
  }
  const finding = result.cause === 'hidden' ? { code: 'activation-zone-unknown',
    detail: result.zone, reason: activationConditionMessages.hidden(result.zone), path }
    : result.finding;
  const absolute = finding.path[0] === 'chain' || finding.path[0] === 'lifecycle';
  const location = absolute || result.cause === 'hidden'
    ? finding.path : [...path, ...finding.path];
  return { kind: 'undecidable', status: '情報不足',
    finding: nameDiagnosticCard({ ...finding, path: location }, state, catalog, options.getName) };
}

/** 旧版の再生と定義のない発動は対象外。照合できた条件には追加の指摘がない。 */
export function judgeActivationConditions(state: GameState, catalog: Catalog, node: ExecutableNode,
  effect?: EffectDefinition, respondedLink?: ChainLink, getName?: CardNameResolver) {
  if (node.lifecycle.kind !== 'activate' || !effect
    || !(Number(node.versions.evaluator) >= activationConditionsVersion)) return;
  const { actor, source } = node.lifecycle.link;
  const names = new Set<number>();
  const field = isField(source.location) && source.location;
  const recordedSourceFlips = field && field.face === 'down'
    && isEvaluatorAtLeast(node.versions.evaluator, '7') ? new Set<string>() : undefined;
  for (const clause of node.clauses) {
    if (clause.phase !== 'activation' || clause.status === 'skipped'
      || (clause.effect && findEffectDefinition(catalog, clause.effect) !== effect)) continue;
    for (const entry of [...clause.choices, ...clause.operations]) {
      if (entry.kind === 'declareName') names.add(entry.konamiId);
    }
    if (field && recordedSourceFlips && clause.status === 'applied'
      && clause.operations.some(op => op.kind === 'move' && op.reason === 'place'
        && op.cause === 'cost' && op.card.instanceId === source.instanceId
        && isField(op.to) && op.to.face === 'up' && sharesSlot(field, op.to))) {
      recordedSourceFlips.add(clause.clauseKey);
    }
  }
  const declaredName = names.size === 1 ? [...names][0] : undefined;
  const result = checkActivationConditions(state, catalog, effect, actor, source,
    getActivationSource(state, respondedLink) ?? null,
    { declaredName, getName, evaluator: node.versions.evaluator, recordedSourceFlips });
  if (result.kind === 'satisfied') return result;
  const finding = { ...result.finding, nodeId: node.id };
  if (result.kind === 'disproved') return { kind: result.kind,
    failure: { ok: false, status: result.status, diagnostic: finding } } as const;
  return { kind: result.kind, judgment: { origin: 'recomputed', scope: 'condition',
    status: result.status, finding, evidenceIds: effect.evidenceIds } } as const;
}
