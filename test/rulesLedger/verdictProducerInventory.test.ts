import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import ledger from './ledger.json';
import auditedDigests from './verdictProducerDigests.json';
import retired from './verdictRetiredIds.json';
import passThrough from './verdictPassThrough.json';
import reconciliation from './verdictT74Reconciliation.json';
import deckReconciliation from './verdictT88Reconciliation.json';
import { readVerdictProducers, reconcileVerdictProducers } from './verdictProducerInventory';

const superseded = new Set([...reconciliation.supersededRows, ...deckReconciliation.supersededRows]);
const active = ledger.rows.filter(row => row.kind === 'verdict' && !superseded.has(row.id));
const excluded = passThrough.groups.flatMap(group => group.ids).filter(id => !superseded.has(id));
const ids = new Set([...active.map(row => row.id), ...excluded]);
vi.setConfig({ testTimeout: 90_000 });

it('reconciles the verdict inventory with the current sources and ledger', () => {
  const sites = readVerdictProducers();
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([]);
  const replacements = Object.entries({ ...reconciliation.replacements, ...deckReconciliation.replacements });
  const retirements = Object.entries(reconciliation.retirements);
  expect([...replacements.map(([id]) => id), ...retirements.map(([id]) => id)].sort())
    .toEqual([...superseded].sort());
  expect(superseded.size).toBe(reconciliation.supersededRows.length + deckReconciliation.supersededRows.length);
  const historicalIds = new Set([
    ...ledger.rows.filter(row => row.kind === 'verdict').map(row => row.id),
    ...passThrough.groups.flatMap(group => group.ids),
  ]);
  for (const id of superseded) {
    expect(historicalIds.has(id), id).toBe(true);
    expect(sites.has(id), id).toBe(false);
  }
  for (const [id, successor] of replacements) {
    expect(sites.has(successor) && ids.has(successor), id).toBe(true);
  }
  for (const [id, { file, anchor, reason }] of retirements) {
    expect(reason.trim(), id).not.toBe('');
    expect(anchor.trim(), id).not.toBe('');
    expect(readFileSync(file, 'utf8'), id).toContain(anchor);
  }
  expect(new Set(retired.ids).size).toBe(retired.ids.length);
  expect(retired.ids.filter(id => ids.has(id))).toEqual([]);
  expect(new Set(excluded).size).toBe(excluded.length);
  expect(ids.size).toBe(active.length + excluded.length);
  for (const group of passThrough.groups) expect(group.reason.trim()).not.toBe('');
  expect(excluded).toEqual(expect.arrayContaining([
    'V83.replayBranch.forkBranch.write.S09f191570685038b',
    'V83.replayBranch.replayPath.write.Sb1c28e0cb53695a5',
    'V83.questionMessages.moveVerbs.decider.S6ef19a1502287d4f',
  ]));
  // 照会が返す不足情報への追記は、履歴に同じ判定を写す操作とは役割が異なる。
  expect(active.some(row => row.id === 'V83.responseBoard.findResponse.write.S64f11f97c0859afc')).toBe(true);
  for (const row of active) {
    const site = sites.get(row.id)!;
    expect(row.locations[0].split('#', 1)[0]).toBe(site.file);
    expect(row.role).toBe(site.role);
    expect(row.unresolvedCall).toEqual(site.unresolvedCall);
    if (site.name === 'call') expect(row.callee).toEqual(site.callee);
  }
});

