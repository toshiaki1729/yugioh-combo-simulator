import type { ChoiceDefinition, EffectClause } from '../catalog/definitions';
import { getFieldPlacementSide, getPresenceReads, getProcessReads, getSelectorReads,
  type BoardRead }
  from './activationChoiceDependencies';
import { bindMaterialSelector } from '../judgment/checkSelector';
import type { ProcessContext, ResolvedProcess } from './activationProcessFacts';
import { combine, type Verdict } from './evaluateConditions';
import { takeSearchStep } from './responseSearch';

type Selection = Extract<ChoiceDefinition, { minimum: number }>;
type Option = Extract<ChoiceDefinition, { kind: 'option' }>;
type Outcomes = ReadonlyMap<string, 'applied' | 'inactive'>;

/** 必要な解決時の選択肢を一つずつ固定し、取り決め全体で同じ選択を使う。 */
export function tryResolutionOptions(context: ProcessContext,
  evaluate: (facts: ProcessContext) => Verdict): Verdict {
  if (!context.effect.clauses.some(row => row.phase === 'resolution'
    && row.choices.some(choice => choice.kind === 'option'))) return evaluate(context);
  const selected = new Map<Option, string>();
  function visit(): Verdict {
    let pending: Option | undefined;
    const result = evaluate({ ...context, readResolutionOption(choice) {
      if (choice.optionKeys.length === 1) return choice.optionKeys[0];
      const value = selected.get(choice);
      if (value === undefined) pending ??= choice;
      return value;
    } });
    if (!pending || result.kind !== 'undecidable' || context.search?.exhausted) return result;
    let best: Verdict = { kind: 'disproved' };
    for (const value of pending.optionKeys) {
      if (!takeSearchStep(context.search)) return { kind: 'undecidable', cause: 'unsupported' };
      selected.set(pending, value);
      const trial = visit();
      selected.delete(pending);
      if (trial.kind === 'satisfied' || context.search?.exhausted) return trial;
      best = combine('any', [best, trial], context.state);
    }
    return best;
  }
  return visit();
}

/** 宣言時の盤面で選ぶ札と、取り決めに含まれず盤面を再現できない手順を区別する。 */
export type ChoiceCheckpoint = { kind: 'select'; selections: { id: string; choice: Selection }[] }
  | { kind: 'presence'; clause: EffectClause }
  | { kind: 'gap'; clause: EffectClause; reads: BoardRead[]; hasUnrecordedOccupant: boolean }
  | { kind: 'missing' | 'inactive' };

function checkOptionGuard(context: ProcessContext, clause: EffectClause,
  guard: NonNullable<EffectClause['whenOption']>, outcomes: Outcomes) {
  const origin = context.effect.clauses.find(row => row.phase !== 'procedure'
    && row.choices.some(choice => choice.key === guard.choiceKey));
  if (origin?.phase === 'resolution') {
    const status = outcomes.get(origin.key);
    if (origin !== clause && status !== 'applied') return status ?? 'missing';
    const choice = origin.choices.find(choice => choice.key === guard.choiceKey);
    const option = choice?.kind === 'option' ? context.readResolutionOption?.(choice) : undefined;
    if (option === undefined) return 'missing';
    if (option !== guard.optionKey) return 'inactive';
    return;
  }
  const selected = context.activationClauses?.flatMap(row => row.choices).find(choice =>
    choice.kind === 'option' && choice.choiceKey === guard.choiceKey);
  if (selected?.kind !== 'option') {
    return origin?.phase === 'activation' && context.activationClauses ? 'inactive' : 'missing';
  }
  if (selected.optionKey !== guard.optionKey) return 'inactive';
}

function checkClauseGuard(context: ProcessContext, clause: EffectClause, outcomes: Outcomes) {
  const prior = clause.requiresApplied;
  if (prior && outcomes.get(prior) === 'inactive') return 'inactive';
  if (clause.whenOption) {
    const status = checkOptionGuard(context, clause, clause.whenOption, outcomes);
    if (status) return status;
  }
  if (!prior || outcomes.get(prior) === 'applied') return;
  if (!context.activationClauses
    || !context.effect.clauses.some(row => row.key === prior && row.phase === 'activation')) {
    return 'missing';
  }
  if (!context.activationClauses.some(row => row.clauseKey === prior)) return 'inactive';
}

