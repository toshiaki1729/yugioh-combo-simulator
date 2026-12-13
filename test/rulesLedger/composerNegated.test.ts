import { expect, it } from 'vitest';
import { applyNode } from '../../src/core';
import { answerMoveDraft, commitMoveDraft } from '../../src/moves';
import { inspectAction } from '../moves/chainScene';
import { clause, definition, select, withEffects } from '../moves/draftScene';
import { fieldMonster, prepareCard } from './activationAuditScene';
import { scene } from './basicAuditScene';
import { auditCommit, auditRead, draftWith, finishManual } from './composerAuditScene';

const resolve = { kind: 'resolution' } as const;

function prepareLink(described: boolean) {
  const original = definition([clause('draw', { kind: 'draw', count: 1, recipient: 'actor' },
    { phase: 'resolution' })]);
  const negate = definition([clause('negate', { kind: 'negateEffect', link: 'respondedLink' },
    { phase: 'resolution' })], { konamiId: 90006,
    timing: { opportunity: 'linkResponse', phases: ['main1'] } });
  const base = withEffects(scene([90001, 90006, 90002, 90003, 90004]), negate,
    ...(described ? [] : [original]));
  const [source, reply] = base.state.cards;
  const route = prepareCard(base, reply.instanceId, fieldMonster(0, 'opponent'));
  const active = auditCommit(route, described
    ? draftWith({ kind: 'manualActivation', source: source.instanceId,
      description: { domain: 'monster' } }, ...finishManual)
    : inspectAction(route, { kind: 'activation', source: source.instanceId }).draft);
  const chained = auditCommit(active, inspectAction(active, {
    kind: 'activation', source: reply.instanceId, actor: 'opponent',
  }).draft);
  return { active, negated: auditCommit(chained, draftWith(resolve, select('apply'))) };
}

function expectSkippedResolution(described: boolean) {
  const { active, negated } = prepareLink(described);
  const normal = draftWith(resolve, ...(described ? [select('draw')] : [select('apply')]));
  expect(auditRead(active, normal).kind).toBe('drawMode');
  const candidate = active.opening.remaining.main[0].instanceId;
  const selected = [select('specified'), select(candidate)].reduce(answerMoveDraft, normal);
  const completed = described ? finishManual.reduce(answerMoveDraft, selected) : selected;
  const control = auditCommit(active, completed);
  const controlResolution = control.nodes.find(row => row.executable.lifecycle.kind === 'resolve')!;
  expect(controlResolution.executable.clauses[0].operations).toMatchObject([{
    kind: 'draw', results: [{ kind: 'specified', instanceId: candidate }],
  }]);

  const skipped = draftWith(resolve, ...(described ? [finishManual[1]] : []));
  if (described) expect(auditRead(negated, draftWith(resolve)).kind).toBe('manualNotes');
  const after = auditCommit(negated, skipped);
  const node = after.nodes[negated.nodes.length].executable;
  expect(node.clauses).toMatchObject([{
    status: 'skipped', code: 'link-effect-negated', choices: [], operations: [],
  }]);
  expect(after.state.cards.find(row => row.instanceId === candidate)?.location.zone).toBe('deck');
  const before = structuredClone(negated.state);
  expect(commitMoveDraft(negated, normal)).toMatchObject({
    kind: 'refusal', diagnostic: { code: 'draft-answer-invalid' },
  });
  expect(applyNode(negated.state, { ...node, clauses: controlResolution.executable.clauses },
    negated.catalog)).toMatchObject({ ok: false, diagnostic: { code: 'clause-outcome-invalid' } });
  expect(negated.state).toEqual(before);
}

it('[C84.Complete.NegatedDefined] skips a defined draw when its link is negated', () => {
  expectSkippedResolution(false);
});

it('[C84.Complete.NegatedDescribed] skips entry of a described draw when its link is negated', () => {
  expectSkippedResolution(true);
});
