import { planResolutionChoices } from './activationChoicePlan';
import { bindProcessChoices, visitResolutionChoices } from './activationChoiceBindings';
import type { InstanceId } from '../identifiers';
import { checkSelector } from '../judgment/checkSelector';
import { hasPersistentProhibition } from './activationProcessRestrictions';
import { takeSearchStep } from './responseSearch';
import type { GameState } from '../state/gameState';
import { compareRecordedReferences } from '../state/recordedCards';
import { confirmRecordedSelections } from '../state/recordedSelection';
import { matchInstances } from '../state/instanceAssignments';
import { allocate, bindSimultaneousChoices, checkSharedSubjects,
  retainMaterialHosts, type Assignment } from './activationProcessAssignment';
import { listProcessOperations, listMaterialHosts } from './activationOperationFacts';
import { prepareOperand, applyDeckTopWitness, applyWitness, trialFailure }
  from './activationProcessWitness';
import { readProcessDomain, type CardProcess, type ProcessContext,
  type ResolvedProcess } from './activationProcessFacts';
import { combine, type Verdict } from './evaluateConditions';

const yes = { kind: 'satisfied' } as const;
const no = { kind: 'disproved' } as const;
type Domain = ReturnType<typeof readProcessDomain>;
type Demand = { process: ResolvedProcess; bound?: InstanceId; domain?: Domain };

function buildDemands(processes: readonly ResolvedProcess[], context: ProcessContext,
  simultaneous: boolean) {
  const demands: Demand[] = [];
  for (const process of processes) {
    if (process.kind === 'deckTop') { demands.push({ process }); continue; }
    const count = process.bound?.length ?? process.minimum;
    if (count < process.minimum) return no;
    const domain = simultaneous ? readProcessDomain(context, process) : undefined;
    if (domain?.availability.kind === 'disproved') return no;
    if (domain?.availability.kind === 'undecidable' && !domain.slots.length) {
      return domain.availability;
    }
    for (let index = 0; index < count; index++) {
      demands.push({ process, bound: process.bound?.[index], domain });
    }
  }
  const domains = demands.flatMap(row => row.domain ?? []);
  if (!matchInstances(domains.map(row => row.slots))
    || !matchInstances(domains.map(row => row.originals))) return no;
  return demands;
}

/** 順番のある処理は直前の試算を引き継ぎ、同時の処理は同じ盤面を共有する。 */
export function checkProcessGroup(context: ProcessContext | undefined,
  processes: readonly ResolvedProcess[], order: 'ordered' | 'simultaneous' | 'distinct'): Verdict {
  const simultaneous = order !== 'ordered';
  const canShareSubjects = order === 'simultaneous';
  const steps = simultaneous ? bindSimultaneousChoices(processes, canShareSubjects) : processes;
  if (!steps) return no;
  if (!context) return { kind: 'undecidable', cause: 'unsupported' };
  const schedule = planResolutionChoices(context, steps, simultaneous);
  if (schedule.size && hasPersistentProhibition(context, steps)) return no;
  const initial = new Map<string, readonly InstanceId[]>();
  if (simultaneous) {
    return visitResolutionChoices(context, schedule.get(0) ?? [], steps, initial, (facts, chosen) =>
      searchSimultaneousCounts(facts, steps.map(step => step.kind === 'cards'
        ? bindProcessChoices(step, chosen) : step), canShareSubjects));
  }
  return ordered(context, 0, initial);

  function ordered(facts: ProcessContext, index: number,
    choices: ReadonlyMap<string, readonly InstanceId[]>): Verdict {
    if (index === processes.length) return yes;
    const step = processes[index];
    const events = schedule.get(index) ?? [];
    return visitResolutionChoices(facts, events, processes.slice(index), choices, (bound, seen) => {
      if (step.kind === 'deckTop') {
        const trial = applyDeckTopWitness(bound, step.action);
        return 'kind' in trial ? trial : ordered({ ...bound, state: trial }, index + 1, seen);
      }
      const process = bindProcessChoices(step, seen);
      return searchOrderedCounts(bound, process, (state, assignment) => {
        const recorded = new Map(seen);
        if (step.choiceId && !seen.has(step.choiceId)) {
          recorded.set(step.choiceId, assignment.subjects);
        }
        if (step.materials && !seen.has(step.materials.choiceId)) {
          recorded.set(step.materials.choiceId, assignment.chosenMaterials);
        }
        return ordered({ ...bound, state }, index + 1, recorded);
      });
    });
  }
}

