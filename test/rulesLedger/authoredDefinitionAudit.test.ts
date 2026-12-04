import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import artmage from '../../data/catalog/artmage.json';
import constellar from '../../data/catalog/constellar.json';
import zoodiac from '../../data/catalog/zoodiac.json';
import ledger from './ledger.json';

const cards = [...artmage.cards, ...constellar.cards, ...zoodiac.cards];
const rows = ledger.rows.filter(row => row.id.startsWith('C86.'));
const byEffect = new Map<string, typeof rows>();

for (const row of rows) {
  if (!('definitionItem' in row)) throw Error(row.id);
  const { konamiId, effectKey, revision } = row.definitionItem;
  const pin = `${konamiId}/${effectKey}@${revision}`;
  const related = byEffect.get(pin) ?? [];
  related.push(row);
  byEffect.set(pin, related);
}

type RawCondition = { kind: string; conditions?: readonly RawCondition[] };

function listConditions(conditions: readonly RawCondition[], parent = ''): [string, RawCondition][] {
  return conditions.flatMap((condition, index) => {
    const path = `${parent}${index + 1}`;
    return [[`condition:${path}`, condition],
      ...listConditions(condition.conditions ?? [], `${path}.`)];
  });
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

for (const [pin, related] of byEffect) {
  it(`keeps the pinned definition inventory for ${pin}`, () => {
    const effects = cards.flatMap(card => [...card.effects,
      ...('previousEffects' in card ? card.previousEffects ?? [] : [])]);
    const effect = effects.find(candidate =>
      `${candidate.konamiId}/${candidate.effectKey}@${candidate.revision}` === pin);
    expect(effect, pin).toBeDefined();

    const { konamiId, effectKey, revision, clauses, conditions, ...header } = effect!;
    const expected = new Map<string, unknown>([
      ['effect/definition', header],
      ...listConditions(conditions).map(([key, condition]) =>
        [`condition/${key}`, condition] as const),
      ...clauses.map(clause => [`clause/${clause.key}`, clause] as const),
    ]);
    const observed = new Map(related.flatMap(row => {
      if (!('baselineDigest' in row) || !('definitionItem' in row)) return [];
      const { section, item } = row.definitionItem;
      if (!('baseline' in row)) throw Error(row.id);
      expect(digest(row.baseline), row.id).toBe(row.baselineDigest);
      return [[`${section}/${item}`, row.baselineDigest] as const];
    }));
    expect(observed).toEqual(new Map([...expected].map(([key, item]) => [key, digest(item)])));
  });
}

it('keeps one audited owner and one ruling per activated revision', () => {
  const rowsById = new Set(ledger.rows.map(row => row.id));
  const findings = ledger.findings.filter(finding => finding.status === 'open');
  const counts = { effect: 0, clause: 0, condition: 0, ruling: 0 };
  let unsupportedClauses = 0, unsupportedConditions = 0, topLevelConditions = 0;
  for (const row of rows) {
    if (!('definitionItem' in row) || !('closingOwner' in row) || !('consumers' in row)) {
      throw Error(row.id);
    }
    const { section, item } = row.definitionItem;
    counts[section as keyof typeof counts]++;
    expect(row.tests.every((test: { file: string }) =>
      test.file !== 'test/rulesLedger/authoredDefinitionAudit.test.ts'),
      row.id).toBe(true);
    expect(row.closingOwner).toMatch(/^T\d+$/u);
    expect(row.consumers.length).toBeGreaterThan(0);
    if (section === 'condition' && !item.includes('.')) topLevelConditions++;
    if ('unsupportedPassage' in row) {
      expect(row.unsupportedPassage)
        .toMatch(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
      if (section === 'clause') unsupportedClauses++;
      if (section === 'condition') unsupportedConditions++;
      if (row.scope !== 'unreachable') {
        expect(findings.some(finding => finding.rowIds.includes(row.id)), row.id).toBe(true);
      }
    }
    if ('activationRuling' in row) {
      const ruling = row.activationRuling;
      expect(ruling.classification).toBe('optional');
      expect(ruling.ruleRows.every((id: string) =>
        /^P2[1-6]/u.test(id) && rowsById.has(id))).toBe(true);
    }
  }
  expect(counts).toEqual({ effect: 41, clause: 134, condition: 65, ruling: 30 });
  expect([topLevelConditions, unsupportedClauses, unsupportedConditions]).toEqual([59, 33, 16]);
});
