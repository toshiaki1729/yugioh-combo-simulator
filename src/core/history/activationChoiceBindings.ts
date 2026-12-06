import type { InstanceId } from '../identifiers';
import type { LocatedCard } from '../state/cards';
import { intersectSelectors } from '../judgment/intersectSelectors';
import { unnamedCardsDiagnostic } from '../operations/operationMessages';
import { getHiddenOrigin } from '../state/confirmDeckSelection';
import { matchInstances } from '../state/instanceAssignments';
import { compareRecordedReferences } from '../state/recordedCards';
import { confirmRecordedSelections } from '../state/recordedSelection';
import { couldChangeChoiceBoard } from './activationChoiceDependencies';
import type { ChoiceCheckpoint } from './activationChoicePlan';
import { chooseCardSets } from './activationOperationFacts';
import { checkProcessCount, type CardProcess, type ProcessContext, type ResolvedProcess }
  from './activationProcessFacts';
import { hasPersistentProhibition } from './activationProcessRestrictions';
import { trialFailure } from './activationProcessWitness';
import { combine, type Verdict } from './evaluateConditions';
import { activationContractMessages as messages } from './historyMessages';
import { takeSearchStep } from './responseSearch';
import { listSelectableCards } from './responseSelection';
import { getRespondedLink, readPresence } from './responseBinding';

type Bindings = ReadonlyMap<string, readonly InstanceId[]>;
type Continue = (context: ProcessContext, choices: Bindings) => Verdict;
type Selections = Extract<ChoiceCheckpoint, { kind: 'select' }>['selections'];
const no = { kind: 'disproved' } as const;

/** 節の対象と召喚素材に、その選択を宣言した時点の個体を渡す。 */
export function bindProcessChoices(step: CardProcess, choices: Bindings): CardProcess {
  const { choiceId, materials } = step;
  const selected = choiceId ? choices.get(choiceId) : undefined;
  return { ...step, bound: step.bound ?? selected,
    selection: selected ? intersectSelectors(step.action.selector) : step.selection,
    materials: materials && { ...materials, bound: materials.bound
      ?? choices.get(materials.choiceId) } };
}

/** 手順に必要な選択を先に確定し、候補ごとの盤面と個体の対応を後続の試算へ渡す。 */
export function visitResolutionChoices(context: ProcessContext, events: readonly ChoiceCheckpoint[],
  processes: readonly ResolvedProcess[], choices: Bindings, next: Continue): Verdict {
  const [event, ...rest] = events;
  if (!event) return next(context, choices);
  if (event.kind === 'presence') {
    const { state, link, catalog, evaluator, declaredName } = context;
    const fact = readPresence(state, event.clause, link, getRespondedLink(state, link),
      link.committedAt, evaluator, catalog, declaredName);
    return fact.kind === 'satisfied'
      ? visitResolutionChoices(context, rest, processes, choices, next) : fact;
  }
  if (event.kind === 'gap' && !couldChangeChoiceBoard(context, event.clause, event.reads,
    event.hasUnrecordedOccupant)) {
    return visitResolutionChoices(context, rest, processes, choices, next);
  }
  if (event.kind === 'missing' || event.kind === 'gap') {
    if (hasPersistentProhibition(context, processes)) return no;
    return { kind: 'undecidable', cause: 'unsupported', reason: messages.choiceSequence };
  }
  if (event.kind !== 'select') return no;
  const { selections } = event;
  if (selections.length > 1 && !canAssignChoices(context, selections)) return no;
  return select(0, choices, []);

  function select(index: number, chosen: Bindings, cards: readonly LocatedCard[]): Verdict {
    const ids = cards.map(card => card.instanceId);
    if (index === selections.length) {
      const origins = cards.map(card => getHiddenOrigin(card.location));
      const bound = confirmRecordedSelections(context.state, origins, ids, context.catalog,
        context.evaluator);
      if (!bound.ok) return trialFailure(bound);
      return visitResolutionChoices({ ...context, state: bound.value }, rest, processes, chosen,
        next);
    }
    const { choice, id } = selections[index];
    const fixed: (readonly InstanceId[])[] = [];
    for (const step of processes) {
      if (step.kind !== 'cards') continue;
      if (step.choiceId === id && step.bound) fixed.push(step.bound);
      if (step.materials?.choiceId === id && step.materials.bound) fixed.push(step.materials.bound);
    }
    return trySelections(context, choice, fixed, ids, picked => {
      const bindings = new Map(chosen).set(id, picked.map(card => card.instanceId));
      return select(index + 1, bindings, [...cards, ...picked]);
    });
  }
}

