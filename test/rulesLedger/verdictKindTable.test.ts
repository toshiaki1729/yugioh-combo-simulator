import { expect, it } from 'vitest';
import examples from './verdictKindExamples.json';
import handoff from './verdictHandoff.json';
import kinds from './verdictKinds.json';
import register from './verdictKindRegister.json';

it('reconciles every worked outcome with the recorded kind table', () => {
  for (const expected of examples) {
    const { id, outcome, decisionRow, callRow } = expected;
    const actual = kinds.find(k => k.id === id);
    expect(actual?.outcome).toEqual(outcome);
    expect(actual?.decisionRow).toBe(decisionRow);
    expect(actual?.callRow).toBe(callRow);
  }
});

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
  ] as const) {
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