function searchOrderedCounts(context: ProcessContext, process: CardProcess,
  next: (state: GameState, assignment: Assignment) => Verdict): Verdict {
  const limit = process.bound ? process.minimum : process.maximum ?? process.minimum;
  const maximum = Math.min(limit, context.state.cards.length);
  let pending: Verdict = no;
  for (let count = process.minimum; count <= maximum; count++) {
    const steps = bindSimultaneousChoices([{ ...process, minimum: count }]);
    if (!steps) continue;
    const trial = searchProcesses(context, steps, false, next);
    if (trial.kind === 'satisfied' || context.search?.exhausted) return trial;
    pending = combine('any', [pending, trial]);
  }
  return pending;
}

function searchSimultaneousCounts(context: ProcessContext, processes: readonly ResolvedProcess[],
  canShareSubjects: boolean, start = 0): Verdict {
  for (let i = start; i < processes.length; i++) {
    const process = processes[i];
    if (process.kind !== 'cards' || process.bound || process.maximum === undefined
      || process.maximum <= process.minimum) continue;
    let result = searchSimultaneousCounts(context, processes, canShareSubjects, i + 1);
    const maximum = Math.min(process.maximum, context.state.cards.length);
    for (let count = process.minimum + 1; count <= maximum; count++) {
      if (result.kind === 'satisfied' || context.search?.exhausted) return result;
      if (!takeSearchStep(context.search)) return { kind: 'undecidable', cause: 'unsupported' };
      const selected = [...processes];
      selected[i] = { ...process, minimum: count };
      const bound = bindSimultaneousChoices(selected, canShareSubjects);
      if (bound) result = combine('any', [result,
        searchSimultaneousCounts(context, bound, canShareSubjects, i + 1)]);
    }
    return result;
  }
  const validate = (steps: readonly ResolvedProcess[]) => searchProcesses(context, steps, true);
  return canShareSubjects && processes.length > 1
    ? checkSharedSubjects(processes, validate) : validate(processes);
}

