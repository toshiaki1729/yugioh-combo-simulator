import { checkActivationConditions, checkReservedInstance, checkSelector, findEffectDefinition,
  matchesSummonMethod, type Condition,
  type EffectDefinition, type GameState, type OrderedTrigger, type RecordedOperation }
  from '../core';
import { getBoardCardName } from './board';
import { cardCandidate, readSelection, stopDraft } from './draftQuestions';
import type { DraftFrame, DraftQuestion, Walk } from './draftTypes';
import { hasController, listDraftEffects, pinEffect } from './effectCandidates';
import { moveMessages, refuseMove } from './moveMessages';
import { startActionRecording, type RouteSession } from './routeSession';

function isTrigger(effect: EffectDefinition) {
  const timing = effect.timing.opportunity;
  return timing === 'trigger' || (Array.isArray(timing) && timing.includes('trigger'));
}

type Summon = Extract<RecordedOperation, { kind: 'summon' }>;

function permitsSummonEvent(condition: Condition, route: RouteSession,
  source: GameState['cards'][number], summons: readonly Summon[]): boolean {
  if (condition.kind === 'all') return condition.conditions.every(entry =>
    permitsSummonEvent(entry, route, source, summons));
  if (condition.kind === 'any') return condition.conditions.some(entry =>
    permitsSummonEvent(entry, route, source, summons));
  if (condition.kind !== 'summoned' || condition.selector.relation !== 'effectSource') return true;
  return summons.some(op => matchesSummonMethod(condition.methods, op.method, op.treatedAs)
    && op.card.instanceId === source.instanceId
    && checkSelector(route.state, condition.selector, { ...source, location: op.to },
      route.catalog, 'self', source)?.status !== '条件を満たさない');
}

function getWindowMovements(route: RouteSession) {
  const tip = route.nodes.at(-1)!.executable.lifecycle;
  const start = tip.kind === 'closeChain' ? route.nodes.findIndex(({ executable }) => {
    const point = executable.lifecycle;
    return point.kind === 'activate' && point.link.chainId === tip.chainId;
  }) : route.nodes.length - 1;
  const events = route.nodes.slice(start);
  const operations = events.flatMap(row =>
    row.executable.clauses.flatMap(clause => clause.operations));
  const summons = operations.filter((op): op is Summon => op.kind === 'summon');
  const moved = new Set(operations.flatMap(op => {
    if (op.kind === 'summon') {
      return [op.card.instanceId, ...op.materials.map(material => material.card.instanceId)];
    }
    if (op.kind === 'attach' || op.kind === 'move') return [op.card.instanceId];
    if (op.kind === 'detach') return [op.material];
    if ('results' in op) {
      return op.results.map(result =>
        result.kind === 'unknown' ? result.resultId : result.instanceId);
    }
    return [];
  }));
  return { moved, summons };
}

function listWindowTriggers(frame: DraftFrame, route: RouteSession) {
  if (!route.catalog.cards.some(card => card.effects.some(isTrigger))) return [];
  const { moved, summons } = getWindowMovements(route);
  const candidates = [];
  for (const card of route.state.cards) {
    const { location, instanceId } = card;
    if (location.zone === 'side' || location.zone === 'deck') continue;
    const canRequest = 'occurrenceId' in location || location.zone === 'graveyard'
      || location.zone === 'hand';
    if (!hasController(card, 'self')) continue;
    const candidate = cardCandidate(frame, card);
    const effects = listDraftEffects(route, candidate.card, 'self', true)
      .filter(row => isTrigger(row.definition) && !row.diagnostic);
    const entries = summons.filter(op => 'occurrenceId' in location
      && op.to.occurrenceId === location.occurrenceId);
    const unique = new Map(effects.map(row => [row.definition, row.finding]));
    for (const [definition, finding] of unique) {
      const movedHere = moved.has(instanceId);
      if (!movedHere && !canRequest) continue;
      if (!definition.conditions.every(entry => permitsSummonEvent(entry, route, card, entries))) {
        continue;
      }
      const effect = pinEffect(definition);
      const reserved = card.location.zone === 'hand'
        && checkReservedInstance(route.state, card.instanceId, [], 'reserved-hand-choice');
      const phaseIssue = !definition.timing.phases.includes(route.state.phase)
        && refuseMove('trigger-phase-invalid', ['lifecycle', 'triggerOrder'], candidate.label);
      const issue = phaseIssue || reserved;
      candidates.push({ ...candidate, id: JSON.stringify([card.instanceId, effect]), effect,
        effectLabel: effect.printedLabel ?? undefined,
        ...(finding && { finding }),
        ...(issue && { diagnostic: issue.diagnostic }),
        moved: movedHere });
    }
  }
  return candidates.sort((a, b) => Number(b.moved) - Number(a.moved));
}

