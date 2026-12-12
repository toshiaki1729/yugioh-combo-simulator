import { listTriggerCandidates, type OrderedTrigger } from '../core';
import { cardCandidate, readSelection, stopDraft } from './draftQuestions';
import type { DraftFrame, DraftQuestion, Walk } from './draftTypes';
import { moveMessages, refuseMove } from './moveMessages';
import { startActionRecording, type RouteSession } from './routeSession';

function listWindowTriggers(frame: DraftFrame, route: RouteSession) {
  return listTriggerCandidates(route.state, route.catalog).flatMap(row => {
    const { card, effect, condition, triggerClass, isRequired, moved } = row;
    const { location, instanceId } = card;
    if (!moved && !isRequired && !('occurrenceId' in location)
      && location.zone !== 'graveyard' && location.zone !== 'hand') return [];
    const candidate = cardCandidate(frame, card);
    const phaseIssue = row.isWrongPhase
      && refuseMove('trigger-phase-invalid', ['lifecycle', 'triggerOrder'], candidate.label);
    const issue = phaseIssue || row.reserved;
    return [{ ...candidate, id: JSON.stringify([instanceId, effect]), effect,
      effectLabel: effect.printedLabel ?? undefined, triggerClass, isRequired, moved,
      ...(condition.kind === 'undecidable'
        && { finding: { ...condition.finding, status: condition.status } }),
      ...(issue && { diagnostic: issue.diagnostic }) }];
  });
}

/** 確認画面で順番を指定したときだけ、同じ ID と操作列でその手を確定し直す。 */
export function* orderWindowTriggers(frame: DraftFrame, route: RouteSession): Walk<RouteSession> {
  const tip = route.nodes.at(-1)!.executable;
  if (tip.lifecycle.kind !== 'procedure' && tip.lifecycle.kind !== 'closeChain') return route;
  const candidates = listWindowTriggers(frame, route);
  if (!candidates.length) return route;
  const minimum = candidates.filter(row => row.isRequired).length;
  const recent = minimum ? candidates : candidates.filter(row => row.moved);
  const more = { id: 'other-triggers', label: moveMessages.otherTriggers };
  const options = recent.length === candidates.length ? recent : [...recent, more];
  const question: DraftQuestion = { kind: 'triggerOrder', minimum, maximum: options.length,
    candidates: options, notice: moveMessages.triggerOrder };
  const initial = yield* readSelection(frame, yield { ...question, isOptional: !minimum },
    options, minimum, options.length);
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
