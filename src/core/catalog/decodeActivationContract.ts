import { array, isObject, literals, object, optional, readPositive, readString, variants }
  from '../decoding/decoder';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { strings } from '../decoding/vocabulary';
import { decodeCondition } from './decodeCondition';
import { decodeSelector } from './decodeSelector';
import { checkTargetReferences } from './decodeTiming';
import type { Condition, EffectDefinition } from './definitions';
import { findResolutionClause, listProcessSubjects } from './clauseSubjects';
import type { ActivationBinding, ActivationContract, ActivationRequirement }
  from './activationContract';

const target = object({ kind: literals('target'), clauseKey: readString, choiceKey: readString });
const binding = variants('kind', {}, {
  target: { clauseKey: readString, choiceKey: readString }, payment: { clauseKey: readString },
  unbound: {},
});
const nonblank: Decoder<string> = (input, path = []) => {
  const result = readString(input, path);
  return result.ok && !result.value.trim() ? fail('blank-description', path) : result;
};
const minimum: Decoder<number | Extract<ActivationBinding, { kind: 'target' }>> = (input, path) =>
  typeof input === 'number' ? readPositive(input, path) : target(input, path);

const options: Decoder<Record<string, ActivationRequirement>> = (input, path = []) => {
  if (!isObject(input)) return fail('invalid-object', path);
  const decoded: [string, ActivationRequirement][] = [];
  for (const [key, raw] of Object.entries(input)) {
    const result = decodeRequirement(raw, [...path, key]);
    if (!result.ok) return result;
    decoded.push([key, result.value]);
  }
  return { ok: true, value: Object.fromEntries(decoded) };
};
const child: Decoder<ActivationRequirement> = (input, path) => decodeRequirement(input, path);
const group = { requirements: array(child) };
const decodeRequirement: Decoder<ActivationRequirement> = variants('kind',
  { at: optional(literals('beforeCosts', 'afterCosts')) }, {
    none: {}, unsupported: { reason: nonblank }, condition: { condition: decodeCondition },
    process: { clauseKey: readString, binding: optional(binding) },
    unrestricted: { clauseKey: readString },
    processGroup: { order: literals('ordered', 'simultaneous'), clauseKeys: strings },
    distinctProcesses: { clauseKeys: strings },
    distinctNames: { selector: decodeSelector, minimum },
    freeMonsterZones: { side: literals('actor', 'other'), minimum: readPositive },
    all: group, any: group, if: { test: child, then: child, otherwise: child },
    option: { clauseKey: readString, choiceKey: readString, options },
  });

/** 発動の区分と、その根拠を読む。 */
export const decodeActivationContract: Decoder<ActivationContract> = (input, path = []) => {
  const result = contract(input, path);
  return result.ok && !result.value.evidenceIds.length
    ? fail('missing-entry', [...path, 'evidenceIds'], 'evidenceIds') : result;
};
const contract = object({ obligation: literals('mandatory', 'optional'),
  requirement: decodeRequirement, evidenceIds: array(nonblank) });

function checkBinding(effect: EffectDefinition, selection: ActivationBinding, path: RecordPath) {
  const clause = effect.clauses.find(row =>
    row.phase === 'activation' && row.key === selection.clauseKey);
  if (!clause) return fail('missing-entry', [...path, 'clauseKey'], selection.clauseKey);
  if (selection.kind === 'target') {
    if (clause.choices.some(choice => choice.kind === 'targets'
      && choice.key === selection.choiceKey)) return;
    return fail('missing-entry', [...path, 'choiceKey'], selection.choiceKey);
  }
  if (clause.capability !== 'supported' || clause.action.kind !== 'move'
    || clause.action.cause !== 'cost') {
    return fail('invalid-choice', [...path, 'clauseKey'], selection.clauseKey);
  }
}

function checkProcesses(effect: EffectDefinition, keys: readonly string[], path: RecordPath,
  requiresSelector: boolean) {
  for (const key of keys) {
    const row = findResolutionClause(effect, key);
    if (!row) return fail('missing-entry', path, key);
    const { action } = row;
    if (!('selector' in action)
      && (requiresSelector || (action.kind !== 'draw' && action.kind !== 'banishTop'))) {
      return fail('invalid-choice', path, key);
    }
    const subjects = listProcessSubjects(effect, row);
    if (subjects.length > 1 || (row.subjectChoice
      && (subjects.length !== 1 || !('minimum' in subjects[0])))) {
      return fail('invalid-choice', path, key);
    }
    if (action.kind === 'summon' && action.materials) {
      const materials = listProcessSubjects(effect, row, action.materials.choiceKey);
      if (materials.length !== 1 || !('minimum' in materials[0])) {
        return fail('invalid-choice', path, action.materials.choiceKey);
      }
    }
  }
}

