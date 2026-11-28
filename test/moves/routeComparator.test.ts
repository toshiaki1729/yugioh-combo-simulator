import { expect, it } from 'vitest';
import { readArchive, replayBranch, type ExecutableNode } from '../../src/core';
import { valueOf } from '../core/helpers/branchRoute';
import { buildZoodiacSuenRoute } from '../fixtures/routes/zoodiacSuen';
import { catalog, rat } from '../fixtures/routes/zoodiacScenario';
import { compareRoute } from './routeComparator';
import { reproduceZoodiac } from './reproduceZoodiac';
import { answerMoveDraft, startMoveDraft, undoPlayerAction } from '../../src/moves';
import { confirm, inspectAction } from './chainScene';
import { clause, definition, select, withEffects } from './draftScene';
import { scene } from './scene';

const fixture = buildZoodiacSuenRoute();
const opening = fixture.openings[0];
const { path } = valueOf(replayBranch(valueOf(readArchive(fixture)), fixture.index.baseline, catalog));

function rejectEdit(id: string, edit: (node: ExecutableNode) => ExecutableNode) {
  const changed = path.map(node => node.id === id ? edit(node) : node);
  expect(() => compareRoute(opening, path, changed, catalog)).toThrow('record at ' + id);
}

it('accepts the same player-described activation reentered after undo with fresh IDs', () => {
  const start = scene();
  const source = start.opening.hand[0].card.instanceId;
  let draft = startMoveDraft({ kind: 'manualActivation', source, description: { domain: 'monster' } });
  draft = answerMoveDraft(draft, select('declareName'));
  draft = answerMoveDraft(draft, { kind: 'name', konamiId: 90006 });
  draft = answerMoveDraft(draft, select('finish'));
  draft = answerMoveDraft(draft, { kind: 'notes', notes: { playerChoice: '発動しました。', evidenceNote: '本文を確認しました。' } });
  const first = confirm(start, draft);
  const second = confirm(undoPlayerAction(first), draft);
  const expected = first.nodes[0].executable, actual = second.nodes[0].executable;
  expect(actual.id).not.toBe(expected.id);
  expect(first.state.declarations).toMatchObject([{ historyKey: expected.id, konamiId: 90006 }]);
  expect(second.state.declarations).toMatchObject([{ historyKey: actual.id, konamiId: 90006 }]);
  compareRoute(start.opening, [expected], [actual], start.catalog);
});

it('keeps authored effect revisions literal', () => {
  const activation = path.find(node => node.lifecycle.kind === 'activate')!;
  rejectEdit(activation.id, node => {
    if (node.lifecycle.kind !== 'activate') throw Error('Expected authored activation');
    const link = node.lifecycle.link;
    return { ...node, lifecycle: { ...node.lifecycle, link: {
      ...link, effect: { ...link.effect, revision: node.id } } } };
  });
});

it('keeps an authored declaration key literal when a manual declaration in the same node uses that ID', () => {
  const authoredKey = 'node:move-1';
  const start = withEffects(scene(), definition([
    { key: 'manual', phase: 'activation', isMandatory: true, capability: 'unsupported',
      choices: [], evidenceId: 'synthetic', sourceText: 'test' },
    clause('declare', { kind: 'declareName' }, { choices: [
      { kind: 'declareName', key: 'name', distinctWithin: authoredKey },
    ] }),
  ]));
  const source = start.opening.hand[0].card.instanceId;
  const { draft } = inspectAction(start, { kind: 'activation', source }, q => {
    if (q.kind === 'manualClause') return select(q.candidates.some(row => row.id === 'remove') ? 'finish' : 'declareName');
    if (q.kind === 'declareName') return { kind: 'name', konamiId: q.clauseKey === 'declare' ? 90001 : 90006 };
    if (q.kind === 'manualNotes') return { kind: 'notes', notes: { playerChoice: '発動しました。', evidenceNote: '本文を確認しました。' } };
  });
  const first = confirm(start, draft);
  const second = confirm(undoPlayerAction(first), draft);
  const expected = first.nodes[0].executable, actual = second.nodes[0].executable;
  expect(expected.id).toBe(authoredKey);
  expect(actual.id).not.toBe(authoredKey);
  expect(first.state.declarations.map(row => row.historyKey)).toEqual([expected.id, authoredKey]);
  expect(second.state.declarations.map(row => row.historyKey)).toEqual([actual.id, authoredKey]);
  compareRoute(start.opening, [expected], [actual], start.catalog);
  const changed = { ...actual, clauses: actual.clauses.map(row => row.clauseKey === 'declare'
    ? { ...row, operations: row.operations.map(op => op.kind === 'declareName' ? { ...op, historyKey: actual.id } : op) }
    : row) };
  expect(() => compareRoute(start.opening, [expected], [changed], start.catalog)).toThrow('record at ' + expected.id);
});

it('rejects changing only the chosen deck copy', () => {
  const third = opening.remaining.main.filter(card => card.identity.kind === 'known' && card.identity.konamiId === rat)[1];
  rejectEdit('node:resolve-grant', node => ({ ...node, clauses: node.clauses.map(clause => ({
    ...clause, choices: clause.choices.map(choice => choice.choiceKey === 'copy-deck'
      ? { ...choice, cards: [third.instanceId] } : choice) })) }));
});

it('rejects a playable route that consistently uses the third copy instead of the second', () => {
  const other = reproduceZoodiac(fixture, 3);
  expect(other.nodes.at(-1)?.executable.lifecycle.kind).toBe('closeChain');
  expect(() => compareRoute(opening, path, other.nodes.map(row => row.executable), catalog))
    .toThrow('record at node:resolve-grant');
});

it('rejects changing only the revealed instance', () => {
  rejectEdit('node:resolve-search', node => ({ ...node, clauses: node.clauses.map(clause => ({
    ...clause, operations: clause.operations.map(op => op.kind === 'reveal'
      ? { ...op, card: { ...op.card, instanceId: opening.hand[1].card.instanceId } } : op) })) }));
});

it('rejects changing only the usage host to the other Xyz monster', () => {
  const bow = path.find(node => node.id === 'node:grant')!.usageTransitions[0].subject;
  if (bow.scope !== 'occurrence') throw Error('Missing first Xyz occurrence');
  rejectEdit('node:search', node => ({ ...node, usageTransitions: node.usageTransitions.map(row => ({
    ...row, subject: { ...row.subject, occurrence: bow.occurrence } })) }));
});