function searchProcesses(context: ProcessContext, processes: readonly ResolvedProcess[],
  simultaneous: boolean, continueWith?: (state: GameState, assignment: Assignment) => Verdict) {
  const limited = { kind: 'undecidable', cause: 'unsupported' } as const;
  const demands = buildDemands(processes, context, simultaneous);
  if (!Array.isArray(demands)) return demands;
  const requests = demands;
  const vacatable = new Set(demands.flatMap(({ process, domain }) => {
    if (process.kind !== 'cards') return [];
    const materials = process.materials?.bound?.length === 0 ? []
      : process.materials?.selector.zones ?? [];
    const subjects = process.action.kind === 'move' || process.action.kind === 'attach'
      ? domain?.slots ?? [] : [];
    return [...subjects, ...context.state.cards.filter(card =>
      materials.includes(card.location.zone)).map(card => card.instanceId)];
  }));
  const needsHosts = simultaneous && processes.some(row => row.kind === 'cards'
    && (row.action.kind === 'attach'
      || (row.action.kind === 'move' && row.action.to === 'material')));
  const empty: Assignment = { ids: [], places: [], normal: [], subjects: [], chosenMaterials: [],
    availableHosts: needsHosts ? [...listMaterialHosts(context.state)] : [], requiredHosts: [],
    operands: [], vacancies: [], leaving: [] };
  return search(0, context.state, empty);

  function search(index: number, state: GameState, used: Assignment): Verdict {
    if (index === requests.length) {
      if (used.vacancies.some(id => !used.leaving.includes(id))) return no;
      if (used.operands.length > 1) {
        const origins = used.operands.map(({ location }) =>
          location.zone === 'hand' || location.zone === 'deck'
            ? { zone: location.zone, player: location.player } as const : null);
        const matched = confirmRecordedSelections(context.state, origins,
          used.operands.map(row => row.instanceId), context.catalog, context.evaluator);
        if (!matched.ok) return trialFailure(matched);
      }
      return continueWith ? continueWith(state, used) : yes;
    }
    const { process, bound, domain } = requests[index];
    const facts = { ...context, state };
    if (process.kind === 'deckTop') {
      const trial = applyDeckTopWitness(facts, process.action);
      if ('kind' in trial) return trial;
      return search(index + 1, trial, used);
    }
    const remaining = !simultaneous && process.bound && process.bound.length > 1
      ? process.bound.filter(id => !used.subjects.includes(id)) : [bound];
    let result: Verdict = no;
    for (const id of remaining) {
      const trial = tryOperands(facts, process, id, domain, used, index);
      if (trial.kind === 'satisfied' || context.search?.exhausted) return trial;
      result = combine('any', [result, trial]);
    }
    return result;
  }

  function tryOperands(facts: ProcessContext, process: CardProcess, bound: InstanceId | undefined,
    domain: Domain | undefined, used: Assignment, index: number): Verdict {
    const options = domain ?? readProcessDomain(facts, { ...process,
      minimum: 1, bound: bound ? [bound] : undefined });
    if (options.availability.kind === 'disproved') return no;
    let pending: Verdict = no;
    for (const card of options.candidates) {
      if (!takeSearchStep(context.search)) return limited;
      if (bound && compareRecordedReferences(facts.state, bound, card.instanceId) !== 'same') {
        continue;
      }
      const prepared = prepareOperand(facts, bound ? { ...card, instanceId: bound } : card);
      if (!prepared) continue;
      if (!prepared.ok) { pending = combine('any', [pending, trialFailure(prepared)]); continue; }
      const result = tryOperations({ ...facts, state: prepared.value }, process, prepared.card,
        used, index);
      if (result.kind === 'satisfied') return options.availability;
      pending = combine('any', [pending, result]);
    }
    if (options.availability.kind === 'undecidable') {
      return combine('any', [options.availability, pending]);
    }
    return pending;
  }

  function tryOperations(facts: ProcessContext, process: CardProcess,
    card: GameState['cards'][number], used: Assignment, index: number): Verdict {
    const { state, catalog, link, evaluator, declaredName, triggerSource } = facts;
    const { selector, additionalRelation } = process.selection!;
    const issue = checkSelector(state, selector, card, catalog, link.actor, link.source,
      declaredName, triggerSource, undefined, evaluator)
      ?? (additionalRelation && checkSelector(state, { ...selector, relation: additionalRelation },
        card, catalog, link.actor, link.source, declaredName, triggerSource, undefined, evaluator));
    if (issue) return trialFailure(issue);
    let pending: Verdict = no;
    for (const candidate of listProcessOperations(facts, process, card)) {
      if (!takeSearchStep(context.search)) return limited;
      if ('diagnostic' in candidate) {
        pending = combine('any', [pending, trialFailure(candidate)]);
        continue;
      }
      const operation = 'summon' in candidate ? candidate.summon : candidate;
      const assigned = allocate(simultaneous ? context : facts,
        simultaneous ? used : { ...used, normal: [], places: [] }, card, operation);
      if ('kind' in assigned) { pending = combine('any', [pending, assigned]); continue; }
      const vacancy = simultaneous && assigned.vacancies.length > used.vacancies.length
        ? assigned.vacancies.at(-1) : undefined;
      if (vacancy && !vacatable.has(vacancy)) continue;
      const trial = applyWitness(facts, operation, vacancy,
        process.action.kind === 'move' && process.action.grantsSetTurnActivation);
      const issue = !trial.ok ? trial : trial.judgment && trial.judgment.status !== '合法'
        && { ...trial.judgment, diagnostic: trial.judgment.finding };
      if (issue) { pending = combine('any', [pending, trialFailure(issue)]); continue; }
      if (!trial.ok) continue;
      const next = needsHosts ? retainMaterialHosts(assigned, operation, trial.value, evaluator)
        : assigned;
      if (!next) continue;
      if ('summon' in candidate) next.chosenMaterials = candidate.chosenMaterials;
      const result = search(index + 1, simultaneous ? context.state : trial.value, next);
      if (result.kind === 'satisfied') return result;
      pending = combine('any', [pending, result]);
    }
    return pending;
  }
}