it('matches the wrapper definitions and call counts from the independent source pass', () => {
  const sites = [...readVerdictProducers().values()];
  // 呼び出し数は rg とソースの目視確認から写しています。
  const calls = {
    checkReservedInstance: { advanceLifecycle: 1, applySummon: 1, moveRules: 4, responseSelection: 1,
      board: 1, choiceDraft: 1, draftQuestions: 1, groupDeckCandidates: 1,
      procedureChoices: 2, procedureDraft: 2, routeArchive: 1, triggerDraft: 1 },
    failRoute: { archiveSharedLandings: 1, checkArchiveIndex: 1, createRouteArchive: 8,
      rejudgeBranch: 1, checkChoiceBindings: 3, readBranchPath: 4, recheckRevision: 1,
      replayBranch: 4, revisionPlan: 3, revisionScope: 1 },
    failResponse: { queryResponseEligibility: 1, responseBoard: 2, responseClauses: 11,
      responseKnowledge: 1, responseSelection: 3, responseTargets: 1, responseTrials: 4 },
  };
  for (const [name, expected] of Object.entries(calls)) {
    const counts = new Map<string, number>();
    for (const site of sites.filter(site => site.name === name)) {
      const file = site.file.split('/').at(-1)!.slice(0, -3);
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual(expected);
  }
  for (const [file, owner, name, count] of [
    ['src/core/operations/moveRules.ts', 'checkReservedInstance', 'failOperation', 2],
    ['src/core/route/routeMessages.ts', 'failRoute', 'object', 1],
    ['src/core/history/responseMessages.ts', 'failResponse', 'object', 1],
  ] as const) {
    expect(sites.filter(site => site.file === file && site.owner === owner && site.name === name))
      .toHaveLength(count);
  }
});

it('matches condition results and response message keys from the independent source pass', () => {
  const sites = [...readVerdictProducers().values()];
  // 条件の戻り値は rg の検索結果を読み、型宣言と区別して数えています。
  const conditionsIn = (file: string) => sites.filter(site => site.file === `src/core/history/${file}.ts`
    && (site.kind === 'condition' || site.kind === 'unverified'))
    .map(site => [site.owner, site.code]);
  expect(conditionsIn('respondedEffect')).toEqual([
    ['evaluateRespondedEffect', 'disproved'], ['evaluateRespondedEffect', 'disproved'],
    ['evaluateRespondedEffect', "'trap-subtype-unknown'"], ['evaluateRespondedEffect', 'disproved'],
    ['evaluateRespondedEffect', "'responded-resolution-unknown'"],
  ]);
  expect(conditionsIn('evaluateConditions')).toEqual([
    ['combine', 'disproved'], ['evaluateException', 'disproved'],
    ['checkMonsterSourceFace', 'activation-not-evaluated'],
    ['checkMonsterSourceFace', "'activation-source-face-down'"],
    ['evaluateDeck', 'activation-not-evaluated'], ['evaluateDeck', "'hidden'"],
    ['evaluateDeck', "'fact'"], ['evaluateDeck', 'disproved'],
    ['evaluate', "'fact'"], ['evaluate', 'disproved'], ['evaluate', 'activation-not-evaluated'],
    ['evaluate', "'battle-step-unknown'"], ['evaluate', 'activation-not-evaluated'],
    ['evaluatePresence', "'fact'"], ['evaluatePresence', 'disproved'],
    ['evaluatePresence', "'fact'"], ['evaluatePresence', "'hidden'"],
    ['evaluatePresence', 'disproved'], ['evaluateConditions', "'fact'"],
  ]);
  const messages = sites.filter(site => site.file === 'src/core/history/responseMessages.ts'
    && site.kind === 'message');
  expect(messages.map(site => site.code)).toEqual([
    'clause-not-selected', 'battle-step-unknown', 'responded-resolution-unknown',
    'trap-subtype-unknown', 'response-available', 'response-detail', 'activation-cost-unverified',
    'recorded-activation-unverified', 'response-originals-refused',
    'response-source-reservation-unverified', 'hand-permission-unverified',
    'activation-target-missing', 'activation-target-unknown', 'activation-slot-missing',
  ]);
});

it('matches diagnostic and status object forms from the independent source pass', () => {
  const sites = [...readVerdictProducers().values()];
  for (const [file, owner, kind, code] of [
    ['src/core/history/responseSelection.ts', 'checkResponseSourceReservation', 'judgment', 'code'],
    ['src/core/history/activationConditions.ts', 'checkActivationConditions', 'judgment',
      "result.code ?? 'activation-condition-unmet'"],
    ['src/core/history/activationConditions.ts', 'checkActivationConditions', 'diagnostic',
      "'activation-zone-unknown'"],
    ['src/core/history/checkSource.ts', 'findUnboundSource', 'diagnostic', "'hand-permission-unverified'"],
    ['src/moves/actionEdit.ts', 'publishActionEdit', 'diagnostic', "'edit-preview-stale'"],
    ['src/moves/manualPreview.ts', 'prepare', 'judgment', 'status'],
    ['src/moves/effectCandidates.ts', 'checkFaceUpActivation', 'judgment', 'status'],
  ]) {
    expect(sites.filter(site => site.file === file && site.owner === owner && site.name === 'object'
      && site.kind === kind && site.code === code)).toHaveLength(1);
  }
  expect(sites.some(site => site.file === 'src/core/judgment/decodeJudgment.ts'
    && site.name === 'object' && site.code === 'readString')).toBe(false);
});

it('flags an added producer even when it emits a code that already has a row', () => {
  const file = 'src/core/history/applyNode.ts';
  const source = readFileSync(file, 'utf8');
  const added = "\nfunction auditSample(id: NodeId) { return failNode('history-prefix-invalid', id, []); }\n";
  const sites = readVerdictProducers(new Map([[file, source + added]]));
  const [addedId] = [...sites].filter(([, site]) => site.owner === 'auditSample'
    && site.name === 'failNode').map(([id]) => id);
  expect(addedId).toMatch(/^V83\.applyNode\.auditSample\.failNode\.S/u);
  const [wrapperId] = [...sites].filter(([, site]) => site.owner === 'auditSample'
    && site.semantic === 'wrapper').map(([id]) => id);
  expect(wrapperId).toMatch(/^V83\.applyNode\.auditSample\.wrapper\.S/u);
  expect(reconcileVerdictProducers(sites, ids, auditedDigests).sort()).toEqual([
    `unclassified-verdict: ${wrapperId}`,
    `unclassified-verdict: ${addedId}`, `changed-verdicts: ${file}`,
  ].sort());
});

it('flags a new message key and a change to an existing diagnostic branch', () => {
  const messageFile = 'src/core/operations/operationMessages.ts';
  const nodeFile = 'src/core/history/applyNode.ts';
  const messages = readFileSync(messageFile, 'utf8').replace(
    'const messages = {', "const messages = { 'audit-sample': () => 'sample',",
  );
  const reducer = readFileSync(nodeFile, 'utf8').replace(
    "state.phase !== node.phase", "state.phase === node.phase",
  );
  const sites = readVerdictProducers(new Map([[messageFile, messages], [nodeFile, reducer]]));
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual(expect.arrayContaining([
    `changed-verdicts: ${messageFile}`, `changed-verdicts: ${nodeFile}`,
  ]));
  expect([...sites].filter(([, site]) => site.code === 'audit-sample')).toHaveLength(1);
});

it('keeps later IDs attached to their original branches when a same-code check is inserted', () => {
  const file = 'src/core/operations/applySummon.ts';
  const source = readFileSync(file, 'utf8');
  const mutated = source.replace('  if (method === \'normal\' && !state.players',
    "  if (method === 'ritual') return failOperation('summon-location-invalid', card.instanceId);\n"
    + "  if (method === 'normal' && !state.players");
  const before = readVerdictProducers();
  const sites = readVerdictProducers(new Map([[file, mutated]]));
  const [added] = [...sites].filter(([id]) => !ids.has(id));
  expect(added[0]).toMatch(/^V83\.applySummon\.checkSummon\.failOperation\.S/u);
  expect(added[1].guard).toBe("method === 'ritual'");
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([
    `unclassified-verdict: ${added[0]}`, `changed-verdicts: ${file}`,
  ]);
  for (const [id, site] of before) {
    expect(sites.get(id)?.anchor).toBe(site.anchor);
  }
});

it('finds aliased failures, wrappers and inline diagnostics in a newly created source file', () => {
  const file = 'src/core/route/auditSample.ts';
  const source = `
    import { failOperation as refuse } from '../operations/operationMessages';
    import * as route from '../route/routeMessages';
    import { checkReservedInstance as reserved } from '../operations/moveRules';
    export function audit(diagnostic, state, id) {
      if (id === 'first') return refuse('duel-ended', id);
      if (id === 'second') return route.failRoute('fork-point-invalid', [], id);
      if (id === 'third') return reserved(state, id, ['card'], 'reserved-hand-cost');
      if (id === 'fourth') return { ok: false, diagnostic };
      return { ok: false, diagnostic: { code: 'audit-inline' } };
    }
  `;
  const sites = readVerdictProducers(new Map([[file, source]]));
  const added = [...sites].filter(([, site]) => site.file === file);
  expect(added.filter(([, site]) => site.semantic !== 'wrapper')
    .map(([, site]) => [site.name, site.code])).toEqual([
    ['failOperation', "'duel-ended'"], ['failRoute', "'fork-point-invalid'"],
    ['checkReservedInstance', "'reserved-hand-cost'"], ['object', 'diagnostic'],
    ['object', "'audit-inline'"],
  ]);
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([
    ...added.map(([id]) => `unclassified-verdict: ${id}`), `changed-verdicts: ${file}`,
  ]);
});

it('flags new condition verdicts with and without an inline finding and a new response message', () => {
  const file = 'src/core/history/respondedEffect.ts';
  const messageFile = 'src/core/history/responseMessages.ts';
  const source = readFileSync(file, 'utf8') + `
    function auditCondition(fact: string) {
      if (fact === 'missing') return { kind: 'undecidable', cause: 'fact',
        finding: { code: 'audit-unknown' } } as const;
      if (fact === 'hidden') return { kind: 'undecidable', cause: 'hidden', zone: 'deck' };
      return { kind: 'disproved', finding: { code: 'audit-disproved' } };
    }
  `;
  const messages = readFileSync(messageFile, 'utf8').replace('const responseMessages = {',
    "const responseMessages = { auditMessage: 'sample',");
  const sites = readVerdictProducers(new Map([[file, source], [messageFile, messages]]));
  const added = [...sites].filter(([id]) => !ids.has(id));
  expect(added.filter(([, site]) => site.semantic !== 'wrapper')
    .map(([, site]) => [site.kind, site.code])).toEqual([
    ['condition', "'audit-unknown'"], ['condition', "'hidden'"], ['condition', "'audit-disproved'"],
    ['message', 'auditMessage'],
  ]);
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([
    ...added.map(([id]) => `unclassified-verdict: ${id}`),
    `changed-verdicts: ${file}`, `changed-verdicts: ${messageFile}`,
  ]);
});

it('reports the inverted predecessor guard without renaming the reservation producer', () => {
  const file = 'src/core/operations/moveRules.ts';
  const source = readFileSync(file, 'utf8');
  const original = 'if (effectLink) {\n      const owner';
  const changed = source.replaceAll('\r\n', '\n').replace(original, 'if (!effectLink) {\n      const owner');
  expect(changed).toContain('if (!effectLink) {\n      const owner');
  const sites = readVerdictProducers(new Map([[file, changed]]));
  expect(sites.get(reconciliation.replacements[
    'V83.moveRules.checkReservedHandChoice.checkReservedInstance.S8120dca6a7a0052d']))
    .toBeDefined();
  const errors = reconcileVerdictProducers(sites, ids, auditedDigests);
  expect(errors.filter(error => error.startsWith('changed-verdicts:'))).toEqual([`changed-verdicts: ${file}`]);
  const before = readVerdictProducers();
  for (const error of errors.filter(error => !error.startsWith('changed-verdicts:'))) {
    const [kind, id] = error.split(': ');
    const site = (kind === 'stale-verdict' ? before : sites).get(id)!;
    expect(site.file).toBe(file);
    expect(['call', 'decider']).toContain(site.semantic);
  }
});

it('distinguishes identical failures in matching cases of different switches', () => {
  const file = 'src/core/operations/auditSwitch.ts';
  const source = `
    function audit(first, second) {
      switch (first) { case 'draw': return failOperation('duel-ended'); }
      switch (second) { case 'draw': return failOperation('duel-ended'); }
    }
  `;
  const sites = readVerdictProducers(new Map([[file, source]]));
  const added = [...sites].filter(([, site]) => site.file === file);
  expect(added).toHaveLength(2);
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([
    ...added.map(([id]) => `unclassified-verdict: ${id}`), `changed-verdicts: ${file}`,
  ]);
});

it('retains the IDs and digests when whitespace inside a call and its guard changes', () => {
  const file = 'src/core/history/applyNode.ts';
  const versionFile = 'src/core/operations/moveRules.ts';
  const source = readFileSync(file, 'utf8');
  const versions = readFileSync(versionFile, 'utf8');
  const spaced = versions.replace('Number(evaluator)', 'Number( evaluator )');
  const formatted = source.replace('state.phase !== node.phase', 'state.phase  !==\n    node.phase')
    .replace("failNode('history-phase-invalid', node.id, ['phase'])",
      "failNode(  'history-phase-invalid',\n    node.id, [ 'phase' ])");
  expect(formatted).not.toBe(source);
  expect(spaced).not.toBe(versions);
  const sites = readVerdictProducers(new Map([[file, formatted], [versionFile, spaced]]));
  expect(reconcileVerdictProducers(sites, ids, auditedDigests)).toEqual([]);
});
