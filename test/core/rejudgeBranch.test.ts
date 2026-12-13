import { expect, it } from 'vitest';
import {
  applyNode, createInitialState, decodeCatalog, rejudgeBranch, replayBranch, startOpening,
  type Branch, type HistoryNode,
} from '../../src/core';
import { catalog as example, deck, enterRoute, readSaved, saveNode, valueOf, writeArchive } from './helpers/branchRoute';
import { createFixtureHistory } from './helpers/fixtureHistory';
import { data, cost, payment } from './helpers/bindingScene';
import { clause, effect } from './helpers/historyNodes';
import { grantCatalog, prepareGrant } from './helpers/manualGrant';
import { graveyard, monster, move, specify, summon } from './helpers/reducerBoards';
import { compareNodeJudgments, getJudgedOutcome } from '../../src/core/judgment/compareNodeJudgments';

function getCatalog(revision: string, limit: number, needsChoice = false) {
  const choices = needsChoice ? [{ key: 'direction', kind: 'option', optionKeys: ['left', 'right'] }] : [];
  return valueOf(decodeCatalog({ ...data([{ ...cost, choices }], { revision,
    timing: { phases: ['main1'], opportunity: 'response' }, usage: [
      { key: 'twice', scope: 'cardName', period: 'turn', limit, reserveAt: 'activation', consumeOn: 'use' },
    ] }), evidence: example.evidence }));
}

function recordTwoOccurrences() {
  const catalog = getCatalog('1', 2);
  const { opening, state } = valueOf(startOpening(deck,
    specify([90001, 90001, 90002, 90002, 90003].map(konamiId => ({ kind: 'card', konamiId })))));
  const nodes: HistoryNode[] = [];
  const history = createFixtureHistory(state, catalog, nodes, 'example');
  const [first, second] = state.cards;
  const placements = [monster(first), monster(second, 1)];
  history.commit({ id: 'node:place', summary: '2 体を場に出しました。',
    lifecycle: { kind: 'procedure', opens: { kind: 'afterProcedure', id: 'window:place' } },
    clauses: [clause('place', 'procedure', summon(first, placements[0], 'special'), summon(second, placements[1], 'special'))] });
  const usage = { scope: 'cardName', konamiId: effect.konamiId, player: 'self', policyKey: 'twice' } as const;
  for (const [i, name] of ['first', 'second'].entries()) {
    history.activate(name, { instanceId: state.cards[i].instanceId, location: placements[i] }, effect, name,
      { usage, clauses: [clause('pay', 'activation', payment)] });
  }
  history.pass('second');
  history.resolve('second', [], 'second');
  history.resolve('first', [], 'first');
  history.close('finish');
  const branch: Branch = { id: 'branch:twice', revision: '1', openingId: opening.id, context: deck.context,
    tip: 'node:close-finish', fork: null, criticalWindows: [], memo: [] };
  const archive = writeArchive(branch, { decks: [deck], openings: [opening], nodes, evidence: example.evidence });
  return { archive, read: readSaved(archive), branch, catalog };
}

it.each([true, false])('requires a new choice in a failed clause only if an operation ran (%s)', executed => {
  const { entries, route } = enterRoute();
  const opening = entries.openings[0];
  const state = createInitialState(opening);
  const charge = { ...cost, phase: 'resolution' };
  const catalog = valueOf(decodeCatalog(data([charge])));
  const nodes: HistoryNode[] = [];
  const history = createFixtureHistory(state, catalog, nodes, 'example');
  history.activate('first', state.cards[0], effect, 'first');
  history.pass('first');
  history.resolve('first', [{ ...clause('pay', 'resolution', ...(executed ? [payment] : [])),
    status: 'failed', code: 'partial', reason: '適用できませんでした。' }], 'partial');
  history.close('first');
  const branch = { ...route.branch, tip: nodes.at(-1)!.executable.id, criticalWindows: [] };
  const read = readSaved(writeArchive(branch, { ...entries, nodes }));
  const newer = valueOf(decodeCatalog(data([{ ...charge,
    choices: [{ kind: 'option', key: 'direction', optionKeys: ['left', 'right'] }] }], { revision: '2' })));
  const report = valueOf(rejudgeBranch(read, branch, newer));
  expect(report.changed.map(row => row.nodeId)).toEqual(executed ? ['node:resolve-first'] : []);
  if (executed) {
    expect(report.blockedAt).toMatchObject({ nodeId: 'node:resolve-first', code: 'choice-not-recorded',
      clauseKey: 'pay', detail: 'direction' });
    expect(report.awaitingRecheck).toMatchObject([{ nodeId: branch.tip, blockedBy: 'node:resolve-first' }]);
  } else {
    expect(report.blockedAt).toBeUndefined();
    expect(report.awaitingRecheck).toEqual([]);
  }
});

