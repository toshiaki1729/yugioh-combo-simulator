import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import ledger from './ledger.json';
import digests from './verdictProducerDigests.json';
import residual from './verdictResiduals.json';
import passThrough from './verdictPassThrough.json';
import reconciliation from './verdictT74Reconciliation.json';
import deckReconciliation from './verdictT88Reconciliation.json';
import { digestVerdictProducers, readVerdictProducers, reconcileVerdictProducers } from './verdictProducerInventory';
import { readReferenceVerdicts } from './referenceVerdictInventory';
import { makeVerdictProgram } from './verdictProgram';
import { boundaryReasons } from './verdictBoundaries';

vi.setConfig({ testTimeout: 90_000 });
const superseded = new Set([...reconciliation.supersededRows, ...deckReconciliation.supersededRows]);
const ledgerIds = new Set([...ledger.rows.filter(row => row.kind === 'verdict').map(row => row.id),
  ...passThrough.groups.flatMap(group => group.ids)].filter(id => !superseded.has(id)));

it('matches the independent compiler inventory against registered expressions, wrappers and calls', () => {
  const observed = readReferenceVerdicts(makeVerdictProgram(new Map()));
  const fromLedger = [...readVerdictProducers()].flatMap(([id, site]) =>
    ledgerIds.has(id) && site.semantic ? [[site.key, site.semantic]] : []);
  expect(fromLedger.sort()).toEqual([...observed.sites].sort());
  expect(new Set([...readVerdictProducers().values()].map(site => site.key))).toEqual(observed.all);
  expect(residual.reasons).toEqual(boundaryReasons);
  expect(residual.sites).toEqual(readVerdictProducers().boundaries);
});

it('registers the spread override, re-exported calls, and local calls found in the review', () => {
  const sources = [...readVerdictProducers().values()];
  const deck = sources.filter(site => site.file === 'src/core/state/confirmDeckSelection.ts');
  expect(deck).toContainEqual(expect.objectContaining({ semantic: 'expression',
    text: expect.stringContaining("...unknown.diagnostic, code: 'deck-presence-unknown'") }));
  expect(deck).toContainEqual(expect.objectContaining({ semantic: 'call', name: 'failAbsentDeckCard' }));
  for (const [file, count] of [['actionCorrespondence', 3], ['actionEdit', 4]] as const) {
    expect(sources.filter(site => site.file === `src/moves/${file}.ts`
      && site.semantic === 'call' && site.name === 'refuseRecord')).toHaveLength(count);
  }
  expect(sources.filter(site => site.file === 'src/core/route/checkChoiceBindings.ts'
    && site.semantic === 'call' && site.name === 'invalid')).toHaveLength(4);
});

it('reports new spread overrides and transitive wrapper calls through aliases and re-exports', () => {
  const file = 'src/moves/auditVerdictClosure.ts';
  const source = `
    import { refuseRecord as refuse } from '../core';
    function first() { return refuse('missing-entry', ['audit']); }
    function second() { return first(); }
    export function relay() {
      const previous = second();
      const code = 'audit-spread-override';
      return { ...previous, diagnostic: { ...previous.diagnostic, code } };
    }
  `;
  const overrides = new Map([[file, source]]);
  const sites = readVerdictProducers(overrides);
  const added = [...sites].filter(([, site]) => site.file === file);
  expect(added.filter(([, site]) => site.semantic === 'wrapper').map(([, site]) => site.owner))
    .toEqual(['first', 'second', 'relay']);
  expect(added.filter(([, site]) => site.semantic === 'call').map(([, site]) => site.name))
    .toEqual(['refuseRecord', 'first', 'second']);
  expect(added.filter(([, site]) => site.semantic === 'expression').map(([, site]) => site.text))
    .toEqual(['{ ...previous, diagnostic: { ...previous.diagnostic, code } }',
      '{ ...previous.diagnostic, code }']);
  expect(reconcileVerdictProducers(sites, ledgerIds, digests)).toEqual([
    ...added.map(([id]) => `unclassified-verdict: ${id}`), `changed-verdicts: ${file}`,
  ]);
  const independent = readReferenceVerdicts(makeVerdictProgram(overrides));
  expect(added.map(([, site]) => [site.key, site.semantic]).sort()).toEqual(
    [...independent.sites].filter(([key]) => key.startsWith(`${file}:`)).sort(),
  );
});

