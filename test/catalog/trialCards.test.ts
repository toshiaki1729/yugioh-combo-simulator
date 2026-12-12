import { expect, it } from 'vitest';
import input from '../../data/catalog/trial-cards.json';
import { checkCatalogReferences, decodeCatalog } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';

const catalog = valueOf(decodeCatalog(input));

it('T128 keeps the four trial definitions and their evidence self-contained', () => {
  expect(checkCatalogReferences(catalog, catalog)).toEqual([]);
  const evidence = new Set(catalog.evidence.map(row => row.id));
  expect(catalog.cards.map(card => card.konamiId)).toEqual([22565, 22519]);
  const effects = catalog.cards.flatMap(card => card.effects);
  expect(effects.map(effect => effect.effectKey)).toEqual([
    'send-and-search', 'activate-scale', 'destroy-and-summon', 'search-on-extra',
  ]);
  for (const effect of effects) {
    expect(effect.activationContract?.obligation).toBe('optional');
    expect(effect.activationContract?.requirement.kind).not.toBe('unsupported');
    expect(effect.conditions.some(row => row.kind === 'unsupported')).toBe(false);
    expect(effect.clauses.every(clause => clause.capability === 'supported')).toBe(true);
    const references = [...effect.evidenceIds, ...effect.activationContract!.evidenceIds,
      ...effect.clauses.map(clause => clause.evidenceId)];
    expect(references.filter(id => !evidence.has(id))).toEqual([]);
  }
});

it('T2-S02 T2-S09 T2-S35 limit attacks after resolution independently of the send and add', () => {
  const [terminus] = catalog.cards;
  const [effect] = terminus.effects;
  expect(effect.battleRestriction).toMatchObject({
    action: 'attack', starts: 'application', duration: 'endOfTurn',
    except: { side: 'actor', zones: ['monster', 'extraMonster'],
      attributes: { kinds: ['monster'], archetypes: ['獄神'] } },
    evidenceId: 'supplement-22565',
  });
  expect(effect.clauses.some(row => row.capability === 'supported'
    && row.action.kind === 'restrict')).toBe(false);
});
