import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readJudgmentCalls, checkWorkedCallLinks } from './verdictCallArguments';
import { readBranchDeciders } from './verdictBranchDeciders';
import { readVerdictProducers } from './verdictProducerInventory';
import { makeVerdictProgram } from './verdictProgram';
import examples from './verdictKindExamples.json';
import handoff from './verdictHandoff.json';
import { expectedFailureStatus } from './verdictMessageEvidence';
import { readFixingCalls } from './verdictFixingCalls';
import { producerKey, sourcePath } from './verdictProgram';
import { localSuccesses, exitBranch } from './verdictRoles';
import ts from 'typescript';

interface Kind {
  id: string;
  decisionRow: string;
  callRow?: string;
  deciderRows?: string[];
  sourceRows?: string[];
  branch?: string;
  inputCodeSite?: string;
  scope: string;
  owner: string;
  classification?: string;
  relatedEvidence?: { row: string; test: number }[];
  coverage: { mode: string }[];
  argument?: { index: number; source: string };
  outcome: { channel: string; disposition: string; codeFrom?: string; code?: string; status?: string };
}
const kinds: Kind[] = JSON.parse(readFileSync(new URL('./verdictKinds.json', import.meta.url), 'utf8'));

// 呼び出し元で扱いが変わらないときの公開結果。変換されるものは convertedCalls で照合する。
const publicResult: Record<string, [string, string]> = {
  fail: ['decode', 'refused'], failOperation: ['operation', 'refused'], failNode: ['commit', 'refused'],
  failOpening: ['opening', 'refused'], refuseOpening: ['opening', 'refused'], failRoute: ['route', 'refused'],
  failResponse: ['eligibility', 'refused'], refuseMove: ['composer', 'refused'],
  draftProblem: ['composer', 'diagnostic'], choiceProblem: ['composer', 'diagnostic'],
  failAbsentDeckCard: ['state', 'refused'], describeBinding: ['commit', 'judgment'],
  describePlayerProcessing: ['commit', 'judgment'],
};

const register = JSON.parse(readFileSync(new URL('./verdictKindRegister.json', import.meta.url), 'utf8')) as {
  callCases: Record<string, string>;
  exits: Record<string, { branch: string; value: string }[]>;
  convertedCalls: Record<string, { input: string; kinds: string[] }>;
  inputCodeSites: { row: string; domain: string; codeFrom: string }[];
};

it('reconciles every worked outcome and its actual branch with the complete kind table', () => {
  for (const expected of examples) {
    const { id, outcome, decisionRow, callRow } = expected;
    const actual = kinds.find(k => k.id === id);
    expect(actual?.outcome).toEqual(outcome);
    expect(actual?.decisionRow).toBe(decisionRow);
    expect(actual?.callRow).toBe(callRow);
  }
});

