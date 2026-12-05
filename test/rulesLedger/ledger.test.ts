import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { checkRulesLedger } from '../../scripts/checkRulesLedger.mjs';
import ledger from './ledger.json';
import snapshot from './ruleSnapshot.json';
import residual from './verdictResiduals.json';
import verdictHandoff from './verdictHandoff.json';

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
const retiredFinding = { ...finding, status: 'retired',
  decision: '2026-12-06・指摘を対象外とする判断', reason: '記録した手の判定や結果に影響しません。' };

const deferredVerdicts = [
  { id: 'V83.fixture.binding', locations: ['src/core/history/bindClauses.ts#bindOutcome'] },
  { id: 'V83.fixture.operation', locations: ['src/core/operations/applySummon.ts#checkSummon'] },
  { id: 'V83.fixture.response', locations: ['src/core/history/respondedEffect.ts#evaluateRespondedEffect'] },
].map(verdict => ({ ...verdict, kind: 'verdict', role: 'origin', scope: 'unclassified',
  sources: [source], tests: [] }));
const smallLedger = { rows: [row, ...deferredVerdicts], findings: [] };
const fixtureKinds = deferredVerdicts.map((v, index) => ({
  id: v.id.replace('V83.', 'K83.'), decisionRow: v.id, owner: ['T111', 'T112', 'T115'][index],
  outcome: { channel: 'operation', disposition: 'refused', code: 'invalid' },
  scope: 'unclassified', coverage: [],
}));
const smallHandoff = { sourceCommit: '1'.repeat(40), owners: {
  T111: [fixtureKinds[0].id], T112: [fixtureKinds[1].id], T113: [], T115: [fixtureKinds[2].id],
  T116: [], T117: [],
} };
const smallAudit = { kinds: fixtureKinds, evidence: [], retired: [], required: fixtureKinds.map(k => k.id),
  classes: Object.fromEntries(Object.keys(residual.classes).map(name => [name, {
    limit: '動的な値の出所', owner: 'T110', disposition: 'area-evidence-and-delta-review',
  }])) };
function report(status: string, testTitle = title) {
  return { success: true, numPassedTests: 1, testResults: [
    { name: resolve(file), assertionResults: [{ title: testTitle, status }] },
  ] };
}

it('requires an inventory role independently of the evidence status', () => {
  const verdict = { ...deferredVerdicts[0], role: 'unclassified' };
  const changed = { ...smallLedger, rows: [row, verdict, ...deferredVerdicts.slice(1)] };
  expect(checkRulesLedger(smallSnapshot, changed, undefined, smallHandoff, smallAudit).errors)
    .toEqual([`verdict-role: ${verdict.id}`]);
});

it('keeps relay and decider rows without requiring a separate assertion for either', () => {
  for (const role of ['origin', 'relay', 'decider']) {
    const verdict = { ...deferredVerdicts[0], role, scope: 'in', expected: '既存の判定を返します。' };
    const result = checkRulesLedger(smallSnapshot, { rows: [row, verdict], findings: [] });
    expect(result.errors).toEqual(role === 'origin' ? [`row-without-test-or-finding: ${verdict.id}`] : []);
  }
});

it('checks the committed rules snapshot and ledger without the sibling collection', () => {
  expect(checkRulesLedger(snapshot, ledger, undefined, verdictHandoff).errors).toEqual([]);
  expect(snapshot.entries).toHaveLength(65);
  expect(provision.aliases).toContain('P03');
  expect(snapshot.entries.some(row => row.id === 'P03')).toBe(false);
});

it('rejects an unlisted kind even with a nonempty owner, and rejects emptying a pending area', () => {
  const extra = { ...fixtureKinds[0], id: 'K83.fixture.more', outcome: {
    ...fixtureKinds[0].outcome, code: 'different',
  } };
  const audit = { ...smallAudit, kinds: [...fixtureKinds, extra] };
  expect(checkRulesLedger(smallSnapshot, smallLedger, undefined, smallHandoff, audit).errors)
    .toContain('verdict-handoff-missing: T111 -> K83.fixture.more');
  const handoff = { ...smallHandoff, owners: { ...smallHandoff.owners, T112: [] } };
  expect(checkRulesLedger(smallSnapshot, smallLedger, undefined, handoff, smallAudit).errors)
    .toEqual(['verdict-handoff-owner-empty: T112', 'verdict-handoff-missing: T112 -> K83.fixture.operation']);
});