it('detects changing the code in the existing spread diagnostic', () => {
  const file = 'src/core/state/confirmDeckSelection.ts';
  const source = readFileSync(file, 'utf8');
  const changed = source.replace(
    "...unknown.diagnostic, code: 'deck-presence-unknown'",
    "...unknown.diagnostic, code: 'deck-presence-code-changed'",
  );
  expect(changed).not.toBe(source);
  const sites = readVerdictProducers(new Map([[file, changed]]));
  expect(reconcileVerdictProducers(sites, ledgerIds, digests)).toContain(`changed-verdicts: ${file}`);
  expect([...sites].filter(([id, site]) => !ledgerIds.has(id) && site.file === file
    && site.text.includes('deck-presence-code-changed')).length).toBeGreaterThan(0);
});

it('reports an edit confined to the existing refusal predicate and retains its caller', () => {
  const file = 'src/core/history/responseBoard.ts';
  const original = readFileSync(file, 'utf8');
  const changed = original.replace("case 'usage-limit-reached': return stage === 'commit';",
    "case 'usage-limit-reached': return false;");
  expect(changed).not.toBe(original);
  const baseline = readVerdictProducers();
  const helper = [...baseline].find(([, s]) => s.file === file && s.semantic === 'decider'
    && s.owner === 'isDefiniteRefusal' && s.text.startsWith('function isDefiniteRefusal('))!;
  expect(helper).toBeDefined();
  const observed = readVerdictProducers(new Map([[file, changed]]));
  expect(observed.get(helper[0])?.wrapperBody).not.toBe(helper[1].wrapperBody);
  expect([...observed.values()].some(s => s.file === file && s.owner === 'judgeRefusal'
    && s.semantic === 'call' && s.name === 'isDefiniteRefusal')).toBe(true);
  expect(reconcileVerdictProducers(observed, ledgerIds, digests)).toContain('changed-verdicts: ' + file);
});