it('distinguishes a different missing selector fact from new wording for the same fact after JSON', () => {
  const { entries, route } = enterRoute();
  const state = createInitialState(entries.openings[0]);
  function selectorCatalog(fact: 'level' | 'race') {
    const action = { kind: 'move', reason: 'send', cause: 'cost', to: 'graveyard',
      selector: { side: 'actor', zones: ['hand'],
        attributes: fact === 'level' ? { level: 4 } : { race: 'warrior' } } };
    return valueOf(decodeCatalog(data([{ ...cost, action }])));
  }
  const node = { ...route.path[0], clauses: [clause('pay', 'activation',
    move(state.cards[0], graveyard, 'send', 'cost'))] };
  const result = applyNode(state, node, selectorCatalog('level'));
  if (result.ok) throw new Error('Expected a missing level');
  const record = saveNode(node);
  record.historical.operationsApplied = false;
  record.historical.judgment = { ...result.judgment, finding: {
    ...result.judgment.finding, reason: '以前の説明です。' } };
  const read = readSaved(writeArchive(route.branch, { ...entries, nodes: [record] }));
  const different = valueOf(rejudgeBranch(read, route.branch, selectorCatalog('race')));
  expect(different.wordingOnly).toEqual([]);
  expect(different.changed).toMatchObject([{ nodeId: node.id,
    previous: { judgment: { finding: { code: 'selector-fact-unknown', factKey: 'level' } } },
    current: { judgment: { finding: { code: 'selector-fact-unknown', factKey: 'race' } } } }]);
  const same = valueOf(rejudgeBranch(read, route.branch, selectorCatalog('level')));
  expect(same.changed).toEqual([]);
  expect(same.wordingOnly.map(row => row.nodeId)).toEqual([node.id]);
  delete record.historical.judgment.finding.factKey;
  const legacy = readSaved(writeArchive(route.branch, { ...entries, nodes: [record] }));
  expect(valueOf(legacy.nodes[0].historical).judgment).toEqual(record.historical.judgment);
});

it('changes only the second field occurrence under a reduced card-name usage limit', () => {
  const { archive, read, branch, catalog } = recordTwoOccurrences();
  const newer = getCatalog('2', 1);
  const original = JSON.stringify(read);
  const path = valueOf(replayBranch(read, branch, catalog)).path;
  const activations = path.flatMap(node => node.lifecycle.kind === 'activate' ? [node.lifecycle.link] : []);
  expect(activations.map(link => link.effect.konamiId)).toEqual([effect.konamiId, effect.konamiId]);
  expect(new Set(activations.map(link => link.source.instanceId)).size).toBe(2);
  const occurrences = activations.flatMap(link => link.source.location.zone === 'monster'
    ? [link.source.location.occurrenceId] : []);
  expect(new Set(occurrences).size).toBe(2);
  const report = valueOf(rejudgeBranch(read, branch, newer));
  expect(report.changed.map(row => row.nodeId)).toEqual(['node:second']);
  expect(report.wordingOnly).toEqual([]);
  const [change] = report.changed;
  expect(change.previous.judgment).toEqual(archive.nodes[2].historical.judgment);
  expect(change.previous).toMatchObject({ judgment: { status: '合法', origin: 'recorded', finding: { code: 'binding-complete' } },
    clauses: [{ clauseKey: 'pay', operations: [payment] }], versions: { definitions: [{ revision: '1' }] } });
  expect(change.current).toMatchObject({ judgment: { status: '条件を満たさない', origin: 'recomputed',
    finding: { code: 'usage-limit-reached', detail: 'twice' } }, clauses: [], usageTransitions: [],
    versions: { definitions: [{ revision: '2' }] } });
  expect(report.awaitingRecheck.map(({ nodeId, blockedBy }) => [nodeId, blockedBy]))
    .toEqual(path.slice(3).map(node => [node.id, 'node:second']));
  expect(JSON.stringify(read)).toBe(original);
});

