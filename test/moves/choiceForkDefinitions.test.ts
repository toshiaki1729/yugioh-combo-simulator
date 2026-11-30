import { expect, it } from 'vitest';
import { applyNode, correctSharedStep, createInitialState, forkBranch, replayBranch,
  type EffectDefinition, type ExecutableNode, type NodeId } from '../../src/core';
import { answerMoveDraft, listBookChoices, openBookBranch, startChoiceForkDraft } from '../../src/moves';
import { catalog as artmage } from '../core/helpers/artmageScene';
import { alternative, catalog, enterRoute, readSaved, saveNode, valueOf, writeArchive } from '../core/helpers/branchRoute';
import { clause as record, step } from '../core/helpers/historyNodes';
import { monster, summon } from '../core/helpers/reducerBoards';
import { buildMediusBaselineRoute } from '../fixtures/routes/mediusBaseline';
import { clause, definition, drive, hand, reference, select } from './draftScene';
import { checkLanding, commitDraft, openFixtureBook } from './windowForkScene';

function procedureScene() {
  const { entries, route } = enterRoute();
  const state = createInitialState(entries.openings[0]);
  const card = state.cards[0];
  const to = monster(card);
  const procedure = definition([
    clause('select', { kind: 'choose' }, { phase: 'procedure', evidenceId: 'example', choices: [
      { key: 'mode', kind: 'option', optionKeys: ['one', 'two'] }] }),
    clause('summon', { kind: 'summon', selector: hand, method: 'normal' },
      { phase: 'procedure', evidenceId: 'example' }),
  ], { domain: 'procedure', timing: { phases: ['main1'], opportunity: 'procedure' } });
  const revised = { ...procedure, revision: '2' };
  const other = { ...procedure, effectKey: 'other' };
  const trigger = definition([], { effectKey: 'after-summon', timing: { phases: ['main1'], opportunity: 'trigger' } });
  const definitions = { ...catalog, cards: catalog.cards.map(row => row.konamiId === procedure.konamiId
    ? { ...row, effects: [revised, other, trigger], previousEffects: [procedure] } : row) };
  function makeNode(id: NodeId, optionKey: string, governing: EffectDefinition): ExecutableNode {
    const pin = reference(governing);
    const node = step(state, id, { kind: 'procedure', opens: { kind: 'afterProcedure', id: `window:${id}` },
      triggerOrder: [{ source: { instanceId: card.instanceId, location: to }, effect: reference(trigger) }] });
    return { ...node, versions: { ...node.versions, definitions: [pin, reference(trigger)] }, clauses: [
      { ...record('select', 'procedure'), choices: [{ kind: 'option', choiceKey: 'mode', optionKey }] },
      { ...record('summon', 'procedure', summon(card, to, 'normal')), effect: pin }] };
  }
  const first = makeNode('node:first', 'one', procedure);
  const branch = { ...route.branch, tip: first.id, criticalWindows: [] };
  const archive = writeArchive(branch, { ...entries, nodes: [saveNode(first)] });
  const point = { kind: 'choice', nodeId: first.id, clauseKey: 'select', choiceKey: 'mode' } as const;
  const read = readSaved(archive);
  valueOf(replayBranch(read, branch, definitions));
  return { first, branch, archive, makeNode, state, definitions, point, read, procedure, revised, other };
}

it.each(['revision', 'effectKey'])('refuses a different governing procedure %s at fork and archived replay', field => {
  const { branch, makeNode, state, definitions, point, read, revised, other, archive } = procedureScene();
  const changed = makeNode('node:alternative', 'two', field === 'revision' ? revised : other);
  expect(applyNode(state, changed, definitions).ok).toBe(true);
  const failure = { ok: false, diagnostic: { code: 'fork-point-invalid' } };
  const forked = forkBranch(read, branch, alternative, { ...point, alternative: changed }, definitions);
  const child = { ...branch, ...alternative, tip: changed.id, fork: { ...point, alternativeNodeId: changed.id } };
  const stored = writeArchive(branch, { ...archive, nodes: [...archive.nodes, saveNode(changed)] }, [child]);
  expect.soft(forked).toMatchObject(failure);
  expect(replayBranch(readSaved(stored), child, definitions)).toMatchObject(failure);
});

it('keeps the choice child’s revision when a correction only removes the post-summon trigger order', () => {
  const { first, branch, archive, makeNode, definitions, point, read, procedure } = procedureScene();
  const changed = makeNode('node:alternative', 'two', procedure);
  const child = valueOf(forkBranch(read, branch, alternative, { ...point, alternative: changed }, definitions));
  const saved = writeArchive(branch, { ...archive, nodes: [...archive.nodes, saveNode(child.path[0])] }, [child.branch]);
  if (first.lifecycle.kind !== 'procedure') throw Error('Expected procedure');
  const { triggerOrder, ...lifecycle } = first.lifecycle;
  const result = valueOf(correctSharedStep(saved, { kind: 'replace', node: { ...first, lifecycle } }, 'corrected', definitions));
  expect(result.branches.map(row => row.branch.id)).toEqual([branch.id]);
  expect(result.archive.branches.filter(row => row.id === child.branch.id)).toEqual([child.branch]);
  const reopened = valueOf(replayBranch(readSaved(result.archive), child.branch, definitions));
  expect(reopened.state).toEqual(child.state);
});

it('forks Medius to hand when the original summon explicitly names the resolving link’s effect', () => {
  const archive = buildMediusBaselineRoute();
  const id = 'node:resolve-link:medius';
  const nodes = archive.nodes.map(row => {
    if (row.executable.id !== id) return row;
    const [main] = row.executable.versions.definitions;
    const clauses = row.executable.clauses.map(clause => clause.clauseKey === 'summon'
      ? { ...clause, effect: main } : clause);
    const versions = { ...row.executable.versions, definitions: [main, ...clauses.flatMap(c => c.effect ?? [])] };
    return { executable: { ...row.executable, clauses, versions }, historical: { ...row.historical, versions } };
  });
  const evidence = new Map([...artmage.evidence, ...archive.evidence].map(row => [row.id, row]));
  const definitions = { ...artmage, evidence: [...evidence.values()] };
  const parent = openFixtureBook({ ...archive, nodes }, definitions);
  const point = valueOf(listBookChoices(parent, id)).find(row => row.choiceKey === 'destination')!;
  const fork = valueOf(startChoiceForkDraft(parent, point));
  const changed = drive(fork.editor.session, answerMoveDraft(fork.draft, select('hand')));
  const child = checkLanding(commitDraft(fork.editor, changed.draft));
  expect(child.session.state.cards.find(row => row.instanceId === 'instance:main-cid-21423-1')?.location.zone).toBe('hand');
  expect(valueOf(openBookBranch(child.book, parent.ref.id, definitions, parent.session.getCard)).session.state)
    .toEqual(parent.session.state);
});