function readsDeclaredName(condition: Condition, effect: EffectDefinition): boolean {
  if (condition.kind === 'all' || condition.kind === 'any') {
    return condition.conditions.some(child => readsDeclaredName(child, effect));
  }
  if (condition.kind === 'targetAvailable') {
    const clause = effect.clauses.find(row => row.phase === 'activation'
      && row.key === condition.clauseKey);
    const choice = clause?.choices.find(row => row.key === condition.choiceKey);
    return choice?.kind === 'targets' && choice.selector.relation === 'declaredName';
  }
  return 'selector' in condition && condition.selector?.relation === 'declaredName';
}

function checkOption(effect: EffectDefinition,
  requirement: Extract<ActivationRequirement, { kind: 'option' }>, path: RecordPath) {
  const clause = effect.clauses.find(row => row.phase === 'activation'
    && row.key === requirement.clauseKey);
  const choice = clause?.choices.find(row => row.key === requirement.choiceKey);
  if (choice?.kind !== 'option') {
    return fail('missing-entry', [...path, 'choiceKey'], requirement.choiceKey);
  }
  const missing = choice.optionKeys.find(key => !Object.hasOwn(requirement.options, key));
  if (missing !== undefined) return fail('missing-entry', [...path, 'options'], missing);
  const extra = Object.keys(requirement.options).find(key => !choice.optionKeys.includes(key));
  if (extra !== undefined) return fail('unexpected-field', [...path, 'options', extra]);
}

function checkRequirement(effect: EffectDefinition, value: ActivationRequirement, path: RecordPath):
  ReturnType<typeof fail> | undefined {
  switch (value.kind) {
    case 'condition':
      return checkTargetReferences(effect, path, [value.condition], 'condition');
    case 'process':
      return checkProcesses(effect, [value.clauseKey], [...path, 'clauseKey'], !!value.binding)
        ?? (value.binding && value.binding.kind !== 'unbound'
          ? checkBinding(effect, value.binding, [...path, 'binding']) : undefined);
    case 'unrestricted':
      return checkProcesses(effect, [value.clauseKey], [...path, 'clauseKey'], true);
    case 'processGroup':
      if (!value.clauseKeys.length) return fail('missing-entry', path, 'clauseKeys');
      return checkProcesses(effect, value.clauseKeys, [...path, 'clauseKeys'],
        value.order === 'simultaneous');
    case 'distinctProcesses':
      return checkProcesses(effect, value.clauseKeys, [...path, 'clauseKeys'], true);
    case 'distinctNames':
      if (typeof value.minimum !== 'number') {
        return checkBinding(effect, value.minimum, [...path, 'minimum']);
      }
      return;
    case 'option':
      return checkOption(effect, value, path) ?? Object.entries(value.options)
        .map(([key, row]) => checkRequirement(effect, row, [...path, 'options', key]))
        .find(Boolean);
    case 'all':
    case 'any':
      return value.requirements.map((row, index) =>
        checkRequirement(effect, row, [...path, 'requirements', index])).find(Boolean);
    case 'if':
      return checkRequirement(effect, value.test, [...path, 'test'])
        ?? checkRequirement(effect, value.then, [...path, 'then'])
        ?? checkRequirement(effect, value.otherwise, [...path, 'otherwise']);
    default: return;
  }
}

/** 発動の取り決めが同じ効果の節・選択を参照し、宣言できる選択肢をすべて覆うか調べる。 */
export function checkContractReferences(effect: EffectDefinition, path: RecordPath) {
  const conditional = effect.timing.conditional;
  const rule = effect.activationContract;
  if (effect.timing.opportunity === 'continuous' || effect.timing.opportunity === 'procedure') {
    if (conditional) return fail('unexpected-field', [...path, 'timing', 'conditional']);
    if (rule) return fail('unexpected-field', [...path, 'activationContract']);
  }
  if (conditional && readsDeclaredName(conditional.condition, effect)) {
    return fail('invalid-choice', [...path, 'timing', 'conditional', 'condition'], 'declaredName');
  }
  const timingIssue = conditional && checkTargetReferences(effect, [...path, 'timing',
    'conditional'], [conditional.condition], 'condition');
  if (timingIssue) return timingIssue;
  if (rule) {
    return checkRequirement(effect, rule.requirement,
      [...path, 'activationContract', 'requirement']);
  }
}