it('rejects missing, duplicate and wrongly owned kinds and a retirement without justification', () => {
  const check = (changes: object) => checkRulesLedger(smallSnapshot, smallLedger, undefined,
    smallHandoff, { ...smallAudit, ...changes }).errors;
  expect(check({ kinds: fixtureKinds.slice(1) })).toContain('kind-missing: K83.fixture.binding');
  expect(check({ kinds: [...fixtureKinds, fixtureKinds[0]] })).toContain('kind-duplicate: K83.fixture.binding');
  expect(check({ kinds: [{ ...fixtureKinds[0], owner: 'T117' }, ...fixtureKinds.slice(1)] }))
    .toContain('kind-owner: K83.fixture.binding');
  expect(check({ retired: [{ id: 'K83.fixture.old' }] }))
    .toContain('retired-kind-disposition: K83.fixture.old');
  const classes = { ...smallAudit.classes, opaque: { ...smallAudit.classes.opaque, disposition: '' } };
  expect(check({ classes })).toContain('residual-disposition: opaque');
});

it('keys a check by its fixing call and verifies its return exit before accepting another ID', () => {
  const [binding, operation, response] = fixtureKinds;
  const call = binding.decisionRow;
  const check = (kinds: object[], exits: object = {}, extra: string[] = []) =>
    checkRulesLedger(smallSnapshot, smallLedger, undefined,
      { ...smallHandoff, owners: { ...smallHandoff.owners, T111: [binding.id, ...extra] } },
      { ...smallAudit, kinds: [...kinds, operation, response], exits }).errors;
  const layered = { ...binding, id: 'K83.fixture.layer', decisionRow: operation.decisionRow, callRow: call };
  expect(check([binding, layered])).toContain('kind-duplicate: K83.fixture.layer');
  expect(check([binding, { ...layered, branch: 'fake-branch' }])).toEqual(expect.arrayContaining([
    'kind-branch: K83.fixture.layer', 'kind-duplicate: K83.fixture.layer',
  ]));
  const first = { ...binding, branch: 'early', outcome: { channel: 'commit', disposition: 'empty' } };
  const second = { ...first, id: 'K83.fixture.second', branch: 'fallthrough' };
  const exits = { [call]: [{ branch: 'early', value: 'empty' }, { branch: 'fallthrough', value: 'empty' }] };
  expect(check([first, second], exits, [second.id])).toEqual([]);
  expect(check([first, { ...second, branch: 'early' }], exits, [second.id]))
    .toContain('kind-duplicate: K83.fixture.second');
});

it('requires one input-code family per registered repair site in both directions', () => {
  const [first, ...rest] = fixtureKinds;
  const codeFrom = 'BookEditor.repair.forkProblem.code';
  const site = { row: first.decisionRow, channel: 'composer', disposition: 'refused', domain: 'string', codeFrom };
  const family = { ...first, inputCodeSite: site.row, outcome: {
    channel: site.channel, disposition: site.disposition, codeFrom,
  } };
  const check = (entries: object[], inputCodeSites = [site]) => checkRulesLedger(smallSnapshot,
    smallLedger, undefined, smallHandoff, { ...smallAudit, inputCodeSites, kinds: [...entries, ...rest] }).errors;
  expect(check([family])).toEqual([]);
  expect(check([family], [])).toContain('kind-input-code: K83.fixture.binding');
  expect(check([first])).toContain('kind-input-code-count: V83.fixture.binding');
  expect(check([{ ...family, outcome: { ...family.outcome, code: 'repair-before-fork' } }]))
    .toContain('kind-input-code: K83.fixture.binding');
  expect(check([family, { ...family, id: 'K83.fixture.duplicate' }]))
    .toContain('kind-input-code-count: V83.fixture.binding');
});