it('stops at the first newly required unrecorded choice and preserves every old judgment', () => {
  const { read, archive, branch } = recordTwoOccurrences();
  const report = valueOf(rejudgeBranch(read, branch, getCatalog('2', 2, true)));
  expect(report.changed.map(row => row.nodeId)).toEqual(['node:first']);
  expect(report.blockedAt).toMatchObject({ code: 'choice-not-recorded', clauseKey: 'pay', nodeId: 'node:first',
    detail: 'direction', path: ['clauses', 0, 'choices'] });
  expect(report.changed[0].current.judgment.status).toBe('情報不足');
  expect(report.awaitingRecheck.map(row => [row.nodeId, row.blockedBy]))
    .toEqual(archive.nodes.slice(2).map(row => [row.executable.id, 'node:first']));
  expect(read.nodes.map(row => valueOf(row.historical))).toEqual(archive.nodes.map(row => row.historical));
});

it('separates a wording-only reason change from a different stable code or clause key', () => {
  const { archive, branch } = recordTwoOccurrences();
  const newer = getCatalog('2', 2);
  for (const [key, change] of [['reason', '以前の説明です。'], ['code', 'older-finding'], ['clauseKey', 'other']] as const) {
    const saved = structuredClone(archive);
    saved.nodes[1].historical.judgment.finding[key] = change;
    const report = valueOf(rejudgeBranch(readSaved(saved), branch, newer));
    expect(report.awaitingRecheck).toEqual([]);
    expect(report.changed.map(row => row.nodeId)).toEqual(key === 'reason' ? [] : ['node:first']);
    expect(report.wordingOnly.map(row => row.nodeId)).toEqual(key === 'reason' ? ['node:first'] : []);
    const [row] = [...report.changed, ...report.wordingOnly];
    expect(row.previous.judgment.finding[key]).toBe(change);
    expect(row.current.judgment.finding).toEqual(archive.nodes[1].historical.judgment.finding);
  }
});

it('rechecks a newly supported manual operation without changing its archived label', () => {
  const { board, node, branch, entries, catalog } = prepareGrant();
  const applied = applyNode(board, node, catalog);
  if (!applied.ok) throw new Error(applied.diagnostic.reason);
  const record = saveNode(applied.executable);
  record.historical.judgment = { ...applied.judgment!, origin: 'manual' };
  const tip = { ...branch, tip: node.id };
  const read = readSaved(writeArchive(tip, { ...entries, nodes: [...entries.nodes, record] }));
  const report = valueOf(rejudgeBranch(read, tip, grantCatalog('supported')));
  expect(report.blockedAt).toBeUndefined();
  expect(report.manual).toMatchObject([{ nodeId: node.id, status: 'now-verifiable' }]);
  expect(valueOf(read.nodes.at(-1)!.historical).labels).toContain('手動処理');
  const ambiguous = valueOf(rejudgeBranch(read, tip, grantCatalog('ambiguous')));
  expect(ambiguous.blockedAt).toMatchObject({ code: 'definition-ambiguous', nodeId: node.id });
});

it('compares the clause key and operation arguments even with the same judgment and finding code', () => {
  const { archive } = recordTwoOccurrences();
  const first = archive.nodes[1];
  const original = getJudgedOutcome(first.executable, first.historical.judgment, true);
  const [paid] = original.clauses;
  for (const changed of [{ ...paid, clauseKey: 'second-payment' },
    { ...paid, operations: [{ ...payment, amount: 200 }] }, { ...paid, operations: [] }]) {
    expect(compareNodeJudgments(original, { ...original, clauses: [changed] })).toBe('changed');
  }
});

it('rejects a recorded payment when the newer catalog requires a different amount', () => {
  const { read, branch } = recordTwoOccurrences();
  const catalog = getCatalog('2', 2);
  const revised = valueOf(decodeCatalog({ ...catalog, cards: catalog.cards.map(card => ({ ...card,
    effects: card.effects.map(def => ({ ...def, clauses: def.clauses.map(row => ({
      ...row, action: { kind: 'payLifePoints', amount: 200 },
    })) })),
  })) }));
  const report = valueOf(rejudgeBranch(read, branch, revised));
  expect(report.changed.map(row => row.nodeId)).toEqual(['node:first']);
  const [row] = report.changed;
  expect(row.previous.clauses[0].operations).toEqual([payment]);
  expect(row.current.clauses).toEqual([]);
  expect(report.blockedAt).toMatchObject({ code: 'clause-operation-invalid', clauseKey: 'pay' });
});
