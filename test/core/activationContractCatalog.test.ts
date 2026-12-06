import { expect, it } from 'vitest';
import { loadAuthoredCatalog } from '../../src/catalog/loadAuthoredCatalog';
import { decodeCatalog, type ActivationRequirement } from '../../src/core';
import authored from '../../data/catalog/artmage.json';
import { clause, definition, selectorChoice, withEffects } from '../moves/draftScene';
import { scene } from '../rulesLedger/basicAuditScene';
import { valueOf } from './helpers/branchRoute';

const selector = { side: 'other', zones: ['monster'] } as const;
const ability = definition([
  clause('mode', { kind: 'choose' }, { choices: [{
    kind: 'option', key: 'direction', optionKeys: ['draw', 'target'],
  }] }),
  clause('target', { kind: 'choose' }, { choices: [{
    ...selectorChoice('choice', selector), kind: 'targets', minimum: 0, requiredWhenAvailable: true,
  }] }),
  clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' }),
  clause('destroy', { kind: 'move', selector, to: 'graveyard', reason: 'destroy', cause: 'effect' },
    { phase: 'resolution' }),
], { timing: { phases: ['main1'], opportunity: 'open',
  conditional: { opportunity: 'linkResponse',
    condition: { kind: 'present', selector, minimum: 1 } },
} });
const chart = { kind: 'option', clauseKey: 'mode', choiceKey: 'direction', options: {
  draw: { kind: 'process', clauseKey: 'draw' }, target: { kind: 'none' },
} } satisfies ActivationRequirement;

function decode(requirement: ActivationRequirement) {
  return decodeCatalog(withEffects(scene(), { ...ability, activationContract: {
    obligation: 'optional', requirement, evidenceIds: ['rule'],
  } }).catalog);
}

it('decodes legacy definitions and a contract with a conditional opportunity and dynamic target', () => {
  const catalog = valueOf(decodeCatalog(authored));
  const evidence = new Set(catalog.evidence.map(row => row.id));
  const contracts = catalog.cards.flatMap(row => row.effects.flatMap(effect => effect.activationContract ?? []));
  expect(contracts.length).toBeGreaterThan(0);
  for (const contract of contracts) expect(contract.evidenceIds.every(id => evidence.has(id))).toBe(true);
  const decoded = valueOf(decode(chart)).cards.find(card => card.konamiId === ability.konamiId)!.effects[0];
  expect(decoded.timing).toEqual(ability.timing);
  expect(decoded.activationContract?.requirement).toEqual(chart);
  expect(decoded.clauses[1].choices[0]).toMatchObject({
    kind: 'targets', requiredWhenAvailable: true,
  });
});

it('rejects dangling resolution and target references, an uncovered option and blank unread text', () => {
  expect(decode({ kind: 'process', clauseKey: 'missing' })).toMatchObject({
    ok: false, diagnostic: { code: 'missing-entry', detail: 'missing' },
  });
  expect(decode({ kind: 'process', clauseKey: 'destroy', binding: {
    kind: 'target', clauseKey: 'target', choiceKey: 'absent',
  } })).toMatchObject({ ok: false, diagnostic: { code: 'missing-entry', detail: 'absent' } });
  expect(decode({ ...chart, options: { draw: chart.options.draw } })).toMatchObject({
    ok: false, diagnostic: { code: 'missing-entry', detail: 'target' },
  });
  expect(decode({ kind: 'unsupported', reason: '  ' })).toMatchObject({
    ok: false, diagnostic: { code: 'blank-description' },
  });
});

it('rejects ambiguous process subjects and unsupported process actions', () => {
  const pick = selectorChoice('shared', selector);
  const move = clause('move', { kind: 'move', selector, to: 'graveyard', reason: 'destroy',
    cause: 'effect' }, { phase: 'resolution' });
  for (const clauses of [
    [{ ...move, subjectChoice: 'absent' }],
    [clause('first', { kind: 'choose' }, { choices: [pick] }),
      clause('second', { kind: 'choose' }, { choices: [pick] }), { ...move, subjectChoice: pick.key }],
    [{ ...move, choices: [pick, { ...pick, key: 'other' }] }],
    [clause(move.key, { kind: 'checkPresence', subject: 'respondedLink' }, { phase: 'resolution' })],
  ]) {
    const effect = definition(clauses, { activationContract: { obligation: 'optional',
      requirement: { kind: 'process', clauseKey: move.key }, evidenceIds: ['rule'] } });
    expect(decodeCatalog(withEffects(scene(), effect).catalog)).toMatchObject({
      ok: false, diagnostic: { code: 'invalid-choice' },
    });
  }
});

it('rejects conditional timing that reads a name declared during activation', () => {
  const effect = { ...ability, timing: { ...ability.timing, conditional: {
    opportunity: 'response' as const,
    condition: { kind: 'all', conditions: [{ kind: 'present', minimum: 1,
      selector: { ...selector, relation: 'declaredName' } }] } as const,
  } } };
  expect(decodeCatalog(withEffects(scene(), effect).catalog)).toMatchObject({
    ok: false, diagnostic: { code: 'invalid-choice', detail: 'declaredName' },
  });
});

it('decodes independent pre-cost operands and explicit ordered and simultaneous groups', () => {
  for (const requirement of [
    { kind: 'process', clauseKey: 'destroy', binding: { kind: 'unbound' } },
    { kind: 'processGroup', order: 'ordered', clauseKeys: ['destroy', 'draw'] },
    { kind: 'processGroup', order: 'simultaneous', clauseKeys: ['destroy'] },
  ] satisfies ActivationRequirement[]) {
    expect(valueOf(decode(requirement)).cards.flatMap(card => card.effects)[0].activationContract?.requirement)
      .toMatchObject(requirement);
  }
  expect(decode({ kind: 'processGroup', order: 'ordered', clauseKeys: ['absent'] }).ok).toBe(false);
});

it('requires evidence-backed contracts on the 30 activated current authored definitions', () => {
  const catalog = valueOf(loadAuthoredCatalog());
  const activated = catalog.cards.flatMap(card => card.effects).filter(effect =>
    effect.timing.opportunity !== 'continuous' && effect.timing.opportunity !== 'procedure');
  const evidence = new Set(catalog.evidence.map(row => row.id));
  expect(activated).toHaveLength(30);
  for (const { konamiId, effectKey, activationContract } of activated) {
    const name = String(konamiId) + ' ' + effectKey;
    expect(activationContract, name).toBeDefined();
    expect(activationContract?.evidenceIds.length, name).toBeGreaterThan(0);
    expect(activationContract?.evidenceIds.every(id => evidence.has(id)), name).toBe(true);
  }
});
