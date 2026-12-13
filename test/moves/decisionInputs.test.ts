import { expect, it } from 'vitest';
import { answerMoveDraft, BASELINE_BRANCH_ID, commitDecisionFork, commitDecisionForkDraft,
  commitPlayerAction, createRouteBook, forkTriggerOrder, getBookRevision, listBookDecisions,
  openBookBranch, startDecisionFork, type ActionStep } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, fineMelt, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { resolveSearch } from '../fixtures/trials/afterChain';
import { activateTerminus, applyNoAdd, chooseDraw, placeAcademy } from '../fixtures/trials/terminus';
import { activate, findCard, openTrial, resolution, terminus, vidrium } from '../fixtures/trials/trialBook';
import { inspectAction, requestOtherTriggers } from './chainScene';
import { clause, definition, hand, select, withEffects } from './draftScene';
import { scene } from './scene';
import { activateResponse, commitDraft, playBook } from './windowForkScene';

function search() {
  const start = openTrial([terminus, academy, maecenas, fineMelt], [beast]);
  return activateTerminus(start);
}

it('rejects a repeated or changed Terminus search submitted directly without its chain close or pass', () => {
  const active = search();
  const original = resolveSearch(active, medius);
  const fork = valueOf(startDecisionFork(original, 1));
  const snapshot = structuredClone(original.book);
  for (const added of [medius, vidrium]) {
    const [pass, resolve, close] = resolveSearch(active, added).session.nodes.slice(1);
    const steps = [pass, resolve, close].map(({ executable, historical }): ActionStep => () => {
      const { lifecycle, versions, actor, clauses, usageTransitions } = executable;
      if (lifecycle.kind === 'endTurn') throw Error('Expected a resolution step');
      return { lifecycle, actor, clauses, usageTransitions, definitions: versions.definitions,
        summary: historical.summary, checked: historical.judgment.finding.reason };
    });
    const incomplete = valueOf(commitPlayerAction(fork.session, [steps[0], steps[1]]));
    expect(commitDecisionFork(fork, incomplete)).toMatchObject({ ok: false });
    const complete = valueOf(commitPlayerAction(fork.session, [steps[0], steps[1], steps[2]]));
    const last = complete.actions.at(-1)!;
    const missingPass = { ...complete, nodes: [...fork.session.nodes, ...complete.nodes.slice(-2)],
      actions: [...fork.session.actions, { ...last, nodeIds: last.nodeIds.slice(1) }] };
    expect(commitDecisionFork(fork, missingPass)).toMatchObject({ ok: false });
    expect(commitDecisionFork(fork, complete).ok).toBe(added !== medius);
  }
  expect(original.book).toEqual(snapshot);
});

it('offers the Fine Melt resolution with no recorded clause choices and forks its placement', () => {
  const field = placeAcademy(applyNoAdd(resolveSearch(search(), medius)));
  const active = activate(field, fineMelt, 'summon-and-draw');
  const original = commitDraft(active, chooseDraw(active).draft);
  const index = active.session.actions.length;
  expect(original.session.nodes.at(-2)!.executable.clauses.flatMap(row => row.choices)).toEqual([]);
  expect(listBookDecisions(original)).toContainEqual({ actionIndex: index, canChangeAction: true,
    triggers: undefined });
  const fork = valueOf(startDecisionFork(original, index));
  const changed = inspectAction(fork.session, resolution, q => {
    if (q.kind === 'slot') return select('monster/self/1');
    if (q.kind === 'position') return select('defense');
  });
  const result = commitDecisionForkDraft(fork, changed.draft);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  expect(findCard(result.editor, fineMelt).location).toMatchObject({ slot: 1, position: 'defense' });
  expect(findCard(original, fineMelt).location).toMatchObject({ slot: 0, position: 'attack' });
});

it('rejects opponent-only order changes through the same summon draft and shares own order forks', () => {
  const response = definition([clause('discard', { kind: 'move', cause: 'cost', reason: 'discard',
    to: 'graveyard', selector: { ...hand, relation: 'effectSource' } })],
    { konamiId: 90006, timing: { opportunity: 'response', phases: ['main1'] } });
  const triggers = [90001, 90006].flatMap(konamiId => ['first', 'second'].map(effectKey =>
    definition([], { konamiId, effectKey, timing: { opportunity: 'trigger', phases: ['main1'] } })));
  const { deck, opening, catalog, getCard } = withEffects(scene(), response, ...triggers);
  const book = valueOf(createRouteBook(deck, opening, catalog));
  const start = valueOf(openBookBranch(book, BASELINE_BRANCH_ID, catalog, getCard));
  const [monster,, spell] = opening.hand.map(row => row.card.instanceId);
  const set = playBook(start, { kind: 'procedure', procedure: 'spellTrapSet' }, { source: spell, slot: 0 });
  const responded = activateResponse(set, set.session.nodes[0].executable.id, 90006);
  const prefix = playBook(responded, resolution);
  const index = prefix.session.actions.length;
  const summon = inspectAction(prefix.session, { kind: 'procedure', procedure: 'normal' },
    q => select(q.kind === 'source' ? monster : 'monster/self/0'));
  const { draft, read } = requestOtherTriggers(prefix.session, summon);
  const candidates = read.question.candidates;
  const ids = [90001, 90006].flatMap(cid => candidates.filter(c => c.effect?.konamiId === cid
    && (cid === 90006 || c.card?.instanceId === monster)).map(c => c.id));
  expect(ids).toHaveLength(4);
  const original = commitDraft(prefix, answerMoveDraft(draft, select(...ids)));
  const fork = valueOf(startDecisionFork(original, index));
  const snapshot = structuredClone(original.book);
  const invalid = answerMoveDraft(draft, select(ids[0], ids[1], ids[3], ids[2]));
  expect(forkTriggerOrder(original, index, [0, 1, 3, 2])).toMatchObject({ ok: false });
  expect(commitDecisionForkDraft(fork, invalid)).toMatchObject({ kind: 'refusal' });
  expect(original.book).toEqual(snapshot);
  const own = answerMoveDraft(draft, select(ids[1], ids[0], ids[2], ids[3]));
  const result = commitDecisionForkDraft(fork, own);
  if (result.kind !== 'complete') throw Error(JSON.stringify(result));
  const branch = valueOf(getBookRevision(result.editor.book, result.editor.ref)).branch;
  expect(branch.fork).toMatchObject({ kind: 'decision', decision: 'triggerOrder' });
});