/** 確認画面で順番を指定したときだけ、同じ ID と操作列でその手を確定し直す。 */
export function* orderWindowTriggers(frame: DraftFrame, route: RouteSession): Walk<RouteSession> {
  const tip = route.nodes.at(-1)!.executable;
  if (tip.lifecycle.kind !== 'procedure' && tip.lifecycle.kind !== 'closeChain') return route;
  const candidates = listWindowTriggers(frame, route);
  if (!candidates.length) return route;
  const recent = candidates.filter(row => row.moved);
  const more = { id: 'other-triggers', label: moveMessages.otherTriggers };
  const options = recent.length === candidates.length ? recent : [...recent, more];
  const question: DraftQuestion = { kind: 'triggerOrder', minimum: 0, maximum: options.length,
    candidates: options, notice: moveMessages.triggerOrder };
  const initial = yield* readSelection(frame, yield { ...question, isOptional: true },
    options, 0, options.length);
  const selected = initial.filter(row => 'effect' in row);
  const moreAt = initial.findIndex(row => row.id === more.id);
  if (moreAt >= 0) {
    const rest = candidates.filter(row => !selected.some(chosen => chosen.id === row.id));
    const answer = yield { ...question, candidates: rest, maximum: rest.length };
    const extra = yield* readSelection(frame, answer, rest, 0, rest.length);
    selected.splice(moreAt, 0, ...extra);
  }
  if (!selected.length) return route;
  const order: OrderedTrigger[] = selected.map(row => ({ source: row.card, effect: row.effect }));
  // 後続の発動条件は、先に発動する効果のコストを払った後の盤面で確かめる。
  const [first] = order;
  const definition = findEffectDefinition(route.catalog, first.effect)!;
  const condition = checkActivationConditions(route.state, route.catalog, definition, 'self',
    first.source, null, { getName: identity => getBoardCardName(route, identity) });
  if (condition.kind === 'disproved') {
    return yield* stopDraft({ ...condition.finding, status: condition.status });
  }
  const recording = startActionRecording(frame.session);
  for (const { executable, historical } of route.nodes.slice(frame.session.nodes.length)) {
    const { lifecycle, versions, ...fields } = executable;
    const isTip = executable.id === tip.id;
    const definitions = [...versions.definitions];
    const isDescribed = lifecycle.kind === 'procedure' && lifecycle.description;
    for (const { effect } of isTip && !isDescribed ? order : []) {
      const exists = definitions.some(row => row.konamiId === effect.konamiId
        && row.domain === effect.domain && row.effectKey === effect.effectKey);
      if (!exists) definitions.push(effect);
    }
    if (lifecycle.kind === 'endTurn') return route;
    const failure = recording.record(executable.id, { ...fields, definitions,
      lifecycle: isTip ? { ...tip.lifecycle, triggerOrder: order } : lifecycle,
      summary: historical.summary, checked: historical.judgment.finding.reason });
    if (failure) return yield* stopDraft({ ...failure.diagnostic, status: failure.status });
  }
  const ordered = { ...recording.finish(), counter: route.counter };
  frame.state = ordered.state;
  return ordered;
}