it('reconciles value writes, getters, escaping throws, scalar decisions and opaque nested returns', () => {
  const producer = 'src/moves/auditProducer.ts';
  const policy = 'src/moves/auditDecision.ts';
  const codeFile = 'src/moves/auditCode.ts';
  const guardFile = 'src/moves/auditGuard.ts';
  const source = `
    import type { Diagnostic } from '../core';
    import { decide, code, allowed } from './auditDecision';
    export function make(flag: boolean) {
      return { status: decide(flag), diagnostic: { code, path: [], reason: 'audit' } } as const;
    }
    class Issue { get refusal() { return make(true); } }
    export function access(issue: Issue) { return issue.refusal; }
    export function update(issue: Diagnostic) { issue.code = code; }
    export function caller(issue: Diagnostic) { update(issue); }
    function raise(issue: Diagnostic) { throw issue; }
    function relay(issue: Diagnostic) { raise(issue); }
    export function run(issue: Diagnostic) { relay(issue); }
    export function choose(a: Diagnostic, b: Diagnostic) { return allowed() ? a : b; }
    export function generic<T extends Diagnostic>(d: T) { return { ...d, code }; }
    export class Box {
      readonly ok = false as const;
      constructor(readonly diagnostic: Diagnostic) {}
    }
    export function construct(d: Diagnostic) { return new Box(d); }
    class Envelope { value = { nested: make(true) }; }
    export function stored() { return new Envelope(); }
    export function asyncResult() { return Promise.resolve(make(true)); }
    export function mapped() { return [true].map(flag => make(flag))[0]; }
    export function setMissing(result: { ok: false; diagnostic: Diagnostic; missingFacts: Diagnostic[] }) {
      result.missingFacts.push(result.diagnostic);
    }
    export function hold<T>(v: T) { return v; }
    export function display(old: Diagnostic) { return [hold(old)]; }
    export function nested(input: { box: { value: unknown } }) { return input; }
  `;
  const decisions = `
    import type { JudgmentStatus } from '../core';
    export { code } from './auditCode';
    export { allowed } from './auditGuard';
    export function decide(flag: boolean): JudgmentStatus { return flag ? '合法' : '情報不足'; }
    export function unused(): JudgmentStatus { return '合法'; }
  `;
  const overrides = new Map([[producer, source], [policy, decisions],
    [codeFile, "export const code = 'audit-existing-code';"],
    [guardFile, 'export function allowed() { return true; }']]);
  const scanned = readVerdictProducers(overrides);
  const own = [...scanned].filter(([, s]) => overrides.has(s.file));
  const reference = readReferenceVerdicts(makeVerdictProgram(overrides));
  expect(own.map(([, s]) => [s.key, s.semantic]).sort()).toEqual(
    [...reference.sites].filter(([key]) => [...overrides.keys()].some(f => key.startsWith(f + ':'))).sort());
  const errors = reconcileVerdictProducers(scanned, ledgerIds, digests);
  for (const [role, prefix] of [
    ['write', 'issue.code = code'], ['call', 'update(issue)'], ['wrapper', 'get refusal()'],
    ['call', 'issue.refusal'], ['throw', 'throw issue'], ['wrapper', 'function raise('],
    ['wrapper', 'function relay('], ['wrapper', 'export function run('], ['call', 'relay(issue)'],
    ['call', 'raise(issue)'], ['expression', '{ ...d, code }'], ['decider', 'code = '],
    ['decider', 'export function decide('], ['decider', 'export function unused('],
    ['decider', 'export function allowed('], ['call', 'allowed()'],
    ['call', 'new Box(d)'], ['wrapper', 'export function construct('],
    ['call', 'new Envelope()'], ['wrapper', 'export function stored('],
    ['wrapper', 'export function asyncResult('], ['wrapper', 'flag => make(flag)'],
    ['wrapper', 'export function mapped('], ['write', 'result.missingFacts.push('],
  ]) {
    const match = own.find(([, s]) => s.semantic === role && s.text.startsWith(prefix));
    expect(match, role + ' ' + prefix).toBeDefined();
    expect(errors).toContain('unclassified-verdict: ' + match![0]);
  }
  expect(own.some(([, s]) => ['hold', 'display'].includes(s.owner))).toBe(false);
  expect([...scanned.values()].some(s => s.file.endsWith('/ComparisonView.tsx')
    && s.text === '[routeBook, id]')).toBe(false);
  expect(scanned.boundaries).toContainEqual(expect.objectContaining({
    file: producer, owner: 'nested', reason: 'opaque',
  }));
  const recorded = digestVerdictProducers(scanned);
  const edited = new Map(overrides);
  edited.set(policy, decisions.replace("'情報不足'", "'条件を満たさない'"));
  edited.set(codeFile, overrides.get(codeFile)!.replace('audit-existing-code', 'audit-changed-code'));
  edited.set(guardFile, overrides.get(guardFile)!.replace('return true;', 'return false;'));
  const changes = reconcileVerdictProducers(readVerdictProducers(edited), new Set(scanned.keys()), recorded);
  expect(changes.filter(error => error.startsWith('changed-verdicts:')).sort())
    .toEqual([codeFile, policy, guardFile].sort().map(file => 'changed-verdicts: ' + file));
});

it('reports an opaque field even when its function has no producer rows', () => {
  const file = 'src/moves/auditOpaqueResult.ts';
  const plain = 'export function wrap(value: string) { return { box: { value } }; }';
  const before = readVerdictProducers(new Map([[file, plain]]));
  const after = readVerdictProducers(new Map([[file, plain.replace('value: string', 'value: unknown')]]));
  expect([...after.values()].some(s => s.file === file)).toBe(false);
  expect(reconcileVerdictProducers(after, new Set(before.keys()), digestVerdictProducers(before)))
    .toEqual(['changed-verdicts: ' + file]);
});