it('accepts a completed area and requires the credited outcome and the executed row citation', () => {
  const k = fixtureKinds[1];
  const r = deferredVerdicts[1];
  const citation = { file, title: `[${r.id}] rejects the selected operation` };
  const change = { ...smallLedger, rows: smallLedger.rows.map(item =>
    item.id === r.id ? { ...item, scope: 'in', expected: '操作を拒否します。', tests: [citation] } : item) };
  const handoff = { ...smallHandoff, owners: { ...smallHandoff.owners, T112: [] } };
  const link = { row: r.id, test: 0, caller: 'applyNode', mode: 'commit', evaluator: '7', outcome: k.outcome };
  const complete = { ...k, scope: 'classified', classification: 'reachable-play', callers: 'applyNode',
    recording: '操作を拒否します。', coverage: [link] };
  const audit = { ...smallAudit, evidence: [{ row: r.id, tests: [citation], findings: [] }],
    kinds: [fixtureKinds[0], complete, fixtureKinds[2]] };
  const check = (value: unknown, result?: unknown) =>
    checkRulesLedger(smallSnapshot, change, result, handoff, value);
  expect(check(audit)).toEqual({ errors: [], unclassified: 2 });
  const mismatch = { ...link, outcome: { ...k.outcome, disposition: 'value' } };
  expect(check({ ...audit, kinds: [fixtureKinds[0], { ...complete, coverage: [mismatch] }, fixtureKinds[2]] }).errors)
    .toContain('kind-citation-outcome: K83.fixture.operation');
  expect(check(audit, report('passed')).errors).toContain(`citation-missing: ${r.id} -> ${file} -> ${citation.title}`);
  const passed = report('passed');
  passed.testResults[0].assertionResults.push({ title: citation.title, status: 'passed' });
  expect(check(audit, passed).errors).toEqual([]);
});

it('protects the earlier evidence even for a classified message-table decider', () => {
  const id = 'V83.messages.module.message.1';
  const rows = ledger.rows.map(r => r.id === id ? { ...r, tests: [] } : r);
  expect(checkRulesLedger(snapshot, { ...ledger, rows }, undefined, verdictHandoff).errors)
    .toContain(`verdict-evidence-lost: ${id} -> ${ledger.rows.find(r => r.id === id)!.tests[0].title}`);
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

it('accepts retired findings with a decision and reason without a closing test', () => {
  const data = { rows: [row], findings: [retiredFinding] };
  expect(checkRulesLedger(smallSnapshot, data, report('passed')).errors).toEqual([]);

  for (const field of ['decision', 'reason'] as const) {
    for (const value of [undefined, '  ']) {
      const incomplete = { ...retiredFinding, [field]: value };
      expect(checkRulesLedger(smallSnapshot, { ...data, findings: [incomplete] }, report('passed')).errors)
        .toEqual(['finding-retirement: F-P01-example']);
    }
  }
});

it.each(['in', 'partial'])('requires evidence for a %s row whose only findings are retired', scope => {
  const scoped = { ...row, scope, reason: '記録した手の判定に関わる部分を扱います。' };
  const uncovered = { ...scoped, tests: [] };
  const open = { ...finding, id: 'F-P01-still-open' };
  const unrelatedReport = report('passed', 'unrelated test');
  const check = (entry: typeof scoped, findings: (typeof finding)[], result = unrelatedReport) =>
    checkRulesLedger(smallSnapshot, { rows: [entry], findings }, result).errors;

  expect(check(uncovered, [retiredFinding])).toEqual(['row-with-retired-findings-without-test: P01']);
  expect(check(uncovered, [retiredFinding, open])).toEqual([]);
  expect(check(uncovered, [open])).toEqual([]);
  expect(check(scoped, [], report('passed'))).toEqual([]);
  expect(check(scoped, [retiredFinding], report('passed'))).toEqual([]);
  expect(check(scoped, [retiredFinding])).toEqual([`citation-missing: P01 -> ${file} -> ${title}`]);
  expect(check({ ...uncovered, scope: 'unreachable' }, [retiredFinding])).toEqual([]);
});

it('checks the identity and referenced rows of retired findings', () => {
  const data = { rows: [row], findings: [retiredFinding, retiredFinding,
    { ...retiredFinding, id: 'F-P01-dangling', rowIds: ['P02'] }] };
  expect(checkRulesLedger(smallSnapshot, data, report('passed')).errors).toEqual([
    'finding-format: F-P01-example', 'finding-row: F-P01-dangling -> P02',
  ]);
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