// 不明なドローの枠が別々でも、条件に合う元のカードが同じなら二枚分にはならない。
function canAssignChoices(context: ProcessContext, selections: Selections) {
  const slots: InstanceId[][] = [], originals: InstanceId[][] = [];
  for (const { choice } of selections) {
    const places: InstanceId[] = [], cards = new Set<InstanceId>();
    const availability = checkProcessCount(context, choice.selector, choice.minimum, {
      observeMatch(slot, ids) {
        places.push(slot);
        ids.forEach(id => cards.add(id));
      },
    });
    if (availability.kind === 'disproved') return false;
    const candidates = [...cards];
    for (let i = 0; i < choice.minimum; i++) {
      slots.push(places);
      originals.push(candidates);
    }
  }
  return !!matchInstances(slots) && !!matchInstances(originals);
}

function trySelections(context: ProcessContext, choice: Selections[number]['choice'],
  fixed: readonly (readonly InstanceId[])[], earlier: readonly InstanceId[],
  next: (cards: readonly LocatedCard[]) => Verdict): Verdict {
  const { state, catalog, link, evaluator, declaredName, triggerSource } = context;
  const { minimum } = choice;
  const count = fixed[0]?.length;
  if (count !== undefined && (count < minimum || count > choice.maximum
    || fixed.some(ids => ids.length !== count))) return no;
  const slots = new Set<InstanceId>();
  const availability = checkProcessCount(context, choice.selector, count ?? minimum,
    { excluded: earlier, observeMatch: slot => slots.add(slot) });
  if (availability.kind === 'disproved') return no;
  const { selected, possible } = listSelectableCards(state, choice.selector, catalog, link, false,
    undefined, declaredName, triggerSource, evaluator);
  const isCandidate = (id: InstanceId) => !earlier.some(other =>
    compareRecordedReferences(state, id, other) === 'same') && fixed.every(ids => ids.some(other =>
    compareRecordedReferences(state, id, other) !== 'different'));
  const issues = new Map(possible.map(({ card, issue }) => [card, trialFailure(issue)]));
  const candidates = [...selected, ...issues.keys()].filter(card => isCandidate(card.instanceId));
  for (const card of candidates) slots.delete(card.instanceId);
  const missing = [...slots].filter(isCandidate);
  let result: Verdict = no;
  if (missing.length) {
    result = availability.kind === 'undecidable' ? availability
      : { kind: 'undecidable', cause: 'fact', finding: unnamedCardsDiagnostic(state, missing) };
  }
  const maximum = Math.min(count ?? choice.maximum, candidates.length);
  for (let size = count ?? minimum; size <= maximum; size++) {
    for (const cards of chooseCardSets(candidates, size)) {
      if (!takeSearchStep(context.search)) return { kind: 'undecidable', cause: 'unsupported' };
      const ids = cards.map(card => card.instanceId);
      const matches = fixed.flatMap(set => set.map(ref =>
        ids.map(card => compareRecordedReferences(state, ref, card))));
      if (matches.some(row => row.every(match => match === 'different'))) continue;
      if (matches.some(row => !row.includes('same'))) {
        result = { kind: 'undecidable', cause: 'fact',
          finding: unnamedCardsDiagnostic(state, ids) };
        continue;
      }
      const overlap = ids.flatMap((id, i) => [...earlier, ...ids.slice(0, i)].map(other =>
        compareRecordedReferences(state, id, other)));
      if (overlap.includes('same')) continue;
      const checks = cards.flatMap(card => issues.get(card) ?? []);
      if (overlap.includes('possible')) checks.push({ kind: 'undecidable', cause: 'fact',
        finding: unnamedCardsDiagnostic(state, [...earlier, ...ids]) });
      const trial = combine('all', [next(cards), ...checks], state);
      if (trial.kind === 'satisfied' || context.search?.exhausted) return trial;
      result = combine('any', [result, trial], state);
    }
  }
  return result;
}
