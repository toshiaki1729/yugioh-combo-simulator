import { checkReservedInstance, type EffectDefinition, type OrderedTrigger } from '../core';
import { cardCandidate, readSelection, stopDraft } from './draftQuestions';
import type { DraftFrame, DraftQuestion, Walk } from './draftTypes';
import { hasController, listDraftEffects, pinEffect } from './effectCandidates';
import { moveMessages, refuseMove } from './moveMessages';
import { startActionRecording, type RouteSession } from './routeSession';

function isTrigger(effect: EffectDefinition) {
  const timing = effect.timing.opportunity;
  return timing === 'trigger' || (Array.isArray(timing) && timing.includes('trigger'));
}

function listWindowTriggers(frame: DraftFrame, route: RouteSession) {
  if (!route.catalog.cards.some(card => card.effects.some(isTrigger))) return [];
  const before = new Map(frame.session.state.cards.map(card => [card.instanceId, card.location]));
  const candidates = [];
  for (const card of route.state.cards) {
    if (card.location.zone === 'side' || !hasController(card, 'self')) continue;
    const candidate = cardCandidate(frame, card);
    const effects = listDraftEffects(route, candidate.card, 'self')
      .filter(row => isTrigger(row.definition) && !row.diagnostic).map(row => row.definition);
    for (const definition of new Set(effects)) {
      const effect = pinEffect(definition);
      const reserved = card.location.zone === 'hand'
        && checkReservedInstance(route.state, card.instanceId, [], 'reserved-hand-choice');
      const phaseIssue = !definition.timing.phases.includes(route.state.phase)
        && refuseMove('trigger-phase-invalid', ['lifecycle', 'triggerOrder'], candidate.label);
      const issue = phaseIssue || reserved;
      candidates.push({ ...candidate, id: JSON.stringify([card.instanceId, effect]), effect,
        effectLabel: effect.printedLabel ?? undefined,
        ...(issue && { diagnostic: issue.diagnostic }),
        moved: before.get(card.instanceId) !== card.location });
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
  const question: DraftQuestion = { kind: 'triggerOrder', minimum: 0, maximum: candidates.length,
    candidates, notice: moveMessages.triggerOrder };
  const answer = yield question;
  const selected = yield* readSelection(frame, answer, candidates, 0, candidates.length);
  if (!selected.length) return route;
  const order: OrderedTrigger[] = selected.map(row => ({ source: row.card, effect: row.effect }));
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