/** 参照先と、その参照を有効にする先行の選択節を定義の順に対応付ける。 */
function listChoiceDeclarations(rows: readonly EffectClause[], positions: readonly number[],
  processes: readonly ResolvedProcess[]) {
  const uses = new Map<string, number>();
  for (const [i, step] of processes.entries()) {
    if (step.kind !== 'cards') continue;
    for (const key of [step.choiceId, step.materials?.choiceId]) {
      if (key) uses.set(key, Math.max(uses.get(key) ?? -1, positions[i]));
    }
  }
  const prerequisites = new Set(positions.flatMap(i => rows[i].requiresApplied ?? []));
  const guards = new Set<string>();
  const declarations = new Map<number, ChoiceCheckpoint[]>();
  let lastUse = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const declaresGuard = row.choices.some(choice => choice.kind === 'option'
      && guards.has(choice.key));
    const needsClause = (prerequisites.has(row.key) || declaresGuard)
      && row.capability === 'supported'
      && (row.action.kind === 'choose' || row.action.kind === 'checkPresence');
    const cards = row.choices.flatMap(choice => 'minimum' in choice
      ? [{ id: JSON.stringify([row.key, choice.key]), choice }] : []);
    const last = Math.max(-1, ...cards.map(({ id }) => uses.get(id) ?? -1));
    const step = processes[positions.indexOf(i)];
    const witnessed = new Set<string | undefined>();
    if (step?.kind === 'cards') {
      witnessed.add(step.choiceId);
      // 召喚する個体が 0 枚なら、操作の試算は素材の選択を通らない。
      if ((step.bound?.length ?? step.minimum) > 0) witnessed.add(step.materials?.choiceId);
    }
    const needsOtherCards = step && cards.some(({ id, choice }) =>
      choice.minimum > 0 && !witnessed.has(id));
    if (needsClause || needsOtherCards || last > i) {
      const selections = cards.map(({ id, choice }) => {
        const selector = bindMaterialSelector(choice.selector, row, choice.key);
        return { id, choice: { ...choice, selector } };
      });
      const events: ChoiceCheckpoint[] = selections.length ? [{ kind: 'select', selections }] : [];
      if (needsClause && row.action.kind === 'checkPresence') {
        events.unshift({ kind: 'presence', clause: row });
      }
      if (needsClause && row.choices.some(choice => choice.kind === 'declareName')) {
        events.push({ kind: 'missing' });
      }
      lastUse = Math.max(lastUse, last, i);
      declarations.set(i, events);
      if (row.requiresApplied) prerequisites.add(row.requiresApplied);
    }
    if (row.whenOption && (positions.includes(i) || declarations.has(i))) {
      guards.add(row.whenOption.choiceKey);
    }
  }
  return { declarations, lastUse };
}

function getLaterReads(index: number, declarations: ReadonlyMap<number, ChoiceCheckpoint[]>,
  processes: readonly ResolvedProcess[], positions: readonly number[], simultaneous: boolean) {
  const reads: BoardRead[] = [...declarations].flatMap(([at, items]) => at > index
    ? items.flatMap(item => {
      if (item.kind === 'select') return item.selections.flatMap(({ choice }) =>
        getSelectorReads(choice.selector));
      return item.kind === 'presence' ? getPresenceReads(item.clause) : [];
    }) : []);
  processes.forEach((step, i) => {
    if (simultaneous || positions[i] > index) reads.push(...getProcessReads(step));
  });
  return reads;
}

/** 別の節で使う選択を、効果定義上の宣言位置に対応する試算の手順に割り当てる。 */
export function planResolutionChoices(context: ProcessContext,
  processes: readonly ResolvedProcess[], simultaneous: boolean) {
  const rows = context.effect.clauses.filter(row => row.phase === 'resolution');
  const positions = processes.map(process => rows.findIndex(row => row.key === process.clauseKey));
  const { declarations, lastUse } = listChoiceDeclarations(rows, positions, processes);
  const schedule = new Map<number, ChoiceCheckpoint[]>();
  const outcomes = new Map<string, 'applied' | 'inactive'>();
  const unrecordedFieldOccupants = new Set<'actor' | 'other'>();
  const end = Math.max(lastUse, ...positions);
  for (let index = 0; index <= end; index++) {
    const row = rows[index];
    const picks = declarations.get(index);
    const stepIndex = positions.indexOf(index);
    const listed = stepIndex >= 0;
    const status = checkClauseGuard(context, row, outcomes);
    if (status === 'inactive') {
      outcomes.set(row.key, 'inactive');
    }
    const prerequisite = processes.findIndex(step => step.clauseKey === row.requiresApplied);
    if ((status === 'inactive' && (listed || picks))
      || (!simultaneous && listed && prerequisite > stepIndex)) {
      return new Map<number, ChoiceCheckpoint[]>([[0, [{ kind: 'inactive' }]]]);
    }
    const events: ChoiceCheckpoint[] = status && (listed || picks)
      ? [{ kind: status }] : [...picks ?? []];
    const changesState = row.capability !== 'supported'
      || !['choose', 'checkPresence', 'payLifePoints'].includes(row.action.kind);
    if (!listed && index < lastUse && status !== 'inactive' && changesState) {
      const reads = getLaterReads(index, declarations, processes, positions, simultaneous);
      const side = getFieldPlacementSide(row);
      events.push({ kind: 'gap', clause: row, reads,
        hasUnrecordedOccupant: !!side && unrecordedFieldOccupants.has(side) });
      if (side) unrecordedFieldOccupants.add(side);
    }
    // 後の節に到達する候補は、それまでに並べた選択と操作をすべて通過している。
    const establishesChoice = picks && row.capability === 'supported'
      && (row.action.kind === 'choose' || row.action.kind === 'checkPresence');
    if (!status && (listed || establishesChoice)) {
      outcomes.set(row.key, 'applied');
    }
    if (!events.length) continue;
    const before = positions.filter(position => position < index).length;
    const conflict = positions.slice(0, before).findIndex(position => position >= index);
    if (!simultaneous && conflict >= 0) {
      schedule.set(conflict, [...schedule.get(conflict) ?? [], { kind: 'missing' }]);
    } else {
      const step = simultaneous ? 0 : before;
      schedule.set(step, [...schedule.get(step) ?? [], ...events]);
    }
  }
  return schedule;
}
