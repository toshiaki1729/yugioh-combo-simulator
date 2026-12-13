import { expect, it } from 'vitest';
import { decodeCatalog } from '../../src/core';
import { clause, definition, hand } from '../moves/draftScene';
import { catalog } from '../moves/scene';

const effect = definition([]);
const card = catalog.cards.find(row => row.konamiId === effect.konamiId)!;
const choose = clause('choose', { kind: 'choose' });
const options = { kind: 'option', key: 'choose', optionKeys: ['first'] } as const;
const target = { kind: 'targets', key: 'target', selector: hand,
  minimum: 1, maximum: 1 } as const;

const decode = (changes: Record<string, unknown>) =>
  decodeCatalog({ cards: [{ ...card, effects: [{ ...effect, ...changes }] }], evidence: [] });

it.each([
  ['[V83.decodeDefinitions.decodeChoiceDefinition.fail.1] rejects a label for an undeclared option',
    { clauses: [{ ...choose, choices: [{ ...options, optionLabels: { second: '次の選択' } }] }] },
    'unexpected-field', ['clauses', 0, 'choices', 0, 'optionLabels', 'second']],
  ['[V83.decodeDefinitions.decodeChoiceDefinition.fail.2] rejects inverted choice bounds',
    { clauses: [{ ...choose, choices: [{ ...target, maximum: 0 }] }] },
    'choice-bounds', ['clauses', 0, 'choices', 0, 'maximum']],
  ['[V83.decodeDefinitions.childInputs.fail.1] rejects a scalar list of child conditions',
    { conditions: [{ kind: 'all', conditions: 'present' }] }, 'invalid-array', ['conditions', 0, 'conditions']],
  ['[V83.decodeDefinitions.decodeEffectDefinition.fail.1] rejects a grant source on a nongranted effect',
    { grantSource: hand }, 'unexpected-field', ['grantSource']],
  ['[V83.decodeDefinitions.decodeEffectDefinition.fail.2] refuses a nonexistent prerequisite clause',
    { clauses: [{ ...choose, requiresApplied: 'later' }] },
    'clause-prerequisite-invalid', ['clauses', 0, 'requiresApplied']],
  ['[V83.decodeOptionLabels.decodeOptionLabels.fail.1] refuses an array in the label map',
    { clauses: [{ ...choose, choices: [{ ...options, optionLabels: [] }] }] },
    'invalid-object', ['clauses', 0, 'choices', 0, 'optionLabels']],
  ['[V83.decodeOptionLabels.decodeOptionLabels.fail.2] refuses a nonstring option label',
    { clauses: [{ ...choose, choices: [{ ...options, optionLabels: { first: 0 } }] }] },
    'invalid-string', ['clauses', 0, 'choices', 0, 'optionLabels', 'first']],
  ['[V83.decodeOptionLabels.decodeOptionLabels.fail.3] refuses a blank option label',
    { clauses: [{ ...choose, choices: [{ ...options, optionLabels: { first: ' ' } }] }] },
    'blank-description', ['clauses', 0, 'choices', 0, 'optionLabels', 'first']],
  ['[V83.decodeTiming.opportunity.fail.1] refuses an empty timing list',
    { timing: { ...effect.timing, opportunity: [] } }, 'invalid-choice', ['timing', 'opportunity']],
] as const)('%s', (_title, input, code, at) => {
  expect(decode({ clauses: [{ ...choose, choices: [target, options] }] }).ok).toBe(true);
  expect(decode(input)).toMatchObject({ ok: false,
    diagnostic: { code, path: ['cards', 0, 'effects', 0, ...at] },
  });
});

it('[V83.decodeDefinitions.decodeCondition.fail.1] distinguishes a cyclic input from a reused condition object', () => {
  const leaf = { kind: 'outsideDamageStep' };
  expect(decode({ conditions: [{ kind: 'all', conditions: [leaf, leaf] }] }).ok).toBe(true);
  const cycle = { kind: 'all', conditions: [] as unknown[] };
  cycle.conditions.push(cycle);
  expect(decode({ conditions: [cycle] })).toMatchObject({ ok: false, diagnostic: {
    code: 'cyclic-condition', path: ['cards', 0, 'effects', 0, 'conditions', 0, 'conditions', 0],
  } });
});

it('[V83.decodeDefinitions.decodeEffectDefinition.fail.3] requires a real choice key [V83.decodeDefinitions.decodeEffectDefinition.fail.4]', () => {
  const process = (choiceKey: string, optionKey: string) => decode({
    clauses: [{ ...choose, choices: [options], whenOption: { choiceKey, optionKey } }],
  });
  const at = ['cards', 0, 'effects', 0, 'clauses', 0, 'whenOption'];
  expect(process('choose', 'first').ok).toBe(true);
  expect(process('absent', 'first')).toMatchObject({
    ok: false, diagnostic: { code: 'option-choice-invalid', path: [...at, 'choiceKey'] },
  });
  expect(process('choose', 'second')).toMatchObject({
    ok: false, diagnostic: { code: 'invalid-choice', path: [...at, 'optionKey'] },
  });
});

it('[V83.decodeTiming.checkTargetReferences.fail.1] binds availability only to activation targets [V83.decodeTiming.checkTargetReferences.fail.2]', () => {
  const check = (clauseKey: string, choiceKey: string) => decode({
    clauses: [{ ...choose, choices: [target, options] }, { ...choose, key: 'resolution',
      phase: 'resolution', choices: [target] }],
    conditions: [{ kind: 'targetAvailable', clauseKey, choiceKey }],
  });
  const at = ['cards', 0, 'effects', 0, 'conditions', 0];
  expect(check('choose', 'target').ok).toBe(true);
  for (const key of ['missing', 'resolution']) {
    expect(check(key, 'target')).toMatchObject({
      ok: false, diagnostic: { code: 'missing-entry', path: [...at, 'clauseKey'] },
    });
  }
  expect(check('choose', 'choose')).toMatchObject({
    ok: false, diagnostic: { code: 'option-choice-invalid', path: [...at, 'choiceKey'] },
  });
});
