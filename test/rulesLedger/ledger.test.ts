import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { checkRulesLedger } from '../../scripts/checkRulesLedger.mjs';
import ledger from './ledger.json';
import snapshot from './ruleSnapshot.json';

const location = 'src/core/history/applyNode.ts#applyNode';
const source = 'https://www.yugioh-card.com/japan/howto/';
const file = 'test/core/example.test.ts';
const title = '[P03] applies the replacement';
const provision = snapshot.entries.find(row => row.id === 'P01')!;
const smallSnapshot = { asOf: snapshot.asOf, entries: [provision] };
const row = { id: 'P01', ruleId: 'P01', kind: 'rule', scope: 'in', expected: '墓地へ送ります。',
  locations: [location], sources: [source], tests: [{ file, title }] };
const finding = { id: 'F-P01-example', owner: 'T81', rowIds: ['P01'], status: 'open',
  reproduction: '装備魔法カードを墓地へ送ります。', expected: row.expected, sources: [source] };

function report(status: string, testTitle = title) {
  return { success: true, numPassedTests: 1, testResults: [
    { name: resolve(file), assertionResults: [{ title: testTitle, status }] },
  ] };
}

it('checks the committed rules snapshot and ledger without the sibling collection', () => {
  expect(checkRulesLedger(snapshot, ledger).errors).toEqual([]);
  expect(snapshot.entries).toHaveLength(65);
  expect(provision.aliases).toContain('P03');
  expect(snapshot.entries.some(row => row.id === 'P03')).toBe(false);
});

it('detects missing canonical rows, dangling rule references, duplicate rows and alias collisions', () => {
  const bad = { ...smallSnapshot, entries: [{ ...provision, aliases: ['P01'] }] };
  expect(checkRulesLedger(bad, { rows: [], findings: [] }).errors)
    .toEqual(expect.arrayContaining(['snapshot-alias: P01 -> P01', 'missing-rule-row: P01']));
  expect(checkRulesLedger(smallSnapshot, { rows: [{ ...row, ruleId: 'P03' }, row], findings: [] }).errors)
    .toEqual(expect.arrayContaining(['row-rule: P01 -> P03', 'row-format: P01']));
});

it('counts unclassified rows and requires in-scope rows to have a test or an open finding', () => {
  const unclassified = { ...row, scope: 'unclassified', tests: [] };
  expect(checkRulesLedger(smallSnapshot, { rows: [unclassified], findings: [] }))
    .toEqual({ errors: [], unclassified: 1 });
  const uncovered = { ...row, tests: [] };
  expect(checkRulesLedger(smallSnapshot, { rows: [uncovered], findings: [] }).errors)
    .toContain('row-without-test-or-finding: P01');
  expect(checkRulesLedger(smallSnapshot, { rows: [uncovered], findings: [finding] }).errors)
    .toEqual([]);
});

it('requires an owner and a cited passing closing test for a closed finding', () => {
  const absentOwner = { ...finding, owner: undefined };
  expect(checkRulesLedger(smallSnapshot, { rows: [row], findings: [absentOwner] }).errors)
    .toContain('finding-owner: F-P01-example');
  const closed = { ...finding, status: 'closed' };
  expect(checkRulesLedger(smallSnapshot, { rows: [row], findings: [closed] }).errors)
    .toContain('finding-closing-test: F-P01-example');
  const registered = { rows: [row], findings: [{ ...closed, closingTest: { file, title } }] };
  expect(checkRulesLedger(smallSnapshot, registered, report('passed')).errors).toEqual([]);
  expect(checkRulesLedger(smallSnapshot, registered, report('skipped')).errors)
    .toContain(`citation-status: P03 -> ${file} -> ${title} -> skipped`);
});

it('rejects missing, skipped, failed, unknown and unlisted citations from the Vitest report', () => {
  const data = { rows: [row], findings: [] };
  expect(checkRulesLedger(smallSnapshot, data, report('passed')).errors).toEqual([]);
  const missing = `citation-missing: P01 -> ${file} -> ${title}`;
  expect(checkRulesLedger(smallSnapshot, data, report('passed', 'different test')).errors)
    .toEqual([missing]);
  for (const status of ['skipped', 'failed']) {
    expect(checkRulesLedger(smallSnapshot, data, report(status)).errors)
      .toEqual([`citation-status: P03 -> ${file} -> ${title} -> ${status}`, missing]);
  }
  expect(checkRulesLedger(smallSnapshot, data, report('passed', '[P02] unknown')).errors)
    .toEqual([`citation-row: P02 -> ${file} -> [P02] unknown`, missing]);
  expect(checkRulesLedger(smallSnapshot, data, report('passed', '[P01] unlisted')).errors)
    .toEqual([`citation-unlisted: P01 -> ${file} -> [P01] unlisted`, missing]);
});

it('rejects a cited test title shared by two passing tests in different suites in one file', () => {
  const results = report('passed');
  results.numPassedTests = 2;
  results.testResults[0].assertionResults = ['first suite', 'second suite'].map(suite => ({
    title, status: 'passed', fullName: `${suite} ${title}`, ancestorTitles: [suite],
  }));
  expect(checkRulesLedger(smallSnapshot, { rows: [row], findings: [] }, results).errors)
    .toEqual([`citation-ambiguous: P01 -> ${file} -> ${title}`]);
});