it('checks concrete diagnostic arguments on all calls to the constructors including aliases', () => {
  const sites = readVerdictProducers();
  const program = makeVerdictProgram(new Map());
  const invocations = readJudgmentCalls(program);
  const guards = readBranchDeciders(program, sites);
  const callCases = new Map<string, string>();
  const byKey = new Map([...sites].map(([id, s]) => [s.key, id]));
  const byCall = new Map<string, Kind[]>();
  const byRow = new Map();
  for (const k of kinds) {
    for (const row of [k.callRow, k.decisionRow]) {
      if (!row) continue;
      for (const id of guards.get(row) ?? []) {
        if (id !== k.callRow && id !== k.decisionRow) expect(k.deciderRows, k.id).toContain(id);
      }
    }
    if (!k.callRow) continue;
    const row = sites.get(k.callRow)!;
    const call = invocations.get(row.key);
    if (call) {
      byRow.set(k.callRow, call);
      const target = call.target ? byKey.get(call.target) ?? null : null;
      const stamp = JSON.stringify([target, call.args, call.guard]);
      callCases.set(k.callRow, createHash('sha256').update(stamp).digest('hex').slice(0, 20));
      if (k.argument) expect(call.args[k.argument.index], k.id).toBe(k.argument.source);
    }
    const group = byCall.get(k.callRow) ?? [];
    group.push(k);
    byCall.set(k.callRow, group);
  }
  expect(Object.fromEntries(callCases)).toEqual(register.callCases);
  expect(checkWorkedCallLinks(kinds, byRow)).toEqual([]);
  const { fixed, inner } = readFixingCalls(program, sites);
  const byId = new Map(kinds.map(k => [k.id, k]));
  for (const r of inner) {
    expect(kinds.filter(k => (k.callRow ?? k.decisionRow) === r), r).toEqual([]);
  }
  for (const [id, { base, code, domain, parameter, through }] of Object.entries(fixed)) {
    if (!code) {
      expect(domain?.length, id).toBeGreaterThan(0);
      if (parameter) {
        const supplied = new Set<string>();
        for (const [key, invocation] of invocations) {
          if (invocation.target !== parameter.declaration) continue;
          const at = byKey.get(key);
          expect(at && byCall.has(at), invocation.expression).toBe(true);
          for (const value of invocation.argumentTypes[parameter.index]) supplied.add(value);
        }
        expect([...supplied].sort(), id).toEqual(domain!.slice().sort());
        expect(byCall.has(id), id).toBe(false);
      } else {
        const actual = byCall.get(id) ?? [];
        expect(actual.map(k => k.outcome.code).sort(), id).toEqual(domain!.slice().sort());
        for (const k of actual) {
          expect([k.outcome.channel, k.outcome.disposition]).toEqual(publicResult[base.split('#')[1]]);
        }
      }
      continue;
    }
    const conversion = register.convertedCalls[id];
    if (conversion) {
      expect(conversion.input, id).toBe(code);
      expect(conversion.kinds.length, id).toBeGreaterThan(0);
      for (const target of conversion.kinds) {
        const kind = byId.get(target);
        expect(kind && [kind.callRow, kind.decisionRow, ...(kind.sourceRows ?? [])], id).toContain(id);
      }
      continue;
    }
    const selected = (byCall.get(id) ?? []).filter(k => k.outcome.code === code);
    expect(selected.map(k => k.id), id).toHaveLength(1);
    const kind = selected[0];
    expect([kind.outcome.channel, kind.outcome.disposition], id).toEqual(publicResult[base.split('#')[1]]);
    for (const link of through) expect([kind.decisionRow, ...(kind.sourceRows ?? [])]).toContain(link);
    if (kind.outcome.disposition === 'refused' && ['failOperation', 'failNode'].includes(base.split('#')[1])) {
      const status = expectedFailureStatus(base.endsWith('#failNode') ? 'node' : 'operation', code);
      expect(kind.outcome.status, id).toBe(status);
    }
  }
  const choiceCalls = Object.entries(fixed).filter(([id, shape]) =>
    sites.get(id)?.file === 'src/core/route/checkChoiceBindings.ts' &&
    shape.through.some(row => sites.get(row)?.owner === 'invalid'));
  expect(choiceCalls.map(([id]) => byRow.get(id)?.guard)).toEqual([
    'origin.nodeId === node.id || !archive.index.nodeIds.includes(origin.nodeId) || !locateChoice(node, origin)',
    'readNodePath(archive, origin.nodeId, at).ok && source?.ok && source.value.parentId !== node.parentId',
    '!match', '(changed || !matches) && evaluateNode(state, source.value, catalog, intent).ok',
  ]);
  expect(new Set(choiceCalls.map(([id]) => byCall.get(id)?.[0].id)).size).toBe(4);
  const declaration = byCall.get('V83.declarationRules.checkDeclarations.invalid.1');
  expect(declaration?.map(k => k.outcome.code)).toEqual(['clause-choice-invalid']);
  // 再生時の観測値とは独立に、分岐 ID を実装の return と暗黙の出口から読み直す。
  const exits: typeof register.exits = {};
  const branched = new Set(kinds.filter(k => k.branch).map(k => k.callRow ?? k.decisionRow));
  const checker = program.getTypeChecker();
  for (const file of program.getSourceFiles()) {
    if (!sourcePath(file.fileName).startsWith('src/')) continue;
    function visit(node: ts.Node) {
      if (ts.isFunctionLike(node) && 'body' in node && node.body) {
        const id = byKey.get(producerKey(file, node));
        if (id && branched.has(id)) {
          const fn = node as ts.FunctionLikeDeclaration;
          exits[id] = localSuccesses(fn, checker).map(exit =>
            ({ value: exit.value, branch: exitBranch(exit.node, fn) }));
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(exits).toEqual(register.exits);
}, 90_000);

it('uses the same role for comparable success and empty decisions and relays a wording change', () => {
  const sites = [...readVerdictProducers().values()];
  for (const owner of ['readString', 'readBoolean', 'checkReservedInstance', 'checkDiscardReplacement']) {
    expect(sites.filter(s => s.kind === 'wrapper' && s.owner === owner).map(s => s.role)).toEqual(['origin']);
  }
  const wording = sites.find(s => s.owner === 'nameDiagnosticCard' && s.text.startsWith('{ ...diagnostic, reason'));
  expect(wording?.role).toBe('relay');
}, 90_000);

it('detects a diagnostic argument independently of its parameter name', () => {
  const file = 'src/core/history/roleExample.ts';
  const source = [
    "function refuse(word: 'w' | 'z') {",
    "  return { ok: false, diagnostic: { code: word, reason: 'probe', path: [] } } as const;",
    "}",
    "export function choose(flag: boolean) { return flag ? refuse('w') : refuse('z'); }",
  ].join('\n');
  const input = new Map([[file, source]]);
  const calls = [...readVerdictProducers(input).values()].filter(s => s.file === file && s.name === 'refuse');
  expect(calls.map(c => [c.text, c.role])).toEqual([["refuse('w')", 'origin'], ["refuse('z')", 'origin']]);
}, 90_000);

it('links exactly one open input-code family to each repair refusal', () => {
  const sites = register.inputCodeSites;
  expect(sites).toHaveLength(4);
  for (const s of sites) {
    expect(s.domain).toBe('string');
    const at = kinds.filter(k => (k.callRow ?? k.decisionRow) === s.row);
    expect(at).toHaveLength(1);
    expect(at[0].inputCodeSite).toBe(s.row);
    expect(at[0].outcome.codeFrom).toBe(s.codeFrom);
    expect(at[0].outcome.code).toBeUndefined();
  }
});

it('keeps construction evidence distinct from a case at the fixing call', () => {
  const grantRow = 'V83.historyMessages.module.message.10';
  expect(kinds.some(k => k.coverage.some(link => link.mode === 'constructor'))).toBe(false);
  const callers = kinds.filter(k => k.outcome.code === 'grant-source-missing' && k.relatedEvidence
    ?.some(link => link.row === grantRow));
  expect(callers.length).toBeGreaterThan(0);
  const activation = kinds.find(k => k.id === 'K83.ae705b7684649010f6d4');
  expect(activation).toMatchObject({ classification: 'reachable-play', coverage: expect.arrayContaining([
    expect.objectContaining({ mode: 'replay', evaluator: '4' }),
    expect.objectContaining({ mode: 'commit', evaluator: '7' }),
    expect.objectContaining({ mode: 'replay', evaluator: '7' }),
  ]) });
  expect(kinds.find(k => k.id === 'K83.85cebabf0835849cef63')?.classification).toBe('historical-behaviour');
});

it('traces binding-unsupported to the recorded judgment after destructuring the diagnostic', () => {
  const source = 'V83.bindClauses.judgeBinding.failNode.1';
  const successor = 'K83.cda9b7bb34af87215a7c';
  expect(register.convertedCalls[source]).toEqual({ input: 'binding-unsupported', kinds: [successor] });
  expect(kinds.filter(kind => (kind.callRow ?? kind.decisionRow) === source)).toEqual([]);
  expect(kinds.find(kind => kind.id === successor)).toMatchObject({
    sourceRows: [source], outcome: { channel: 'commit', disposition: 'judgment',
      code: 'binding-unsupported', status: '自動判定未対応' },
  });
});

it('leaves no binding, clause or condition kind pending after T111 reconciliation', () => {
  expect(handoff.owners.T111).toEqual([]);
  expect(kinds.filter(kind => kind.owner === 'T111' && kind.scope === 'unclassified')).toEqual([]);
});

it('leaves no operation kind pending after T112 reconciliation', () => {
  expect(handoff.owners.T112).toEqual([]);
  expect(kinds.filter(kind => kind.owner === 'T112' && kind.scope === 'unclassified')).toEqual([]);
});

it('traces the two C13 diagnostic constructors to accepted operation judgments', () => {
  for (const [constructor, retired, successor, code] of [
    ['V83.applyOperations.describeReplacement.failOperation.1', 'K83.caf3f3fe7b65db8c71db',
      'K83.4eb5b9e85d653b537050', 'replacement-not-evaluated'],
    ['V83.fieldEntry.judgeFieldEntries.failOperation.1', 'K83.c8d90b078b124dbdd1d8',
      'K83.02b1d62592298ade8e8e', 'field-entry-unsupported'],
  ]) {
    expect(register.convertedCalls[constructor]).toEqual({ input: code, kinds: [successor] });
    expect(kinds.some(kind => kind.id === retired)).toBe(false);
    expect(kinds.find(kind => kind.id === successor)).toMatchObject({
      sourceRows: [constructor], outcome: { channel: 'operation', disposition: 'judgment',
        code, status: '自動判定未対応' },
    });
  }
});

it('counts the response trial and the annotation refusal at their public exits', () => {
  const operands = ['V83.responseBoard.listLegalResponses.failNode.1', 'V83.responseBoard.listLegalResponses.failNode.2'];
  for (const [i, publicId] of ['K83.response.source', 'K83.response.definition'].entries()) {
    expect(kinds.some(k => (k.callRow ?? k.decisionRow) === operands[i])).toBe(false);
    expect(kinds.find(k => k.id === publicId)?.sourceRows).toContain(operands[i]);
  }
  for (const code of ['breakdown-too-long', 'no-landing', 'no-opponent-reply']) {
    const at = kinds.filter(k => (k.callRow ?? k.decisionRow).startsWith('V83.branchAnnotations.annotateBookBranch.')
      && k.outcome.code === code);
    expect(at.map(k => k.outcome.disposition)).toEqual(['refused']);
  }
});
