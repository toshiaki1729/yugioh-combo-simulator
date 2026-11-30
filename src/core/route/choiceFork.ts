import { evaluateNode } from '../history/applyNode';
import { matchesRecord } from '../decoding/recordEquality';
import { getSharedChoicePremises } from './deckIdentitySelection';
import { getBindingDefinitions, getClauseReferences } from '../history/bindingReferences';
import { getChoiceForEvaluation, type ChainLink } from '../history/chain';
import type { ClauseOutcome, ExecutableNode } from '../history/history';
import type { ChoiceOrigin } from './route';
import type { GameState } from '../state/gameState';
import { isField } from '../state/locations';
import type { InstanceId, NodeId, OccurrenceId } from '../identifiers';
import type { Location } from '../state/cards';
import type { Catalog, EffectReference } from '../catalog/definitions';

/** 選択より前の操作で表側になった個体に限り、登場時に調べた版を共有する。 */
export function getSharedFieldPins(node: ExecutableNode, index: number, state: GameState) {
  if (!node.fieldEntryDefinitions && !node.fieldEntries?.length) return;
  const occurrences = new Map<OccurrenceId, InstanceId>();
  function include(id: InstanceId, to: Location) {
    if (!isField(to) || to.face !== 'up') return;
    const prior = state.cards.find(card => card.instanceId === id)?.location;
    if (prior && isField(prior) && prior.occurrenceId === to.occurrenceId
      && prior.face === 'up' && prior.zone === to.zone) return;
    occurrences.set(to.occurrenceId, id);
  }
  for (const clause of node.clauses.slice(0, index)) {
    for (const op of clause.operations) {
      if (op.kind === 'move' || op.kind === 'summon') include(op.card.instanceId, op.to);
      if (op.kind === 'detach') include(op.material, op.to);
      if (op.kind === 'summon') op.materials.forEach(row => include(row.card.instanceId, row.to));
    }
  }
  const pins = new Map<OccurrenceId, readonly EffectReference[]>();
  if (node.fieldEntryOccurrences) {
    for (const { occurrenceId, definitionIndexes } of node.fieldEntryOccurrences) {
      if (occurrences.has(occurrenceId)) {
        const effects = definitionIndexes.flatMap(i => node.fieldEntryDefinitions?.[i] ?? []);
        pins.set(occurrenceId, effects);
      }
    }
    return pins;
  }
  const cards = [...state.cards, ...(state.identitySources ?? []),
    ...node.premises.flatMap(premise => premise.kind === 'introduce' ? premise.cards : [])];
  for (const [occurrence, instance] of occurrences) {
    const identity = cards.find(card => card.instanceId === instance)?.identity;
    const rows = node.fieldEntries?.filter(row => row.source.occurrenceId === occurrence) ?? [];
    const id = identity?.kind === 'known' ? identity.konamiId : rows[0]?.effect.konamiId;
    if (id !== undefined && node.fieldEntryDefinitions) {
      pins.set(occurrence, node.fieldEntryDefinitions.filter(ref => ref.konamiId === id));
    } else if (rows.length) {
      const effects = rows.map(row => row.effect);
      pins.set(occurrence, effects.filter((ref, i) =>
        effects.findIndex(other => matchesRecord(other, ref)) === i));
    }
  }
  return pins;
}

/** 節を省略できた旧形式とも元の手順と選択を照合する。 */
export function refersToSameChoice(left: ChoiceOrigin, right: ChoiceOrigin) {
  return left.nodeId === right.nodeId && left.choiceKey === right.choiceKey
    && (left.clauseKey === undefined || right.clauseKey === undefined
      || left.clauseKey === right.clauseKey);
}

