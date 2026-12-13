import type { Condition } from '../../../src/core';
import { checked } from './bindingScene';
import { catalog as sample } from './branchRoute';
import { effect } from './historyNodes';

export const fieldEffect = { ...effect, konamiId: 90003, domain: 'spellTrap' as const };
export const fieldCondition: Condition = { kind: 'present', minimum: 1,
  selector: { side: 'actor', zones: ['fieldSpell'], relation: 'effectSource', face: 'up' } };
export const fieldCatalog = { ...sample, cards: sample.cards.map(card => card.konamiId === 90003
  ? { ...card, name: '試験用フィールド魔法', effects: [{ ...checked, ...fieldEffect,
    timing: { phases: ['main1'] as const, opportunity: 'open' as const },
    conditions: [fieldCondition], clauses: [] }] } : card) };
