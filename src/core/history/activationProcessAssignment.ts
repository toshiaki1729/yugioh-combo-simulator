import type { InstanceId, Player } from '../identifiers';
import type { RecordedOperation } from '../operations/operations';
import { unnamedCardsDiagnostic } from '../operations/operationMessages';
import { hasMaterialHost } from '../operations/relocationDestination';
import type { FieldOccurrence, FieldPlacement, LocatedCard } from '../state/cards';
import type { GameState } from '../state/gameState';
import { isField, matchesOccurrence, sharesSlot } from '../state/locations';
import { compareRecordedReferences } from '../state/recordedCards';
import { readProcessDomain, type CardProcess, type ProcessContext, type ResolvedProcess }
  from './activationProcessFacts';
import { matchInstances } from '../state/instanceAssignments';
import { releasedMaterials } from './activationProcessWitness';
import { combine, type Verdict } from './evaluateConditions';
import { getReplacedFieldSpell } from '../operations/fieldSpellReplacement';
import { isEvaluatorAtLeast } from './history';

type Domain = ReturnType<typeof readProcessDomain>;

const no = { kind: 'disproved' } as const;
/** 同時に必要な札・枠・重ね先と、その割り当てで選んだ個体。 */
export interface Assignment {
  ids: InstanceId[];
  places: FieldPlacement[];
  normal: Player[];
  vacancies: InstanceId[];
  leaving: InstanceId[];
  operands: LocatedCard[];
  subjects: InstanceId[];
  chosenMaterials: readonly InstanceId[];
  availableHosts: readonly FieldOccurrence[];
  requiredHosts: readonly FieldOccurrence[];
}

function keepsSubjectInPlace(process: CardProcess) {
  return process.action.kind === 'reveal' || process.action.kind === 'negateInstance';
}

/** 同じ選択を複数の操作で消費する場合は、空の選択だけが成立し得る。 */
export function bindSimultaneousChoices(processes: readonly ResolvedProcess[],
  canShareSubjects = false) {
  const uses = new Map<string, number>();
  for (const process of processes) {
    if (process.kind !== 'cards') continue;
    if (!canShareSubjects || !keepsSubjectInPlace(process)) countUses(process.choiceId, 1);
    countUses(process.materials?.choiceId, process.bound?.length ?? process.minimum);
  }
  const shared = new Set([...uses].filter(([, count]) => count > 1).map(([key]) => key));
  if (!shared.size) return processes;
  const bound: ResolvedProcess[] = [];
  for (const process of processes) {
    if (process.kind !== 'cards') {
      bound.push(process);
      continue;
    }
    const { materials } = process;
    const sharesSubject = process.choiceId && shared.has(process.choiceId);
    const sharesMaterials = materials?.choiceId && shared.has(materials.choiceId);
    if (sharesSubject && (process.minimum || process.bound?.length)) return;
    if (sharesMaterials && (process.bound?.length ?? process.minimum) > 0
      && (materials.minimum || materials.bound?.length)) return;
    bound.push({ ...process, bound: sharesSubject ? [] : process.bound,
      materials: sharesMaterials ? { ...materials, bound: [] } : materials });
  }
  return bound;

  function countUses(key: string | undefined, count: number) {
    if (key) uses.set(key, (uses.get(key) ?? 0) + count);
  }
}

/** 同じ選択を参照し、札を動かさない節は、確保した個体に対して操作を確認する。 */
export function checkSharedSubjects(processes: readonly ResolvedProcess[],
  validate: (steps: readonly ResolvedProcess[]) => Verdict): Verdict {
  const assigned = new Set<string>();
  for (const step of processes) {
    if (step.kind !== 'cards') continue;
    if (step.choiceId && !keepsSubjectInPlace(step)) assigned.add(step.choiceId);
    if (step.materials && (step.bound?.length ?? step.minimum) > 0) {
      assigned.add(step.materials.choiceId);
    }
  }
  const shared: CardProcess[] = [];
  const group = processes.filter(step => {
    if (step.kind !== 'cards' || !keepsSubjectInPlace(step) || !step.choiceId) return true;
    if (assigned.has(step.choiceId)) {
      shared.push(step);
      return false;
    }
    assigned.add(step.choiceId);
    return true;
  });
  let result = validate(group);
  for (const step of shared) {
    if (result.kind === 'disproved') return result;
    result = combine('all', [result, validate([step])]);
    // 発動時の選択をまだ受け取っていない段階では、別々の成功で同じ個体とは証明できない。
    if (!step.bound) {
      result = combine('all', [result, { kind: 'undecidable', cause: 'unsupported' }]);
    }
  }
  return result;
}