/** 同じキーが複数の節で使われるときは、節を特定できる記録だけを採用する。 */
export function locateChoice(node: ExecutableNode, point: ChoiceOrigin) {
  const matches = node.clauses.flatMap((clause, index) => {
    if (point.clauseKey !== undefined && clause.clauseKey !== point.clauseKey) return [];
    return clause.choices.flatMap((choice, position) => choice.choiceKey === point.choiceKey
      ? [{ index, position, clause, choice }] : []);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** 同じ選択名を別の手順で使っても、同じ親から分かれた選択だけを対応づける。 */
export function locateChoiceCounterparts(source: ExecutableNode, replacement: ExecutableNode,
  point: ChoiceOrigin) {
  if (source.id === replacement.id || source.parentId !== replacement.parentId) return;
  const before = locateChoice(source, point), after = locateChoice(replacement, point);
  if (before && after && before.index === after.index && before.position === after.position
    && before.clause.clauseKey === after.clause.clauseKey
    && before.clause.phase === after.clause.phase && before.choice.kind === after.choice.kind) {
    return { before, after };
  }
}

/** 共通部分の版と、選択した後の処理が使う版を分ける。同じ版が両方に属することもある。 */
export function getChoicePins(node: ExecutableNode, index: number, catalog: Catalog,
  resolvingLink?: ChainLink) {
  const { clauses, versions, lifecycle } = node;
  const prefix = clauses.slice(0, index).flatMap(getClauseReferences).map(row => row.ref);
  const current = clauses[index].effect;
  if (current) prefix.push(current);
  const link = lifecycle.kind === 'activate' ? lifecycle.link : resolvingLink;
  const { mainPin: governing } = getBindingDefinitions(node, catalog, link);
  if (governing) prefix.push(governing);
  if (link?.handActivationPermission) prefix.push(link.handActivationPermission.effect);
  const remaining = [{ ...clauses[index], effect: undefined }, ...clauses.slice(index + 1)];
  const suffix = remaining.flatMap(getClauseReferences).map(row => row.ref);
  if ('triggerOrder' in lifecycle && lifecycle.triggerOrder) {
    suffix.push(...lifecycle.triggerOrder.map(row => row.effect));
  }
  const local = versions.definitions.filter(pin => suffix.some(ref => matchesRecord(ref, pin)));
  // 節に明示されない本体の版や旧形式の版も共有する。
  const shared = versions.definitions.filter(pin => !local.includes(pin)
    || prefix.some(ref => matchesRecord(ref, pin)));
  return { governing, shared, local };
}

// 応答の機会と新たなリンクの ID は、選択を確定した後で枝ごとに発行する。
function readChoiceContext(node: ExecutableNode, index: number, position: number) {
  const { lifecycle, parentId, phase, actor, versions } = node;
  const premises = getSharedChoicePremises(node, index, position);
  let timing;
  if (lifecycle.kind === 'activate') {
    const { id, committedAt, ...link } = lifecycle.link;
    const effect = link.effect.kind ? { ...link.effect, revision: null } : link.effect;
    // 最初のリンクは分岐先でチェーンを作る。途中のリンクは元のチェーンに応答する。
    const chainId = link.number === 1 ? null : link.chainId;
    timing = { kind: lifecycle.kind, link: { ...link, chainId, effect },
      respondsTo: lifecycle.respondsTo };
  } else {
    timing = lifecycle.kind === 'procedure' ? lifecycle.description ?? lifecycle.kind : lifecycle;
  }
  return { parentId, phase, actor, premises, timing, rules: versions.rules };
}

/** 分岐先でも同じ制約を共有し、その制約を開始する手順への自己参照だけを結び直す。 */
export function rebindChoiceClause(clause: ClauseOutcome, from: NodeId, to: NodeId): ClauseOutcome {
  if (from === to || !clause.operations.some(op => op.kind === 'applyRestriction')) return clause;
  return { ...clause, operations: clause.operations.map(op =>
    op.kind === 'applyRestriction' && op.restriction.startsAt === from
      ? { ...op, restriction: { ...op.restriction, startsAt: to } } : op) };
}

/** 選択した値とその後の処理を除き、どの選択をする直前だったかを取り出す。 */
function readChoicePrefix(node: ExecutableNode, point: ChoiceOrigin, comparePins: boolean,
  catalog: Catalog, resolvingLink?: ChainLink) {
  const match = locateChoice(node, point);
  if (!match) return;
  const { clause, choice, index, position } = match;
  const sharedChoices = (choices: ClauseOutcome['choices']) =>
    choices.map(choice => getChoiceForEvaluation(choice, 'rejudge'));
  const clauses = node.clauses.slice(0, index).map(row => ({
    ...rebindChoiceClause(row, node.id, point.nodeId), choices: sharedChoices(row.choices) }));
  const { governing, shared } = getChoicePins(node, index, catalog, resolvingLink);
  // 本体と後続の節が同じ版を挙げた場合、版一覧に何回現れても本体は一つ。
  const isGoverning = (pin: EffectReference) => matchesRecord(pin, governing);
  const definitions = comparePins && { hasGoverningPin: shared.some(isGoverning)
    || (node.lifecycle.kind === 'resolve' && !!governing),
    otherPins: shared.filter(pin => !isGoverning(pin)) };
  return { context: readChoiceContext(node, index, position), clauses, governing, definitions,
    clauseKey: clause.clauseKey, phase: clause.phase, effect: clause.effect, kind: choice.kind,
    choices: sharedChoices(clause.choices.slice(0, position)) };
}

// 旧記録との表現差だけを取り除く。選択元を復元できないカードはそのまま照合する。
function recoverPrefixOrigins(state: GameState, node: ExecutableNode, point: ChoiceOrigin,
  catalog: Catalog) {
  const boundary = locateChoice(node, point);
  if (!boundary) return node;
  const clauses = [...node.clauses];
  evaluateNode(state, node, catalog, 'replay', undefined, undefined, (index, position, choice) => {
    if (index > boundary.index || (index === boundary.index && position >= boundary.position)
      || !choice || !('cards' in choice) || !choice.fromDeck) return;
    const clause = clauses[index];
    const choices = [...clause.choices];
    choices[position] = choice;
    clauses[index] = { ...clause, choices };
  });
  return { ...node, clauses };
}

/** 訂正の範囲を調べるときは、選択元の表記が異なる場合だけ盤面を再生する。 */
export type ChoiceStateReader = (id: NodeId) => GameState | undefined;

/** 選択より前の節の結果と、同じ節で先に決めた選択をそのまま引き継ぐ。 */
export function matchesChoicePrefix(original: ExecutableNode, alternative: ExecutableNode,
  point: ChoiceOrigin, catalog: Catalog, resolvingLink?: ChainLink,
  originalState?: GameState | ChoiceStateReader) {
  // 同じ版一覧を残した旧形式では、使わなくなった後続の版もそのまま許容する。
  const comparePins = !matchesRecord(original.versions.definitions,
    alternative.versions.definitions);
  const prefix = (node: ExecutableNode) =>
    readChoicePrefix(node, point, comparePins, catalog, resolvingLink);
  const before = prefix(original);
  const after = prefix(alternative);
  if (!before || !after) return false;
  if (matchesRecord(before, after)) return true;
  const hasOrigin = [before, after].some(row => [...row.choices,
    ...row.clauses.flatMap(clause => clause.choices)].some(choice =>
    'cards' in choice && choice.fromDeck));
  if (!hasOrigin) return false;
  const state = typeof originalState === 'function' ? originalState(original.id) : originalState;
  return !!state && matchesRecord(prefix(recoverPrefixOrigins(state, original, point, catalog)),
    prefix(recoverPrefixOrigins(state, alternative, point, catalog)));
}