/** 試す操作の札と行き先を確保し、同じ資源の二重使用を除く。 */
export function allocate(context: ProcessContext, used: Assignment, operand: LocatedCard,
  operation: RecordedOperation): Assignment | Verdict {
  const ids = [operand.instanceId, ...releasedMaterials(context.state, operation)
    .map(card => card.instanceId)];
  const replaced = isEvaluatorAtLeast(context.evaluator, '7') && operation.kind === 'move'
    && operation.reason === 'place' && operation.cause === 'effect'
    ? getReplacedFieldSpell(context.state, operation) : undefined;
  if (replaced) ids.push(replaced.instanceId);
  if (operation.kind === 'summon') ids.push(...operation.materials.map(row => row.card.instanceId));
  const to = 'to' in operation && isField(operation.to) ? operation.to : undefined;
  if (to && used.places.some(place => sharesSlot(place, to))) return no;
  const normal = used.normal;
  if (operation.kind === 'summon' && operation.method === 'normal') {
    const player = operation.to.controller;
    const spent = normal.filter(controller => player === controller).length;
    if (spent >= context.state.players[player].normalSummonsRemaining) return no;
  }
  for (const id of ids) {
    const overlap = used.ids.map(other =>
      compareRecordedReferences(context.state, id, other));
    if (overlap.includes('same')) return no;
    if (overlap.includes('possible')) {
      return { kind: 'undecidable', cause: 'fact',
        finding: unnamedCardsDiagnostic(context.state, [id]) };
    }
  }
  const leaving = operation.kind === 'summon' ? operation.materials.map(row => row.card.instanceId)
    : [];
  if (replaced) leaving.push(replaced.instanceId);
  const relocates = 'to' in operation || operation.kind === 'attach';
  if (isField(operand.location) && relocates && !(to && sharesSlot(operand.location, to))) {
    leaving.push(operand.instanceId);
  }
  const occupant = !replaced && to && context.state.cards.find(row =>
    row.instanceId !== operand.instanceId
    && isField(row.location) && sharesSlot(row.location, to));
  return { ...used, subjects: [...used.subjects, operand.instanceId],
    leaving: [...used.leaving, ...leaving],
    vacancies: occupant ? [...used.vacancies, occupant.instanceId] : used.vacancies,
    ids: [...used.ids, ...ids], places: to ? [...used.places, to] : used.places,
    operands: [...used.operands, operand, ...operation.kind === 'summon'
      ? operation.materials.map(row => row.card) : []],
    normal: operation.kind === 'summon' && operation.method === 'normal'
      ? [...normal, operation.to.controller] : normal };
}

/** 同時に重ねる素材には、その組のどの操作でも場から消えない重ね先が必要。 */
export function retainMaterialHosts(used: Assignment, operation: RecordedOperation,
  after: GameState, evaluator: string): Assignment | undefined {
  const host = operation.kind === 'attach' ? operation.host
    : 'to' in operation && operation.to.zone === 'material' && operation.to.host;
  const requiredHosts = host ? [...used.requiredHosts, host] : used.requiredHosts;
  const availableHosts = used.availableHosts.filter(ref => hasMaterialHost(after, ref, evaluator));
  if (requiredHosts.some(ref => !availableHosts.some(row => matchesOccurrence(row, ref)))) return;
  return { ...used, availableHosts, requiredHosts };
}

type Demand = { process: ResolvedProcess; bound?: InstanceId; domain?: Domain };

/** 同時に必要な操作ごとに、選べる個体の割り当てを準備する。 */
export function buildDemands(processes: readonly ResolvedProcess[], context: ProcessContext,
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
